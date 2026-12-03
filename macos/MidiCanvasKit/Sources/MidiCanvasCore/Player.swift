import AVFoundation
import AudioToolbox
import Foundation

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

/// Where the synthesizer's instruments come from.
public enum SoundBank: Equatable, Sendable {
    /// An SF2 or DLS file (Apple's MIDISynth can't read SF3).
    case file(URL)
    /// macOS's built-in GS sound set (small and quick to load).
    case system

    static let systemURL = URL(fileURLWithPath: "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls")

    var url: URL {
        switch self {
        case .file(let u): return u
        case .system: return Self.systemURL
        }
    }
}

/// Plays a `MidiSong` with Apple's MIDISynth (one multitimbral synth per 16 channels) driven by an `AVAudioSequencer`.
/// Mirrors the web `Player`: clock, play / pause / seek, scrubbing, per-track mute / solo / gain / pan (applied to the
/// lane's synth channels, like SpessaSynth), metronome, key preview. Main thread only.
///
/// The clock advances in `tick()`, which the UI calls every display frame.
public final class Player {
    /// Posted (object: the player) right before a player starts, so other players pause: one plays at a time.
    public static let willPlayNotification = Notification.Name("MidiCanvasPlayerWillPlay")

    // MARK: events

    public let onLoad = Signal<Void>()
    /// `isPlaying` changed (true also while waiting for the synth to load).
    public let onPlayState = Signal<Bool>()
    /// Time updates: every frame while playing, and on seek / pause.
    public let onTime = Signal<Double>()
    public let onMixer = Signal<Void>()
    /// A track color changed (track id).
    public let onTrackColor = Signal<String>()
    /// Status text (e.g. "Loading sounds…", errors); "" when idle.
    public let onStatus = Signal<String>()
    public let onMetronome = Signal<Bool>()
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
            metroTrack?.isMuted = !metronomeEnabled
            onMetronome.emit(metronomeEnabled)
        }
    }

    public var soundBank: SoundBank {
        didSet {
            guard soundBank != oldValue else { return }
            let t = currentTime, wasPlaying = isPlaying
            teardownEngine()
            position = t
            if song != nil { ensureEngine { [weak self] in if wasPlaying { self?.play() } } }
        }
    }

    private static let defaultTempo = TempoMap()
    private var mixer: [String: MixerState] = [:]
    private var position: Double = 0
    private var started = false
    private var pendingPlay = false
    private var scrubDepth = 0
    private var scrubResume = false

    private var engine: AVAudioEngine?
    private(set) var synths: [Int: AVAudioUnitMIDIInstrument] = [:] // port group (channel / 16) → synth
    private var metroSampler: AVAudioUnitSampler?
    private var sequencer: AVAudioSequencer?
    private var metroTrack: AVMusicTrack?
    private enum EngineState { case idle, starting, prepared, ready, failed }
    private var engineState = EngineState.idle
    private var engineWaiters: [() -> Void] = []
    /// Bumped by `load`; the sequence is built once per load (building it twice replaced a sequencer on the running
    /// engine and crashed the render thread).
    private var loadGeneration = 0
    private var sequenceGeneration = -1
    /// Sequences built since creation (tests).
    private(set) var sequenceBuilds = 0
    private let startQueue = DispatchQueue(label: "midicanvas.engine-start", qos: .userInitiated)
    private var observers: [NSObjectProtocol] = []

    /// CC7 / CC10 per channel from the file (tick-sorted); the mixer is applied on top of them.
    private var volumeEvents: [Int: [(tick: Int, value: Int)]] = [:]
    private var panEvents: [Int: [(tick: Int, value: Int)]] = [:]
    private var sentMix: [Int: (vol: Int, pan: Int)] = [:]
    private var mixChannels: [Int] = []

    public init(soundBank: SoundBank = .system) {
        self.soundBank = soundBank
        observers.append(NotificationCenter.default.addObserver(forName: Self.willPlayNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, note.object as AnyObject? !== self else { return }
            self.pause()
        })
    }

    deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
        sequencer?.stop()
        engine?.stop()
    }

    // MARK: loading

    /// Load a song (replaces the current one; the mixer is reset). The sound bank loads in the background.
    public func load(_ song: MidiSong, title: String? = nil) {
        let wasPlaying = started
        haltSequencer()
        started = false
        self.song = song
        self.title = title ?? song.name
        mixer = Dictionary(uniqueKeysWithValues: song.tracks.map { ($0.id, MixerState()) })
        position = 0
        buildAutomation()
        if wasPlaying { onPlayState.emit(isPlaying) }
        onLoad.emit()
        onTime.emit(0)
        loadGeneration += 1
        ensureEngine { [weak self] in self?.buildSequenceIfNeeded() }
    }

    private func buildSequenceIfNeeded() {
        if sequenceGeneration != loadGeneration { buildSequence() }
    }

    /// Reload from new song data keeping position, play state and the mixer of tracks that still exist (file changed on disk).
    public func reload(_ song: MidiSong, title: String? = nil) {
        let t = currentTime, wasPlaying = isPlaying
        let oldMixer = mixer
        load(song, title: title)
        for t in song.tracks { if let m = oldMixer[t.id] { mixer[t.id] = m } }
        position = min(t, duration)
        onMixer.emit()
        onTime.emit(position)
        if wasPlaying { play() }
    }

    // MARK: transport

    public var currentTime: Double {
        guard started, let seq = sequencer else { return position }
        // The sequencer's position only moves once per render buffer (~10 ms): extrapolate with the host clock and
        // pull gently toward the measured position, so the playhead moves evenly every frame.
        let now = ProcessInfo.processInfo.systemUptime
        let measured = seq.currentPositionInSeconds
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
        if position >= duration - 0.01 { position = 0 }
        NotificationCenter.default.post(name: Self.willPlayNotification, object: self)
        if engineState == .ready, sequencer != nil {
            start(at: position)
        } else {
            pendingPlay = true
            onPlayState.emit(true)
            ensureEngine { [weak self] in
                guard let self, self.pendingPlay else { return }
                self.pendingPlay = false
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
        haltSequencer()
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
        let t = max(0, min(time, duration))
        if started { start(at: t) } else { position = t }
        onTime.emit(t)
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
                haltSequencer()
                started = false
            }
        }
        scrubResume = resume
    }

    public func endScrub() {
        guard scrubDepth > 0 else { return }
        scrubDepth -= 1
        guard scrubDepth == 0, scrubResume else { return }
        scrubResume = false
        play()
    }

    /// Advance the clock: call every display frame. Emits `onTime` while playing; stops at the end.
    public func tick() {
        guard started else { return }
        let now = currentTime
        if now >= duration - 0.001 {
            haltSequencer()
            started = false
            position = duration
            onPlayState.emit(false)
            onTime.emit(duration)
            onEnded.emit()
            return
        }
        applyMix(at: now, force: false)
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
        applyMix(at: currentTime, force: false)
        onMixer.emit()
    }

    // MARK: preview

    /// Play a note with a track's instrument (clicked piano key).
    public func previewNote(_ pitch: Int, trackId: String?, velocity: Int = 100) {
        let lane = tracks.first { $0.id == trackId } ?? tracks.first
        ensureEngine { [weak self] in
            guard let self, let synth = self.synths[(lane?.channels.first ?? 0) / 16] else { return }
            let ch = UInt8((lane?.channels.first ?? 0) % 16)
            if !self.started, let lane, !lane.isDrum { synth.sendProgramChange(UInt8(lane.program), onChannel: ch) }
            self.applyMix(at: self.currentTime, force: true)
            synth.startNote(UInt8(max(0, min(127, pitch))), withVelocity: UInt8(velocity), onChannel: ch)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                synth.stopNote(UInt8(max(0, min(127, pitch))), onChannel: ch)
            }
        }
    }

    // MARK: engine

    private func neededGroups() -> Set<Int> {
        var g: Set<Int> = [0]
        for t in tracks { for ch in t.channels { g.insert(ch / 16) } }
        return g
    }

    private func makeSynth(_ engine: AVAudioEngine) -> AVAudioUnitMIDIInstrument {
        let desc = AudioComponentDescription(componentType: kAudioUnitType_MusicDevice, componentSubType: kAudioUnitSubType_MIDISynth,
                                             componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0)
        let synth = AVAudioUnitMIDIInstrument(audioComponentDescription: desc)
        var url = soundBank.url as CFURL
        let status = AudioUnitSetProperty(synth.audioUnit, AudioUnitPropertyID(kMusicDeviceProperty_SoundBankURL), kAudioUnitScope_Global, 0,
                                          &url, UInt32(MemoryLayout<CFURL>.size))
        if status != noErr { NSLog("[midicanvas] sound bank %@ not loaded (%d)", soundBank.url.path, status) }
        engine.attach(synth)
        engine.connect(synth, to: engine.mainMixerNode, format: nil)
        return synth
    }

    /// Start the engine (once; the sound bank loads in the background), then run `done` on the main thread.
    private func ensureEngine(_ done: @escaping () -> Void) {
        switch engineState {
        case .ready:
            if let engine, !neededGroups().subtracting(synths.keys).isEmpty {
                // more MIDI ports than before: add synths to the running engine
                for g in neededGroups().subtracting(synths.keys) { synths[g] = makeSynth(engine) }
            }
            done()
        case .starting, .prepared:
            engineWaiters.append(done)
        case .idle, .failed:
            engineWaiters.append(done)
            engineState = .starting
            setStatus("Loading sounds…")
            let engine = AVAudioEngine()
            self.engine = engine
            for g in neededGroups() { synths[g] = makeSynth(engine) }
            let sampler = AVAudioUnitSampler() // default instrument: a short sine tone, good for clicks
            engine.attach(sampler)
            engine.connect(sampler, to: engine.mainMixerNode, format: nil)
            sampler.volume = 0.6
            metroSampler = sampler
            observers.append(NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                self?.engineConfigurationChanged()
            })
            // 1. prepare (loads the sound bank: slow) off the main thread; 2. build the sequence and preload the
            // instruments while nothing renders; 3. start. Building on a running engine raced the render thread.
            startQueue.async { [weak self] in
                engine.prepare()
                DispatchQueue.main.async {
                    guard let self, self.engine === engine else { return }
                    self.engineState = .prepared
                    if self.song != nil { self.buildSequenceIfNeeded() }
                    self.startQueue.async { [weak self] in
                        var failure: Error?
                        do { try engine.start() } catch { failure = error }
                        DispatchQueue.main.async {
                            guard let self, self.engine === engine else { return }
                            if let failure {
                                self.engineState = .failed
                                self.engineWaiters = []
                                self.pendingPlay = false
                                self.setStatus("Audio error: \(failure.localizedDescription)")
                                self.onPlayState.emit(self.isPlaying)
                                return
                            }
                            self.engineState = .ready
                            self.setStatus("")
                            if self.song != nil { self.buildSequenceIfNeeded() }
                            let waiters = self.engineWaiters
                            self.engineWaiters = []
                            waiters.forEach { $0() }
                        }
                    }
                }
            }
        }
    }

    private func teardownEngine() {
        haltSequencer()
        started = false
        pendingPlay = false
        // stop on the queue that may still be starting this engine, then release the sequencer and engine there
        let oldSeq = sequencer, oldEngine = engine
        startQueue.async {
            oldSeq?.stop()
            oldEngine?.stop()
            withExtendedLifetime((oldSeq, oldEngine)) {}
        }
        sequencer = nil
        metroTrack = nil
        sequenceGeneration = -1
        engine = nil
        synths = [:]
        metroSampler = nil
        engineState = .idle
        engineWaiters = []
        sentMix = [:]
    }

    /// Output device changed (headphones plugged in…): the engine stopped; restart where we were.
    private func engineConfigurationChanged() {
        guard let engine, engineState == .ready else { return }
        let wasPlaying = started, t = currentTime
        if started { haltSequencer(); started = false }
        position = t
        do { try engine.start() } catch {
            setStatus("Audio error: \(error.localizedDescription)")
            onPlayState.emit(false)
            return
        }
        sentMix = [:]
        if wasPlaying { start(at: t) }
    }

    private func setStatus(_ s: String) {
        statusText = s
        onStatus.emit(s)
    }

    // MARK: sequence

    /// Build the AVAudioSequencer tracks: one per lane (its channels' controller / program / bend events, then its
    /// notes, so equal-tick controllers come first), and the metronome.
    private func buildSequence() {
        guard let engine, engineState == .ready || engineState == .prepared, let song else { return }
        // Replace the sequencer with the engine paused, releasing the old one first: an AVAudioSequencer freed after
        // a new one attached, or while the render thread plays it, crashes in MusicDeviceMIDIEvent.
        let running = engine.isRunning
        if running { engine.pause() }
        defer { if running { try? engine.start() } }
        if let old = sequencer {
            old.stop()
            sequencer = nil
            metroTrack = nil
        }
        sequenceGeneration = loadGeneration
        sequenceBuilds += 1
        let seq = AVAudioSequencer(audioEngine: engine)
        let ppq = song.tempoMap.ppq
        for t in song.tempoMap.tempos {
            seq.tempoTrack.addEvent(AVExtendedTempoEvent(tempo: t.bpm), at: t.tick / ppq)
        }
        preloadPrograms(song)
        for lane in song.tracks {
            let group = (lane.channels.first ?? 0) / 16
            guard let synth = synths[group] else { continue }
            let track = seq.createAndAppendTrack()
            track.destinationAudioUnit = synth
            let chans = Set(lane.channels)
            for ev in song.channelEvents where chans.contains(ev.channel) {
                if let e = Self.avEvent(ev) { track.addEvent(e, at: Double(ev.tick) / ppq) }
            }
            for n in lane.notes {
                let e = AVMIDINoteEvent(channel: UInt32(n.channel % 16), key: UInt32(n.pitch), velocity: UInt32(n.velocity),
                                        duration: Double(n.endTick - n.startTick) / ppq)
                track.addEvent(e, at: Double(n.startTick) / ppq)
            }
        }
        if let sampler = metroSampler {
            let mt = seq.createAndAppendTrack()
            mt.destinationAudioUnit = sampler
            for g in song.tempoMap.gridLines(0, song.duration, subdivision: 0) where g.level <= 1 {
                let accent = g.level == 0
                mt.addEvent(AVMIDINoteEvent(channel: 0, key: accent ? 96 : 89, velocity: accent ? 120 : 80, duration: 0.08), at: g.tick / ppq)
            }
            mt.isMuted = !metronomeEnabled
            metroTrack = mt
        }
        seq.prepareToPlay()
        sequencer = seq
    }

    /// Controller / program / pressure / bend → sequencer event. CC7 / CC10 are left out: the mixer sends them.
    private static func avEvent(_ ev: ChannelEvent) -> AVMusicEvent? {
        let ch = UInt32(ev.channel % 16)
        switch ev.kind {
        case 0xB0:
            if ev.d1 == 7 || ev.d1 == 10 { return nil }
            guard let type = AVMIDIControlChangeEvent.MessageType(rawValue: Int(ev.d1)) else { return nil }
            return AVMIDIControlChangeEvent(channel: ch, messageType: type, value: UInt32(ev.d2))
        case 0xC0: return AVMIDIProgramChangeEvent(channel: ch, programNumber: UInt32(ev.d1))
        case 0xE0: return AVMIDIPitchBendEvent(channel: ch, value: UInt32(ev.d2) << 7 | UInt32(ev.d1))
        case 0xD0: return AVMIDIChannelPressureEvent(channel: ch, pressure: UInt32(ev.d1))
        case 0xA0: return AVMIDIPolyPressureEvent(channel: ch, key: UInt32(ev.d1), pressure: UInt32(ev.d2))
        default: return nil
        }
    }

    /// One instrument to load before playback.
    struct Preload: Hashable {
        var channel: Int
        var bankMSB: UInt8
        var bankLSB: UInt8
        var program: UInt8
    }

    /// Instruments the song uses, with the bank they are selected in. Apple's MIDISynth addresses an SF2's banks by
    /// the raw bank select (MSB 0 melodic; channel 10 plays the drum kits whatever the bank): preloading in its
    /// "default" bank 0x79 leaves the channel on a bank with nothing in it, and melodic tracks play silence.
    static func preloadList(_ song: MidiSong) -> [Preload] {
        var out = Set<Preload>()
        var bank: [Int: (UInt8, UInt8)] = [:]
        for t in song.tracks { for ch in t.channels { out.insert(Preload(channel: ch, bankMSB: 0, bankLSB: 0, program: 0)) } }
        for ev in song.channelEvents {
            if ev.kind == 0xB0, ev.d1 == 0 { bank[ev.channel, default: (0, 0)].0 = ev.d2 }
            if ev.kind == 0xB0, ev.d1 == 32 { bank[ev.channel, default: (0, 0)].1 = ev.d2 }
            if ev.kind == 0xC0 {
                let b = bank[ev.channel] ?? (0, 0)
                out.insert(Preload(channel: ev.channel, bankMSB: b.0, bankLSB: b.1, program: ev.d1))
            }
        }
        return out.sorted { ($0.channel, $0.bankMSB, $0.program) < ($1.channel, $1.bankMSB, $1.program) }
    }

    /// Load every instrument the song uses up front (MIDISynth would otherwise load them on first use, mid-playback).
    private func preloadPrograms(_ song: MidiSong) {
        let list = Self.preloadList(song)
        for (group, synth) in synths {
            var on: UInt32 = 1
            AudioUnitSetProperty(synth.audioUnit, AudioUnitPropertyID(kAUMIDISynthProperty_EnablePreload), kAudioUnitScope_Global, 0, &on, 4)
            for p in list where p.channel / 16 == group {
                synth.sendProgramChange(p.program, bankMSB: p.bankMSB, bankLSB: p.bankLSB, onChannel: UInt8(p.channel % 16))
            }
            on = 0
            AudioUnitSetProperty(synth.audioUnit, AudioUnitPropertyID(kAUMIDISynthProperty_EnablePreload), kAudioUnitScope_Global, 0, &on, 4)
        }
    }

    private func start(at t: Double) {
        guard let seq = sequencer, let song else { return }
        if seq.isPlaying { seq.stop() }
        silence(hard: true)
        chase(to: song.tempoMap.timeToTick(t))
        sentMix = [:]
        applyMix(at: t, force: true)
        seq.currentPositionInSeconds = t
        do {
            try seq.start()
        } catch {
            setStatus("Playback error: \(error.localizedDescription)")
            started = false
            onPlayState.emit(isPlaying)
            return
        }
        clockPos = t
        lastClock = t
        clockWall = ProcessInfo.processInfo.systemUptime
        let wasStarted = started
        started = true
        if !wasStarted { onPlayState.emit(true) }
    }

    private func haltSequencer() {
        guard let seq = sequencer, seq.isPlaying else { return }
        seq.stop()
        silence(hard: false)
    }

    /// Notes off on every channel: `hard` cuts the sound (seek), otherwise notes release naturally (pause).
    private func silence(hard: Bool) {
        for synth in synths.values {
            for ch in 0..<16 {
                let status = UInt8(0xB0 | ch)
                synth.sendMIDIEvent(status, data1: 64, data2: 0)
                synth.sendMIDIEvent(status, data1: hard ? 120 : 123, data2: 0)
            }
        }
        metroSampler?.sendMIDIEvent(0xB0, data1: 123, data2: 0)
    }

    /// Bring every channel to the state it has at `tick` (program, bank, controllers, RPNs, bend, pressure),
    /// since the sequencer only plays events from the start position on.
    private func chase(to tick: Double) {
        guard let song else { return }
        struct State {
            var cc: [UInt8: UInt8] = [:]
            var bankMSB: UInt8?
            var bankLSB: UInt8?
            var program: UInt8?
            var bend: (UInt8, UInt8)?
            var pressure: UInt8?
            var ordered: [(UInt8, UInt8)] = [] // RPN / NRPN / data entry, replayed in order
        }
        var states: [Int: State] = [:]
        for ev in song.channelEvents {
            if Double(ev.tick) >= tick { break }
            var s = states[ev.channel] ?? State()
            switch ev.kind {
            case 0xB0:
                switch ev.d1 {
                case 0: s.bankMSB = ev.d2
                case 32: s.bankLSB = ev.d2
                case 6, 38, 96, 97, 98, 99, 100, 101: s.ordered.append((ev.d1, ev.d2))
                case 7, 10, 120...127: break
                case 121: s.cc = [:]
                default: s.cc[ev.d1] = ev.d2
                }
            case 0xC0: s.program = ev.d1
            case 0xE0: s.bend = (ev.d1, ev.d2)
            case 0xD0: s.pressure = ev.d1
            default: break
            }
            states[ev.channel] = s
        }
        for (abs, s) in states {
            guard let synth = synths[abs / 16] else { continue }
            let ch = UInt8(abs % 16)
            let cc = 0xB0 | ch
            if let m = s.bankMSB { synth.sendMIDIEvent(cc, data1: 0, data2: m) }
            if let l = s.bankLSB { synth.sendMIDIEvent(cc, data1: 32, data2: l) }
            if let p = s.program { synth.sendMIDIEvent(0xC0 | ch, data1: p) }
            for (k, v) in s.ordered { synth.sendMIDIEvent(cc, data1: k, data2: v) }
            for (k, v) in s.cc { synth.sendMIDIEvent(cc, data1: k, data2: v) }
            if let b = s.bend { synth.sendMIDIEvent(0xE0 | ch, data1: b.0, data2: b.1) }
            if let p = s.pressure { synth.sendMIDIEvent(0xD0 | ch, data1: p) }
        }
    }

    // MARK: mixer → synth channels

    private func buildAutomation() {
        volumeEvents = [:]
        panEvents = [:]
        sentMix = [:]
        guard let song else { mixChannels = []; return }
        for ev in song.channelEvents where ev.kind == 0xB0 {
            if ev.d1 == 7 { volumeEvents[ev.channel, default: []].append((ev.tick, Int(ev.d2))) }
            if ev.d1 == 10 { panEvents[ev.channel, default: []].append((ev.tick, Int(ev.d2))) }
        }
        mixChannels = Array(Set(song.tracks.flatMap(\.channels))).sorted()
    }

    private static func value(_ events: [(tick: Int, value: Int)]?, at tick: Double, default def: Int) -> Int {
        guard let events, !events.isEmpty else { return def }
        var lo = 0, hi = events.count
        while lo < hi {
            let mid = (lo + hi) >> 1
            if Double(events[mid].tick) <= tick { lo = mid + 1 } else { hi = mid }
        }
        return lo == 0 ? def : events[lo - 1].value
    }

    /// Per-channel mixer (a channel is silent only if every lane using it is inaudible; gain / pan are averaged over
    /// its lanes), applied as CC7 / CC10 on top of the file's own values. CC7 follows the GM curve (amplitude ∝ v²),
    /// so a gain factor g scales the value by √g (capped at 127).
    private func applyMix(at time: Double, force: Bool) {
        guard engineState == .ready, let song, !synths.isEmpty else { return }
        var state: [Int: (audible: Bool, gain: Double, pan: Double, n: Double)] = [:]
        for t in song.tracks {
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
        let tick = song.tempoMap.timeToTick(time)
        for ch in mixChannels {
            guard let s = state[ch], let synth = synths[ch / 16] else { continue }
            let fileVol = Self.value(volumeEvents[ch], at: tick, default: 100)
            let filePan = Self.value(panEvents[ch], at: tick, default: 64)
            let vol = s.audible ? max(0, min(127, Int((Double(fileVol) * (s.gain / s.n).squareRoot()).rounded()))) : 0
            let pan = max(0, min(127, Int((Double(filePan) + s.pan / s.n * 64).rounded())))
            let prev = sentMix[ch]
            let status = UInt8(0xB0 | (ch % 16))
            if force || prev?.vol != vol { synth.sendMIDIEvent(status, data1: 7, data2: UInt8(vol)) }
            if force || prev?.pan != pan { synth.sendMIDIEvent(status, data1: 10, data2: UInt8(pan)) }
            sentMix[ch] = (vol, pan)
        }
    }
}
