import Foundation

/// A MIDI event of a song, in playing order.
public struct SynthEvent: Sendable {
    /// Seconds.
    public var time: Double
    /// Status byte's high nibble, or 0xF0 for SysEx.
    public var kind: UInt8
    public var d1: UInt8
    public var d2: UInt8
    /// Absolute channel (16 per MIDI port). For SysEx: the first channel of its port.
    public var channel: Int
    /// SysEx bytes without the F0.
    public var data: [UInt8]

    public init(time: Double, kind: UInt8, channel: Int, d1: UInt8 = 0, d2: UInt8 = 0, data: [UInt8] = []) {
        self.time = time
        self.kind = kind
        self.channel = channel
        self.d1 = d1
        self.d2 = d2
        self.data = data
    }
}

/// A metronome click.
public struct Click: Sendable {
    public var time: Double
    /// Bar start.
    public var accent: Bool

    public init(time: Double, accent: Bool) {
        self.time = time
        self.accent = accent
    }
}

/// Mixer settings of a synth channel.
public struct ChannelMix: Sendable, Equatable {
    public var channel: Int
    public var muted: Bool
    /// Linear.
    public var gain: Double
    /// -1 (left) … 1 (right).
    public var pan: Double

    public init(channel: Int, muted: Bool, gain: Double, pan: Double) {
        self.channel = channel
        self.muted = muted
        self.gain = gain
        self.pan = pan
    }
}

/// Plays a song's events through the synthesizer, with the metronome. Not thread-safe: created on any thread, then
/// used by the one that renders.
public final class SongRenderer: @unchecked Sendable {
    private let synth: Synthesizer
    private let events: [SynthEvent]
    private let clicks: [Click]
    private let clickSounds: (normal: [Float], accent: [Float])
    private var next = 0
    private var nextClick = 0
    private var click: (accent: Bool, at: Int)?
    private var startFrame = 0
    private var startTime = 0.0, synthStart = 0.0
    private var frame = 0
    /// Rendered frames not handed out yet.
    private let left: Samples, right: Samples
    private var pending = 0
    private var quietBlocks = 0

    public private(set) var isPlaying = false
    public var metronome = false { didSet { if !metronome { click = nil } } }
    /// Song position (seconds) of the next frame handed out.
    public var position: Double { isPlaying ? startTime + Double(frame - pending - startFrame) / synth.sampleRate : startTime }
    /// Repeat this stretch (A–B loop, seconds): the block that reaches `end` goes on from `start`.
    public var loop: (start: Double, end: Double)?
    /// The loop as it was when it last went back to its start since `play`; nil before that.
    public private(set) var lap: (start: Double, end: Double)?
    public var activeVoices: Int { synth.activeVoices }
    public var channelCount: Int { synth.channels.count }

    /// Sample peaks (linear) of each channel over the last ~20 ms: dry, after its gain and pan. `out` holds
    /// `channelCount` pairs (left, right).
    public func peaks(into out: UnsafeMutableBufferPointer<Float>) {
        for (i, c) in synth.channels.enumerated() where i * 2 + 1 < out.count { (out[i * 2], out[i * 2 + 1]) = c.peak }
    }

    /// Loads the samples of every note of the song, so playback doesn't wait for the disk: takes a moment, call it off
    /// the render thread.
    public init(bank: SoundFont, events: [SynthEvent], clicks: [Click] = [], preload: Bool = true) {
        self.events = events
        self.clicks = clicks
        synth = Synthesizer(bank: bank, channels: ((events.map(\.channel).max() ?? 0) / 16 + 1) * 16)
        clickSounds = (Self.clickSound(1000, 0.7, bank.sampleRate), Self.clickSound(1600, 1, bank.sampleRate))
        left = .allocate(capacity: blockSize)
        right = .allocate(capacity: blockSize)
        left.initialize(repeating: 0, count: blockSize)
        right.initialize(repeating: 0, count: blockSize)
        if preload { self.preload() }
    }

    deinit {
        left.deallocate()
        right.deallocate()
    }

    /// Same click as the web metronome: a decaying sine, -6 dB.
    private static func clickSound(_ hz: Double, _ gain: Double, _ sampleRate: Double) -> [Float] {
        let attack = max(1, (0.001 * sampleRate).rounded())
        return (0..<Int((0.05 * sampleRate).rounded(.up))).map { i in
            let t = Double(i) / sampleRate
            return Float(sin(2 * .pi * hz * t) * min(1, Double(i) / attack) * exp(-90 * t) * gain * pow(10, -6.0 / 20))
        }
    }

    /// Walk through the program changes and build the layers of each note.
    private func preload() {
        synth.preload(events)
    }

    // MARK: transport

    /// Play from `time`: notes that sound are released, and every channel gets the state it has there.
    public func play(from time: Double) {
        lap = nil
        click = nil
        go(to: time, late: 0)
    }

    /// Go on from `time`, `late` seconds of which are over already (a loop's end falls inside a block): what starts
    /// at `time` still sounds, and the laps don't get longer.
    private func go(to time: Double, late: Double) {
        synth.reset(.gs)
        next = 0
        // everything before `time` except notes
        while next < events.count, events[next].time < time {
            let e = events[next]
            if e.kind == 0x90, e.d2 > 0 { synth.channels[e.channel].lastPortamentoNote = Int(e.d1) } else if e.kind != 0x80, e.kind != 0x90 { send(e) }
            next += 1
        }
        nextClick = clicks.firstIndex { $0.time >= time } ?? clicks.count
        pending = 0
        startFrame = frame
        startTime = time + late
        synthStart = synth.time
        isPlaying = true
        quietBlocks = 0
    }

    /// Stop; what sounds fades out naturally.
    public func pause() {
        guard isPlaying else { return }
        let at = position
        isPlaying = false
        startTime = at
        click = nil
        synth.stopAllNotes(hard: false)
    }

    public func setMix(_ mix: [ChannelMix]) {
        for m in mix { synth.setMix(m.channel, muted: m.muted, gain: m.gain, pan: m.pan) }
    }

    public func program(_ program: Int, channel: Int) { synth.message(0xC0, channel, max(0, min(127, program)), 0) }

    public func noteOn(_ note: Int, velocity: Int, channel: Int) {
        quietBlocks = 0
        synth.message(0x90, channel, max(0, min(127, note)), max(0, min(127, velocity)))
    }

    public func noteOff(_ note: Int, channel: Int) { synth.message(0x80, channel, max(0, min(127, note)), 0) }

    private func send(_ e: SynthEvent) {
        if e.kind == 0xF0 { synth.sysEx(e.data, channelOffset: e.channel) } else { synth.message(e.kind, e.channel, Int(e.d1), Int(e.d2)) }
    }

    // MARK: rendering

    /// Overwrite `count` frames. Returns false if they are silent.
    @discardableResult
    public func render(_ l: UnsafeMutablePointer<Float>, _ r: UnsafeMutablePointer<Float>, _ count: Int) -> Bool {
        // idle (paused, tails faded out): nothing to compute
        if !isPlaying, quietBlocks > 64, pending == 0 {
            l.update(repeating: 0, count: count)
            r.update(repeating: 0, count: count)
            return false
        }
        var done = 0
        while done < count {
            if pending == 0 { renderBlock() }
            let n = min(pending, count - done), from = blockSize - pending
            (l + done).update(from: left + from, count: n)
            (r + done).update(from: right + from, count: n)
            pending -= n
            done += n
        }
        return true
    }

    private func renderBlock() {
        left.update(repeating: 0, count: blockSize)
        right.update(repeating: 0, count: blockSize)
        if isPlaying {
            var now = startTime + (synth.time - synthStart)
            if let l = loop, l.end > l.start, now >= l.end {
                let late = min(now - l.end, Double(blockSize) / synth.sampleRate)
                go(to: l.start, late: late)
                lap = l
                now = l.start + late
            }
            while next < events.count, events[next].time < now {
                send(events[next])
                next += 1
            }
        }
        synth.render(left, right)
        if isPlaying { mixClicks() }
        frame += blockSize
        pending = blockSize
        var peak: Float = 0
        for i in 0..<blockSize { peak = max(peak, abs(left[i]), abs(right[i])) }
        quietBlocks = peak < 1e-5 && (isPlaying || synth.activeVoices == 0) ? quietBlocks + 1 : 0
    }

    private func mixClicks() {
        let from = startTime + Double(frame - startFrame) / synth.sampleRate
        for i in 0..<blockSize {
            let t = from + Double(i) / synth.sampleRate
            while nextClick < clicks.count, clicks[nextClick].time <= t {
                // the beat on the loop's end belongs to the next lap
                if metronome, clicks[nextClick].time < (loop?.end ?? .infinity) - 1e-6 { click = (clicks[nextClick].accent, 0) }
                nextClick += 1
            }
            guard let c = click else { continue }
            let sound = c.accent ? clickSounds.accent : clickSounds.normal
            left[i] += sound[c.at]
            right[i] += sound[c.at]
            click = c.at + 1 < sound.count ? (c.accent, c.at + 1) : nil
        }
    }
}
