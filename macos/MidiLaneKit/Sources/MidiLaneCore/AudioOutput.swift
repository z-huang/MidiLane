import AVFoundation
import MidiLaneSynth
import os

/// The audio engine and the hand-over between the main thread and the audio thread, which runs the `SongRenderer`.
/// The main thread never touches the renderer after `setRenderer`: it queues closures the audio thread runs before its
/// next buffer.
final class AudioOutput {
    /// Rendered at this rate whatever the device uses (Core Audio converts).
    static let sampleRate = 48_000.0

    /// The device changed: called before the audio restarts (main thread), and after.
    var onInterrupt: (() -> Void)?
    var onRestart: (() -> Void)?
    var onError: ((String) -> Void)?

    /// The engine stops after this long without sound (seconds): a running one keeps the Mac from sleeping.
    var idleTimeout = 5.0

    typealias Command = (SongRenderer) -> Void

    /// Song position of a buffer and the host time (seconds) it becomes audible.
    private struct Clock {
        var song: Double
        var host: Double
        /// The A–B loop, once it has gone back to its start.
        var lap: (start: Double, end: Double)?
    }

    /// Shared with the audio thread, which only ever tries the lock: if the main thread holds it (for moments), changes
    /// wait for the next buffer and the sound goes on.
    private final class Shared: @unchecked Sendable {
        let lock = OSAllocatedUnfairLock()
        /// What should play, and whether the audio thread has yet to pick it up.
        var renderer: SongRenderer?
        var rendererChanged = false
        var commands: [Command] = []
        /// Replaced renderers and executed commands: freed by the main thread.
        var retired: [Any] = []
        /// Plays started (requested by the main thread) and the last one the audio thread carried out.
        var startsWanted = 0, startsDone = 0
        /// The last buffer; nil while nothing plays.
        var clock: Clock?
        /// The last buffer was silent and nothing plays.
        var idle = false
        /// Channel peaks after the last buffer: left, right per channel.
        var peaks: UnsafeMutableBufferPointer<Float> = .allocate(capacity: 0)
        deinit { peaks.deallocate() }
        /// Audio thread only.
        var current: SongRenderer?
    }

    private let shared = Shared()
    private(set) var engine: AVAudioEngine?
    private var observer: NSObjectProtocol?
    private var idleTimer: Timer?
    private var idleSince: Double?
    private let queue = DispatchQueue(label: "midilane.engine", qos: .userInitiated)

    deinit { stop() }

    // MARK: main thread

    /// Replace what plays (nil = nothing). The engine starts with the first `start` or `send(_:wake:)`.
    func setRenderer(_ r: SongRenderer?) {
        shared.lock.withLockUnchecked {
            shared.renderer = r
            shared.rendererChanged = true
            shared.peaks.deallocate()
            shared.peaks = .allocate(capacity: (r?.channelCount ?? 0) * 2)
            shared.peaks.initialize(repeating: 0)
            shared.commands = []
            shared.clock = nil
            shared.startsDone = shared.startsWanted
        }
        collect()
    }

    /// Run `command` on the audio thread before the next buffer. `wake`: it makes sound, so start the engine if it is
    /// stopped (otherwise the command waits for the next start).
    func send(wake: Bool = false, _ command: @escaping Command) {
        let loaded = shared.lock.withLockUnchecked { () -> Bool in
            guard shared.renderer != nil else { return false }
            shared.commands.append(command)
            return true
        }
        if wake, loaded { startEngine() }
        collect()
    }

    /// Play from `time`.
    func start(at time: Double) {
        let shared = shared
        shared.lock.withLockUnchecked {
            guard shared.renderer != nil else { return }
            shared.startsWanted += 1
            shared.commands.append { [unowned shared] r in // runs with the lock held
                r.play(from: time)
                shared.startsDone += 1
            }
        }
        startEngine()
    }

    /// Song position audible at `host` (seconds of system uptime); nil while a start is still on its way.
    func songTime(at host: Double) -> Double? {
        shared.lock.withLockUnchecked {
            guard shared.startsDone == shared.startsWanted, let c = shared.clock else { return nil }
            let t = c.song + (host - c.host)
            // the buffer after a jump back isn't audible yet: still at the end of the lap before
            if let lap = c.lap, t < lap.start { return t + lap.end - lap.start }
            return t
        }
    }

    /// Sample peak (linear) over the last ~20 ms: the loudest of `channels` on each side.
    func level(_ channels: [Int]) -> (left: Float, right: Float) {
        shared.lock.withLockUnchecked {
            var l: Float = 0, r: Float = 0
            for c in channels where c * 2 + 1 < shared.peaks.count {
                l = max(l, shared.peaks[c * 2])
                r = max(r, shared.peaks[c * 2 + 1])
            }
            return (l, r)
        }
    }

    /// Free what the audio thread is done with.
    private func collect() {
        let old = shared.lock.withLockUnchecked { () -> [Any] in
            defer { shared.retired = [] }
            return shared.retired
        }
        withExtendedLifetime(old) {}
    }

    func stop() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        idleTimer?.invalidate()
        idleTimer = nil
        let old = engine
        engine = nil
        queue.async { old?.stop() }
    }

    private func startEngine() {
        idleSince = nil
        shared.lock.withLockUnchecked { shared.idle = false }
        guard engine == nil else { return }
        let engine = AVAudioEngine()
        self.engine = engine
        let format = AVAudioFormat(standardFormatWithSampleRate: Self.sampleRate, channels: 2)!
        let node = Self.source(shared, format)
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.onInterrupt?()
            self.run(engine) { [weak self] in self?.onRestart?() }
        }
        run(engine) {}
        let timer = Timer(timeInterval: min(1, idleTimeout / 4), repeats: true) { [weak self] _ in self?.stopIfIdle() }
        RunLoop.main.add(timer, forMode: .common)
        idleTimer = timer
    }

    private func stopIfIdle() {
        guard shared.lock.withLockUnchecked({ shared.idle && shared.commands.isEmpty }) else { idleSince = nil; return }
        let now = ProcessInfo.processInfo.systemUptime
        guard let since = idleSince else { idleSince = now; return }
        if now - since >= idleTimeout { stop() }
    }

    /// Starting talks to the audio server (~0.1 s): not on the main thread.
    private func run(_ engine: AVAudioEngine, _ done: @escaping () -> Void) {
        queue.async { [weak self] in
            let result = Result { try engine.start() }
            DispatchQueue.main.async {
                guard let self, self.engine === engine else { return }
                switch result {
                case .success: done()
                case .failure(let e):
                    self.stop()
                    self.onError?(e.localizedDescription)
                }
            }
        }
    }

    // MARK: audio thread

    private static let hostSeconds: Double = {
        var info = mach_timebase_info_data_t()
        mach_timebase_info(&info)
        return Double(info.numer) / Double(info.denom) / 1e9
    }()

    private static func source(_ shared: Shared, _ format: AVAudioFormat) -> AVAudioSourceNode {
        let hostSeconds = hostSeconds
        return AVAudioSourceNode(format: format) { isSilence, timestamp, count, buffers in
            let list = UnsafeMutableAudioBufferListPointer(buffers)
            guard list.count >= 2, let l = list[0].mData?.assumingMemoryBound(to: Float.self), let r = list[1].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            let n = Int(count)
            shared.lock.withLockIfAvailableUnchecked {
                if shared.rendererChanged {
                    if let old = shared.current { shared.retired.append(old) }
                    shared.current = shared.renderer
                    shared.rendererChanged = false
                }
                guard let renderer = shared.current else { return }
                if !shared.commands.isEmpty {
                    let run = shared.commands
                    shared.commands = []
                    for c in run { c(renderer) }
                    shared.retired.append(run)
                }
                let host = Double(timestamp.pointee.mHostTime) * hostSeconds
                shared.clock = renderer.isPlaying ? Clock(song: renderer.position, host: host, lap: renderer.lap) : nil
            }
            if let renderer = shared.current {
                let sounds = renderer.render(l, r, n)
                if !sounds { isSilence.pointee = true }
                shared.lock.withLockIfAvailableUnchecked {
                    shared.idle = !sounds
                    if !shared.rendererChanged { renderer.peaks(into: shared.peaks) }
                }
            } else {
                l.update(repeating: 0, count: n)
                r.update(repeating: 0, count: n)
                isSilence.pointee = true
                shared.lock.withLockIfAvailableUnchecked { shared.idle = true }
            }
            return noErr
        }
    }
}
