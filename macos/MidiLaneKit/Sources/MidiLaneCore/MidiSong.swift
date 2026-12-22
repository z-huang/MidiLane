import Foundation
import MidiLaneSynth

/// A single note with both tick and second timing.
public struct Note: Sendable, Equatable {
    public var pitch: Int
    /// Seconds.
    public var start: Double
    public var end: Double
    public var startTick: Int
    public var endTick: Int
    /// 1–127.
    public var velocity: Int
    /// Absolute synth channel (port offset applied; 0–15 for single-port files).
    public var channel: Int
}

/// Pedal kinds read from control changes: sustain (CC64), sostenuto (CC66), soft (CC67).
public enum PedalType: String, CaseIterable, Sendable {
    case sustain, sostenuto, soft
}

/// A pedal held down (controller value ≥ 64) from `start` to `end`.
public struct Pedal: Sendable, Equatable {
    public var type: PedalType
    public var start: Double
    public var end: Double
    public var startTick: Int
    public var endTick: Int
    public var channel: Int
}

/// How MIDI events are grouped into display lanes. See `src/core/midi.ts`.
public enum SplitMode: String, Sendable {
    /// `.track` if ≥2 SMF tracks contain notes, otherwise `.channel`.
    case auto
    case track
    case channel
    case trackChannel
}

/// A non-note channel message (CC, program, pitch bend, pressure) on an absolute channel.
public struct ChannelEvent: Sendable, Equatable {
    public var tick: Int
    public var channel: Int
    /// 0xA0 poly pressure, 0xB0 CC, 0xC0 program, 0xD0 channel pressure, 0xE0 pitch bend.
    public var kind: UInt8
    public var d1: UInt8
    public var d2: UInt8
    /// Order in the file (stable sort key for equal ticks).
    public var order: Int
}

/// A track color: `base` = clip header / strip, `light` = notes inside clips. Hex strings like "#6f8fd0".
public struct TrackColorSpec: Sendable, Equatable {
    public var base: String
    public var light: String?

    public init(base: String, light: String? = nil) {
        self.base = base
        self.light = light
    }
}

/// A display lane built from MIDI data (one row in the arrangement).
public final class MidiTrackData: Identifiable, @unchecked Sendable {
    /// Stable id, e.g. "midi-0".
    public let id: String
    /// Lane index in display order.
    public let index: Int
    public let name: String
    /// Raw SMF track name ("" if none).
    public let smfTrackName: String
    /// Source SMF track indices.
    public let smfTracks: [Int]
    /// Absolute synth channels used by this lane. Mute / solo / gain act on these.
    public let channels: [Int]
    /// (SMF track, absolute channel) pairs whose notes belong to this lane.
    public let sources: [LaneSource]
    /// First program number used (0–127).
    public let program: Int
    public let isDrum: Bool
    /// GM instrument name, or "Drums".
    public let instrumentName: String
    /// Notes sorted by start time.
    public let notes: [Note]
    public let pitchRange: (lo: Int, hi: Int)
    /// Longest note duration (seconds), for fast range queries.
    public let maxNoteLength: Double
    /// Pedal-down spans sorted by start time (empty when none).
    public let pedals: [Pedal]
    /// Color override (`Player.setTrackColor`); nil = palette.
    public var color: TrackColorSpec?

    public struct LaneSource: Hashable, Sendable {
        public var track: Int
        public var channel: Int
    }

    init(id: String, index: Int, name: String, smfTrackName: String, smfTracks: [Int], channels: [Int], sources: [LaneSource],
         program: Int, isDrum: Bool, instrumentName: String, notes: [Note], pitchRange: (Int, Int), maxNoteLength: Double, pedals: [Pedal]) {
        self.id = id
        self.index = index
        self.name = name
        self.smfTrackName = smfTrackName
        self.smfTracks = smfTracks
        self.channels = channels
        self.sources = sources
        self.program = program
        self.isDrum = isDrum
        self.instrumentName = instrumentName
        self.notes = notes
        self.pitchRange = pitchRange
        self.maxNoteLength = maxNoteLength
        self.pedals = pedals
    }
}

/// A parsed MIDI file.
public final class MidiSong: @unchecked Sendable {
    public let name: String
    /// Song length in seconds (end of the last note, or the last event within 4 s after it).
    public let duration: Double
    public let tempoMap: TempoMap
    public let tracks: [MidiTrackData]
    /// Non-note channel messages of the whole file, sorted by tick (played by the sequencer, chased on seek).
    public let channelEvents: [ChannelEvent]
    /// Tick of the last event in the file.
    public let lastTick: Int
    public let smf: SMF

    init(name: String, duration: Double, tempoMap: TempoMap, tracks: [MidiTrackData], channelEvents: [ChannelEvent], lastTick: Int, smf: SMF) {
        self.name = name
        self.duration = duration
        self.tempoMap = tempoMap
        self.tracks = tracks
        self.channelEvents = channelEvents
        self.lastTick = lastTick
        self.smf = smf
    }

    /// Parse a Standard MIDI File (or RMID) into display lanes.
    public convenience init(data: Data, name: String = "", splitBy: SplitMode = .auto, skipEmptyTracks: Bool = true) throws {
        let smf = try SMF(data: data)
        try self.init(smf: smf, name: name, splitBy: splitBy, skipEmptyTracks: skipEmptyTracks)
    }

    public convenience init(smf: SMF, name: String = "", splitBy: SplitMode = .auto, skipEmptyTracks: Bool = true) throws {
        let ppq = smf.ppq
        var tempos: [(tick: Double, bpm: Double)] = []
        var sigs: [TimeSignatureEvent] = []
        for track in smf.tracks {
            for ev in track.events where ev.status == 0xFF {
                if ev.metaType == 0x51, ev.data.count >= 3, !smf.smpte {
                    let us = Int(ev.data[0]) << 16 | Int(ev.data[1]) << 8 | Int(ev.data[2])
                    if us > 0 { tempos.append((Double(ev.tick), 60_000_000 / Double(us))) }
                } else if ev.metaType == 0x58, ev.data.count >= 2 {
                    sigs.append(TimeSignatureEvent(tick: Double(ev.tick), numerator: Int(ev.data[0]), denominator: 1 << min(Int(ev.data[1]), 6)))
                }
            }
        }
        if smf.smpte { tempos = [(0, 60)] } // one "quarter" = one second
        let tempoMap = TempoMap(ppq: ppq, tempos: tempos, timeSignatures: sigs)

        // MIDI ports → channel offsets (16 per port, in order of appearance)
        var portOffset: [Int: Int] = [:]
        for t in smf.tracks {
            let port = t.port ?? 0
            if portOffset[port] == nil { portOffset[port] = 16 * portOffset.count }
        }

        struct Raw {
            var key: LaneKey
            var smfTrack: Int
            var smfTrackName: String
            var channel: Int
            var notes: [Note] = []
        }
        struct LaneKey: Hashable { var track: Int; var channel: Int }
        var groups: [LaneKey: Raw] = [:]
        var programAt: [Int: Int] = [:]
        var trackProgram: [LaneKey: Int] = [:]
        var pedalGroups: [LaneKey: [Pedal]] = [:]
        var hanging: [(key: LaneKey, type: PedalType, tick: Int)] = []
        var channelEvents: [ChannelEvent] = []
        var songLastTick = 0
        var lastVoiceTick = 0
        var order = 0
        let pedalCC: [UInt8: PedalType] = [64: .sustain, 66: .sostenuto, 67: .soft]

        func pushPedal(_ key: LaneKey, _ type: PedalType, _ t0: Int, _ t1: Int) {
            guard t1 > t0 else { return }
            pedalGroups[key, default: []].append(Pedal(type: type, start: tempoMap.tickToTime(Double(t0)), end: tempoMap.tickToTime(Double(t1)),
                                                       startTick: t0, endTick: t1, channel: key.channel))
        }
        func pushNote(_ ti: Int, _ trackName: String, _ ch: Int, _ pitch: Int, _ t0: Int, _ t1: Int, _ vel: Int) {
            let key = LaneKey(track: ti, channel: ch)
            if groups[key] == nil { groups[key] = Raw(key: key, smfTrack: ti, smfTrackName: trackName, channel: ch) }
            let end = max(t1, t0 + 1)
            groups[key]!.notes.append(Note(pitch: pitch, start: tempoMap.tickToTime(Double(t0)), end: tempoMap.tickToTime(Double(end)),
                                           startTick: t0, endTick: end, velocity: vel, channel: ch))
        }

        for (ti, track) in smf.tracks.enumerated() {
            let offset = portOffset[track.port ?? 0] ?? 0
            var open: [Int: [(tick: Int, vel: Int)]] = [:] // ch*128+pitch
            var lastTick = 0
            var pedalDown: [String: (PedalType, Int, Int)] = [:] // "ch:type" → (type, ch, tick)
            for ev in track.events {
                lastTick = max(lastTick, ev.tick)
                guard ev.isChannelMessage else { continue }
                lastVoiceTick = max(lastVoiceTick, ev.tick)
                let ch = ev.channel + offset
                switch ev.kind {
                case 0x90, 0x80:
                    let pitch = Int(ev.d1), vel = Int(ev.d2)
                    let k = ch * 128 + pitch
                    if ev.kind == 0x90 && vel > 0 {
                        open[k, default: []].append((ev.tick, vel))
                    } else if var stack = open[k], !stack.isEmpty {
                        let on = stack.removeFirst()
                        open[k] = stack
                        pushNote(ti, track.name, ch, pitch, on.tick, ev.tick, on.vel)
                    }
                default:
                    channelEvents.append(ChannelEvent(tick: ev.tick, channel: ch, kind: ev.kind, d1: ev.d1, d2: ev.d2, order: order))
                    order += 1
                    if ev.kind == 0xC0 {
                        if programAt[ch] == nil { programAt[ch] = Int(ev.d1) }
                        let key = LaneKey(track: ti, channel: ch)
                        if trackProgram[key] == nil { trackProgram[key] = Int(ev.d1) }
                    } else if ev.kind == 0xB0, let type = pedalCC[ev.d1] {
                        let k = "\(ch):\(type.rawValue)"
                        if ev.d2 >= 64 {
                            if pedalDown[k] == nil { pedalDown[k] = (type, ch, ev.tick) }
                        } else if let down = pedalDown[k] {
                            pedalDown[k] = nil
                            pushPedal(LaneKey(track: ti, channel: ch), type, down.2, ev.tick)
                        }
                    }
                }
            }
            // close hanging notes at the end of the track
            for (k, stack) in open.sorted(by: { $0.key < $1.key }) {
                for on in stack {
                    pushNote(ti, track.name, k / 128, k % 128, on.tick, max(lastTick, on.tick + ppq / 4), on.vel)
                }
            }
            for (_, p) in pedalDown { hanging.append((LaneKey(track: ti, channel: p.1), p.0, p.2)) }
            songLastTick = max(songLastTick, lastTick)
        }
        // a pedal never released: held to the end of the song (at least a beat)
        for p in hanging { pushPedal(p.key, p.type, p.tick, max(songLastTick, p.tick + ppq)) }
        channelEvents.sort { $0.tick == $1.tick ? $0.order < $1.order : $0.tick < $1.tick }

        let tracksWithNotes = Set(groups.values.map(\.smfTrack))
        var split = splitBy
        if split == .auto { split = tracksWithNotes.count >= 2 ? .track : .channel }

        var laneOrder: [String] = []
        var lanes: [String: [Raw]] = [:]
        for g in groups.values.sorted(by: { $0.smfTrack == $1.smfTrack ? $0.channel < $1.channel : $0.smfTrack < $1.smfTrack }) {
            let key: String
            switch split {
            case .track: key = "t\(g.smfTrack)"
            case .channel: key = "c\(g.channel)"
            default: key = "t\(g.smfTrack)c\(g.channel)"
            }
            if lanes[key] == nil { laneOrder.append(key) }
            lanes[key, default: []].append(g)
        }
        // pedals from a (track, channel) without notes: shared by the lanes that play that channel
        let orphanPedals = pedalGroups.filter { groups[$0.key] == nil }

        var tracks: [MidiTrackData] = []
        for key in laneOrder {
            let parts = lanes[key]!
            let notes = parts.flatMap(\.notes).sorted { $0.start == $1.start ? $0.pitch < $1.pitch : $0.start < $1.start }
            if notes.isEmpty && skipEmptyTracks { continue }
            let channels = Array(Set(parts.map(\.channel))).sorted()
            let isDrum = channels.allSatisfy { $0 % 16 == 9 }
            let first = parts[0]
            let program = trackProgram[first.key] ?? programAt[first.channel] ?? 0
            let instrumentName = isDrum ? "Drums" : (program < gmProgramNames.count ? gmProgramNames[program] : "Program \(program)")
            var lo = 127, hi = 0, maxLen = 0.0
            for n in notes {
                lo = min(lo, n.pitch)
                hi = max(hi, n.pitch)
                maxLen = max(maxLen, n.end - n.start)
            }
            if notes.isEmpty { lo = 60; hi = 60 }
            let smfTrackName = split == .channel ? "" : first.smfTrackName
            let index = tracks.count
            let laneName = smfTrackName.isEmpty ? instrumentName : smfTrackName
            let pedals = (parts.flatMap { pedalGroups[$0.key] ?? [] } + orphanPedals.filter { channels.contains($0.key.channel) }.flatMap(\.value))
                .sorted { $0.start < $1.start }
            var smfTracks: [Int] = []
            for p in parts where !smfTracks.contains(p.smfTrack) { smfTracks.append(p.smfTrack) }
            tracks.append(MidiTrackData(
                id: "midi-\(index)", index: index, name: laneName, smfTrackName: smfTrackName, smfTracks: smfTracks,
                channels: channels, sources: parts.map { .init(track: $0.smfTrack, channel: $0.channel) },
                program: program, isDrum: isDrum, instrumentName: instrumentName, notes: notes, pitchRange: (lo, hi),
                maxNoteLength: maxLen, pedals: pedals))
        }

        var lastEnd = 0.0
        for t in tracks { for n in t.notes where n.end > lastEnd { lastEnd = n.end } }
        let fileEnd = tempoMap.tickToTime(Double(lastVoiceTick))
        let songName = name.isEmpty ? Self.songName(smf) : name
        self.init(name: songName, duration: max(lastEnd, min(fileEnd, lastEnd + 4)), tempoMap: tempoMap, tracks: tracks,
                  channelEvents: channelEvents, lastTick: songLastTick, smf: smf)
    }

    private static func songName(_ smf: SMF) -> String {
        // format 1: the first track's name is the song title
        if smf.format == 1, let n = smf.tracks.first?.name, !n.isEmpty { return n }
        return "Untitled"
    }
}

extension MidiSong {
    /// Every event the synthesizer plays, in playing order (events at the same tick: by SMF track, then file order).
    public func synthEvents() -> [SynthEvent] {
        var offsets: [Int: Int] = [:]
        var all: [(tick: Int, event: SMFEvent, offset: Int)] = []
        for track in smf.tracks {
            let port = track.port ?? 0
            let offset = offsets[port] ?? 16 * offsets.count
            offsets[port] = offset
            for e in track.events where e.isChannelMessage || e.status == 0xF0 { all.append((e.tick, e, offset)) }
        }
        let order = all.indices.sorted { (all[$0].tick, $0) < (all[$1].tick, $1) } // already in track order
        return order.map { i in
            let (tick, e, offset) = all[i]
            let time = tempoMap.tickToTime(Double(tick))
            if e.status == 0xF0 { return SynthEvent(time: time, kind: 0xF0, channel: offset, data: e.data) }
            return SynthEvent(time: time, kind: e.kind, channel: e.channel + offset, d1: e.d1, d2: e.d2)
        }
    }

    /// Metronome clicks: every beat, accented at bar starts.
    public func clicks() -> [Click] {
        tempoMap.gridLines(0, duration, subdivision: 0).filter { $0.level <= 1 }.map { Click(time: $0.time, accent: $0.level == 0) }
    }
}

/// Binary search: index of the first note whose `end` might be ≥ `time` (uses `maxNoteLength`).
public func firstVisibleNote(_ notes: [Note], _ time: Double, _ maxNoteLength: Double) -> Int {
    let target = time - maxNoteLength
    var lo = 0, hi = notes.count
    while lo < hi {
        let mid = (lo + hi) >> 1
        if notes[mid].start < target { lo = mid + 1 } else { hi = mid }
    }
    return lo
}
