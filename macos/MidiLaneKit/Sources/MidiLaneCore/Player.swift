import Foundation
import MidiLaneSynth

/// Mixer state of a track.
public struct MixerState: Equatable, Sendable {
    public var muted = false
    public var solo = false
    /// Fader gain in dB (-infinity = silent).
    public var gainDb: Double = 0
    /// -1 (left) … 1 (right).
    public var pan: Double = 0

    public init() {}
}

/// A stretch of the song to repeat (A–B loop), in seconds.
public struct LoopRange: Equatable, Sendable {
    public var start: Double
    public var end: Double

    public init(start: Double, end: Double) {
        self.start = start
        self.end = end
    }

    /// Shortest loop: anything shorter is a slip.
    static let minLength = 0.05

    /// Ends in order; nil when too short to repeat.
    var normalized: LoopRange? {
        let a = max(0, min(start, end)), b = max(start, end)
        return b - a >= Self.minLength ? LoopRange(start: a, end: b) : nil
    }
}

/// Plays a `MidiSong` with `MidiLaneSynth`, the Swift port of the web player's synthesizer. Mirrors the web `Player`:
/// clock, play / pause / seek, scrubbing, per-track mute / solo / gain / pan (applied to the lane's synth channels),
/// metronome, key preview. Main thread only; audio is rendered on the audio thread by `AudioOutput`.
///
/// The clock advances in `tick()`, which the UI calls every display frame.
public final class Player {
    /// Posted (object: the player) right before a player starts, so other players pause: one plays at a time.
    public static let willPlayNotification = Notification.Name("MidiLanePlayerWillPlay")

    // MARK: events

    public let onLoad = Signal<Void>()
    /// `isPlaying` changed (true also while waiting for the synth to load).
    public let onPlayState = Signal<Bool>()
    /// Time updates: every frame while playing, and on seek / pause.
    public let onTime = Signal<Double>()
    /// The position jumped: a seek, the end of a scrub (not every step of it), a reload, an A–B loop starting over.
    public let onSeek = Signal<Double>()
    public let onMixer = Signal<Void>()
    /// A track color changed (track id).
    public let onTrackColor = Signal<String>()
    /// Status text (e.g. "Loading sounds…", errors); "" when idle.
    public let onStatus = Signal<String>()
    public let onMetronome = Signal<Bool>()
    /// `loopRange` or `loopMark` changed.
    public let onLoop = Signal<Void>()
    /// Playback reached the end.
    public let onEnded = Signal<Void>()

    // MARK: state

    public private(set) var song: MidiSong?
    public var tracks: [MidiTrackData] { song?.tracks ?? [] }
    public var title: String = ""
    public var duration: Double { song?.duration ?? 0 }
    public var tempoMap: TempoMap { song?.tempoMap ?? Self.defaultTempo }
    /// Bars / beats are available (a MIDI file is loaded).
    public var hasBars: Bool { song != nil }
    /// Playing, or about to (waiting for the sound bank).
    public var isPlaying: Bool { started || pendingPlay || scrubResume }
    public private(set) var statusText = ""
    public var metronomeEnabled = false {
        didSet {
            guard metronomeEnabled != oldValue else { return }
            output.send { [metronomeEnabled] in $0.metronome = metronomeEnabled }
            onMetronome.emit(metronomeEnabled)
        }
    }

    /// The stretch being repeated (A–B loop), or nil. Change it with `setLoopRange`.
    public private(set) var loopRange: LoopRange?
    /// Start set by `markLoop` while the end is still open.
    public private(set) var loopMark: Double?

    /// The SF2 file to play with; nil = silent.
    public var soundBank: URL? {
        didSet {
            guard soundBank != oldValue else { return }
            let wasPlaying = isPlaying
            pause()
            prepare()
            if wasPlaying { play() }
        }
    }

    private static let defaultTempo = TempoMap()
    private var mixer: [String: MixerState] = [:]
    private var position: Double = 0
    private var started = false
    private var pendingPlay = false
    private var scrubDepth = 0
    private var scrubResume = false

    let output = AudioOutput()
    private enum SoundState { case none, loading, ready, failed }
    private var soundState = SoundState.none
    /// Bumped whenever the song or the bank changes: a load that finishes late is dropped.
    private var loadGeneration = 0
    private var waiters: [() -> Void] = []
    private let loadQueue = DispatchQueue(label: "midilane.sound-load", qos: .userInitiated)
    private var observers: [NSObjectProtocol] = []

    public init(soundBank: URL? = nil) {
        self.soundBank = soundBank
        observers.append(NotificationCenter.default.addObserver(forName: Self.willPlayNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, note.object as AnyObject? !== self else { return }
            self.pause()
        })
        output.onRestart = { [weak self] in
            // the output device changed (headphones plugged in…): go on where we were
            guard let self, self.started else { return }
            self.start(at: self.position)
        }
        output.onInterrupt = { [weak self] in
            guard let self, self.started else { return }
            self.position = self.currentTime
        }
        output.onError = { [weak self] message in self?.fail(message) }
    }

    deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
        output.stop()
    }

    // MARK: loading

    /// Load a song (replaces the current one; the mixer is reset). The sound bank loads in the background.
    public func load(_ song: MidiSong, title: String? = nil) {
        let wasPlaying = isPlaying
        if started { output.send { $0.pause() } }
        started = false
        pendingPlay = false
        scrubResume = false
        self.song = song
        self.title = title ?? song.name
        mixer = Dictionary(uniqueKeysWithValues: song.tracks.map { ($0.id, MixerState()) })
        position = 0
        let hadLoop = loopRange != nil || loopMark != nil
        loopRange = nil
        loopMark = nil
        if wasPlaying { onPlayState.emit(isPlaying) }
        onLoad.emit()
        if hadLoop { onLoop.emit() }
        onTime.emit(0)
        prepare()
    }

    /// True while `reload` emits `onLoad`: views keep their zoom and scroll.
    public private(set) var isReloading = false

    /// Reload from new song data keeping position, play state, the A–B loop and the mixer and colors of tracks that still exist (file
    /// changed on disk).
    public func reload(_ song: MidiSong, title: String? = nil) {
        let t = currentTime, wasPlaying = isPlaying
        let oldMixer = mixer
        let loop = loopRange
        for t in tracks { if let c = t.color { song.tracks.first { $0.id == t.id }?.color = c } }
        isReloading = true
        load(song, title: title)
        isReloading = false
        for t in song.tracks { if let m = oldMixer[t.id] { mixer[t.id] = m } }
        position = min(t, duration)
        if loop != nil { setLoopRange(loop) }
        onMixer.emit()
        onTime.emit(position)
        onSeek.emit(position)
        if wasPlaying { play() }
    }

    // MARK: transport

    public var currentTime: Double {
        guard started else { return position }
        // Pull gently toward what is audible now, so the playhead moves evenly every frame. Nothing yet (just
        // started): wait at the start.
        let now = ProcessInfo.processInfo.systemUptime
        guard var measured = output.songTime(at: now) else {
            clockWall = now
            return clockPos
        }
        if let loop = activeLoop {
            let length = loop.end - loop.start
            // the last buffer reached into the next lap
            if measured >= loop.end { measured = loop.start + (measured - loop.end).truncatingRemainder(dividingBy: length) }
            if measured < lastClock - length / 2 { // started over
                clockPos = measured
                clockWall = now
                lastClock = measured
            }
        }
        var predicted = clockPos + (now - clockWall)
        let err = measured - predicted
        if abs(err) > 0.05 {
            predicted = measured
        } else {
            predicted += err * 0.1
        }
        clockPos = max(predicted, lastClock) // never step backwards
        clockWall = now
        lastClock = clockPos
        return min(duration, max(0, clockPos))
    }

    private var clockPos = 0.0
    private var clockWall = 0.0
    private var lastClock = 0.0

    public func play() {
        guard song != nil, !tracks.isEmpty else { return }
        if scrubDepth > 0 {
            if !scrubResume { scrubResume = true; onPlayState.emit(true) }
            return
        }
        if started || pendingPlay { return }
        position = inLoop(position)
        if position >= duration - 0.01 { position = 0 }
        NotificationCenter.default.post(name: Self.willPlayNotification, object: self)
        if soundState == .ready {
            start(at: position)
        } else {
            pendingPlay = true
            onPlayState.emit(true)
            whenReady { [weak self] in
                guard let self, self.pendingPlay else { return }
                self.start(at: self.position)
            }
        }
    }

    public func pause() {
        if scrubDepth > 0, scrubResume {
            scrubResume = false
            onPlayState.emit(false)
            return
        }
        if pendingPlay {
            pendingPlay = false
            onPlayState.emit(false)
        }
        guard started else { return }
        position = currentTime
        output.send { $0.pause() }
        started = false
        onPlayState.emit(false)
        onTime.emit(position)
    }

    public func toggle() { isPlaying ? pause() : play() }

    public func stop() {
        pause()
        seek(0)
    }

    public func seek(_ time: Double) {
        var t = max(0, min(time, duration))
        if started { t = inLoop(t); start(at: t) } else { position = t }
        onTime.emit(t)
        if scrubDepth == 0 { onSeek.emit(t) }
    }

    // MARK: A–B loop

    /// Repeat a stretch of the song, or stop doing so with nil. Playback that reaches its end goes on from its start;
    /// playing from before it leads into it, playing or seeking past its end goes to its start. The ends may come in
    /// either order; under 0.05 s counts as nil. `load` clears it.
    public func setLoopRange(_ range: LoopRange?) {
        loopRange = range?.normalized
        loopMark = nil
        sendLoop()
        if started {
            let now = currentTime, t = inLoop(now)
            if t != now {
                start(at: t)
                onTime.emit(t)
                onSeek.emit(t)
            }
        }
        onLoop.emit()
    }

    /// One-button A–B loop (the AB button, the L key): marks the start at the playhead, then sets the end, then clears.
    public func markLoop() {
        if loopRange != nil {
            setLoopRange(nil)
        } else if let mark = loopMark {
            setLoopRange(LoopRange(start: mark, end: currentTime))
        } else if !tracks.isEmpty {
            loopMark = currentTime
            onLoop.emit()
        }
    }

    /// The loop within the song, nil when none of it is.
    private var activeLoop: LoopRange? {
        loopRange.flatMap { LoopRange(start: min($0.start, duration), end: min($0.end, duration)).normalized }
    }

    private func inLoop(_ t: Double) -> Double {
        guard let l = activeLoop, t >= l.end - 0.01 else { return t }
        return l.start
    }

    private func sendLoop() {
        let l = activeLoop.map { (start: $0.start, end: $0.end) }
        output.send { $0.loop = l }
    }

    /// Hold playback while the playhead is dragged (repeated seeks don't restart the synth); resumes in `endScrub`.
    public func beginScrub() {
        scrubDepth += 1
        guard scrubDepth == 1 else { return }
        let resume = started || pendingPlay
        if resume {
            pendingPlay = false
            if started {
                position = currentTime
                output.send { $0.pause() }
                started = false
            }
        }
        scrubResume = resume
    }

    public func endScrub() {
        guard scrubDepth > 0 else { return }
        scrubDepth -= 1
        guard scrubDepth == 0 else { return }
        if scrubResume {
            scrubResume = false
            play()
        }
        onSeek.emit(currentTime)
    }

    /// Advance the clock: call every display frame. Emits `onTime` while playing; stops at the end.
    public func tick() {
        guard started else { return }
        let before = lastClock
        let now = currentTime
        if now < before { onSeek.emit(now) } // the loop started over
        if now >= duration - 0.001, activeLoop == nil {
            output.send { $0.pause() }
            started = false
            position = duration
            onPlayState.emit(false)
            onTime.emit(duration)
            onEnded.emit()
            return
        }
        onTime.emit(now)
    }

    // MARK: musical position

    public func positionAt(_ time: Double) -> (bar: Int, beat: Int) {
        let p = tempoMap.positionAt(time)
        return (p.bar, p.beat)
    }

    public func barStart(_ time: Double) -> Double { tempoMap.barToTime(tempoMap.positionAt(time).bar) }
    public func barEnd(_ time: Double) -> Double { tempoMap.barToTime(tempoMap.positionAt(time).bar + 1) }
    public func secondsPerBarAt(_ time: Double) -> Double { tempoMap.secondsPerBarAt(time) }
    public func bpmAt(_ time: Double) -> Double? { song == nil ? nil : tempoMap.bpmAt(time) }

    // MARK: mixer

    public func mixerState(_ trackId: String) -> MixerState { mixer[trackId] ?? MixerState() }

    public func setMuted(_ trackId: String, _ muted: Bool) { update(trackId) { $0.muted = muted } }
    public func setSolo(_ trackId: String, _ solo: Bool) { update(trackId) { $0.solo = solo } }
    public func setGainDb(_ trackId: String, _ db: Double) { update(trackId) { $0.gainDb = db } }
    public func setPan(_ trackId: String, _ pan: Double) { update(trackId) { $0.pan = max(-1, min(1, pan)) } }

    /// Solo exactly one track (or clear solos with nil).
    public func soloOnly(_ trackId: String?) {
        for t in tracks { mixer[t.id]?.solo = t.id == trackId }
        mixerChanged()
    }

    /// Audible after mute / solo resolution.
    public func isAudible(_ trackId: String) -> Bool {
        guard let m = mixer[trackId] else { return false }
        return mixer.values.contains(where: \.solo) ? m.solo : !m.muted
    }

    /// Output level of a track for a meter: the sample peak (linear, 1 = 0 dBFS) per side over the last ~20 ms, after its
    /// fader and pan. Measured on the track's synth channels (the loudest of them), dry: without reverb / chorus, so
    /// tracks that share a channel show the same level.
    public func level(_ trackId: String) -> (left: Double, right: Double) {
        guard let t = tracks.first(where: { $0.id == trackId }) else { return (0, 0) }
        let p = output.level(t.channels)
        return (Double(p.left), Double(p.right))
    }

    public func setTrackColor(_ trackId: String, _ color: TrackColorSpec?) {
        guard let t = tracks.first(where: { $0.id == trackId }) else { return }
        t.color = color
        onTrackColor.emit(trackId)
    }

    private func update(_ id: String, _ fn: (inout MixerState) -> Void) {
        guard var m = mixer[id] else { return }
        fn(&m)
        mixer[id] = m
        mixerChanged()
    }

    private func mixerChanged() {
        applyMix()
        onMixer.emit()
    }

    // MARK: preview

    /// Play a note with a track's instrument (clicked piano key).
    public func previewNote(_ pitch: Int, trackId: String?, velocity: Int = 100) {
        let lane = tracks.first { $0.id == trackId } ?? tracks.first
        whenReady { [weak self] in
            guard let self, let lane else { return }
            let ch = lane.channels.first ?? 0
            let program = self.started || lane.isDrum ? nil : lane.program
            self.output.send(wake: true) { r in
                if let program { r.program(program, channel: ch) }
                r.noteOn(pitch, velocity: velocity, channel: ch)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                self?.output.send { $0.noteOff(pitch, channel: ch) }
            }
        }
    }

    // MARK: sound

    /// Run `done` once the sounds of the song are loaded.
    private func whenReady(_ done: @escaping () -> Void) {
        switch soundState {
        case .ready: done()
        case .loading: waiters.append(done)
        case .none, .failed:
            guard soundBank != nil else { fail("no sound bank"); return }
            waiters.append(done)
            prepare()
        }
    }

    /// Load the bank and get the song ready to play, off the main thread.
    private func prepare() {
        loadGeneration += 1
        output.setRenderer(nil)
        guard let song else { return }
        guard let url = soundBank else { soundState = .none; return }
        let generation = loadGeneration
        soundState = .loading
        setStatus("Loading sounds…")
        loadQueue.async { [weak self] in
            let result = Result { SongRenderer(bank: try Self.bank(url), events: song.synthEvents(), clicks: song.clicks()) }
            DispatchQueue.main.async {
                guard let self, self.loadGeneration == generation else { return }
                switch result {
                case .success(let renderer):
                    self.soundState = .ready
                    renderer.metronome = self.metronomeEnabled
                    renderer.setMix(self.channelMix())
                    renderer.loop = self.activeLoop.map { ($0.start, $0.end) }
                    self.output.setRenderer(renderer)
                    self.setStatus("")
                    let run = self.waiters
                    self.waiters = []
                    run.forEach { $0() }
                case .failure(let error): self.fail(error.localizedDescription)
                }
            }
        }
    }

    /// The last bank stays loaded and is shared by the open windows.
    private static func bank(_ url: URL) throws -> SoundFont {
        bankLock.lock()
        defer { bankLock.unlock() }
        if let b = sharedBank, b.url == url { return b }
        let b = try SoundFont(url: url, sampleRate: AudioOutput.sampleRate)
        sharedBank = b
        return b
    }

    private static let bankLock = NSLock()
    private static var sharedBank: SoundFont?

    private func fail(_ message: String) {
        soundState = .failed
        waiters = []
        let wasPlaying = isPlaying
        if started { position = currentTime }
        started = false
        pendingPlay = false
        setStatus("Audio error: \(message)")
        if wasPlaying { onPlayState.emit(isPlaying) }
    }

    private func setStatus(_ s: String) {
        statusText = s
        onStatus.emit(s)
    }

    private func start(at t: Double) {
        output.start(at: t)
        clockPos = t
        lastClock = t
        clockWall = ProcessInfo.processInfo.systemUptime
        let wasPlaying = isPlaying
        started = true
        pendingPlay = false
        if !wasPlaying { onPlayState.emit(true) }
    }

    // MARK: mixer → synth channels

    /// Per-channel mixer: a channel is silent only if every lane using it is inaudible; gain / pan are averaged over
    /// its lanes.
    func channelMix() -> [ChannelMix] {
        var state: [Int: (audible: Bool, gain: Double, pan: Double, n: Double)] = [:]
        for t in tracks {
            let m = mixerState(t.id)
            let audible = isAudible(t.id)
            let gain = m.gainDb <= -120 ? 0 : pow(10, m.gainDb / 20)
            for ch in t.channels {
                var s = state[ch] ?? (false, 0, 0, 0)
                s.audible = s.audible || audible
                s.gain += gain
                s.pan += m.pan
                s.n += 1
                state[ch] = s
            }
        }
        return state.sorted { $0.key < $1.key }.map { ChannelMix(channel: $0, muted: !$1.audible, gain: $1.gain / $1.n, pan: $1.pan / $1.n) }
    }

    private func applyMix() {
        let mix = channelMix()
        output.send { $0.setMix(mix) }
    }
}
