import Foundation

/// One event of a Standard MIDI File track, with its absolute tick.
public struct SMFEvent: Sendable, Equatable {
    public var tick: Int
    /// Channel status byte (0x80–0xEF), 0xFF for meta events, 0xF0 for SysEx (F0 and F7 forms).
    public var status: UInt8
    public var d1: UInt8 = 0
    public var d2: UInt8 = 0
    /// Meta event type (status 0xFF only).
    public var metaType: UInt8 = 0
    /// Meta / SysEx payload.
    public var data: [UInt8] = []

    public init(tick: Int, status: UInt8, d1: UInt8 = 0, d2: UInt8 = 0, metaType: UInt8 = 0, data: [UInt8] = []) {
        self.tick = tick
        self.status = status
        self.d1 = d1
        self.d2 = d2
        self.metaType = metaType
        self.data = data
    }

    public var isChannelMessage: Bool { status >= 0x80 && status < 0xF0 }
    /// High nibble of a channel message (0x80 note off, 0x90 note on, 0xB0 CC, 0xC0 program…).
    public var kind: UInt8 { status & 0xF0 }
    /// Channel 0–15 of a channel message (port offset not applied).
    public var channel: Int { Int(status & 0x0F) }
}

public struct SMFTrack: Sendable {
    public var events: [SMFEvent] = []
    /// First track name meta event (0x03), "" if none.
    public var name = ""
    /// MIDI port from a port prefix meta event (0x21), if any.
    public var port: Int?
}

public enum MidiFileError: LocalizedError, Equatable {
    case notMidi
    case noTracks

    public var errorDescription: String? {
        switch self {
        case .notMidi: return "Not a MIDI file (no MThd header)"
        case .noTracks: return "The MIDI file has no tracks"
        }
    }
}

/// A parsed Standard MIDI File (format 0/1/2), also unwrapped from RIFF RMID (.rmi). Lenient: wrong chunk lengths,
/// missing end-of-track and stray data bytes are tolerated, like browsers' / DAWs' readers.
public struct SMF: Sendable {
    public var format = 1
    /// Ticks per quarter note. For SMPTE files: ticks per second (with an implied 60 BPM, see `smpte`).
    public var ppq = 480
    /// True for SMPTE time division: one "quarter" = one second.
    public var smpte = false
    public var tracks: [SMFTrack] = []

    public init(format: Int = 1, ppq: Int = 480, tracks: [SMFTrack] = []) {
        self.format = format
        self.ppq = ppq
        self.tracks = tracks
    }

    public init(data: Data) throws {
        let b = [UInt8](data)
        var lo = 0, hi = b.count
        // RIFF RMID: the SMF sits in the "data" chunk
        if b.count >= 12, Self.tag(b, 0, "RIFF"), Self.tag(b, 8, "RMID") {
            var off = 12
            while off + 8 <= b.count {
                let size = Self.le32(b, off + 4)
                if Self.tag(b, off, "data") {
                    lo = off + 8
                    hi = min(b.count, lo + size)
                    break
                }
                off += 8 + size + (size & 1)
            }
        }
        // some files carry junk before the header
        guard let head = Self.find(b, "MThd", from: lo, to: min(hi, lo + 4096)) else { throw MidiFileError.notMidi }
        let headLen = Self.be32(b, head + 4)
        guard head + 14 <= hi else { throw MidiFileError.notMidi }
        format = Int(Self.be16(b, head + 8))
        let division = Self.be16(b, head + 12)
        if division & 0x8000 != 0 {
            let fps = -Int(Int8(bitPattern: UInt8(division >> 8)))
            let tpf = Int(division & 0xFF)
            ppq = max(1, fps * tpf)
            smpte = true
        } else {
            ppq = Int(division) > 0 ? Int(division) : 480
        }
        var off = head + 8 + max(6, headLen)
        while off + 8 <= hi {
            let size = Self.be32(b, off + 4)
            let start = off + 8
            let end = min(hi, start + size)
            if Self.tag(b, off, "MTrk") {
                tracks.append(Self.parseTrack(b, start, end))
            } else if !Self.isPrintableTag(b, off) {
                // not a chunk header: resync on the next "MTrk"
                guard let next = Self.find(b, "MTrk", from: off + 1, to: hi) else { break }
                off = next
                continue
            }
            off = start + size
        }
        if tracks.isEmpty { throw MidiFileError.noTracks }
    }

    private static func parseTrack(_ b: [UInt8], _ start: Int, _ end: Int) -> SMFTrack {
        var t = SMFTrack()
        var p = start
        var tick = 0
        var running: UInt8 = 0
        t.events.reserveCapacity((end - start) / 3)
        while p < end {
            let (delta, np) = vlq(b, p, end)
            p = np
            tick += delta
            guard p < end else { break }
            var status = b[p]
            if status >= 0x80 {
                p += 1
                if status < 0xF0 { running = status } else if status < 0xF8 { running = 0 }
            } else {
                guard running != 0 else { p += 1; continue } // stray data byte
                status = running
            }
            switch status {
            case 0xFF:
                guard p < end else { break }
                let type = b[p]
                let (len, dp) = vlq(b, p + 1, end)
                let dEnd = min(end, dp + len)
                let data = Array(b[dp..<dEnd])
                p = dp + len
                if type == 0x2F { return t }
                if type == 0x03, t.name.isEmpty {
                    t.name = latin1(data).trimmingCharacters(in: .whitespacesAndNewlines.union(.controlCharacters))
                }
                if type == 0x21, let port = data.first { t.port = Int(port) }
                t.events.append(SMFEvent(tick: tick, status: 0xFF, metaType: type, data: data))
            case 0xF0, 0xF7:
                let (len, dp) = vlq(b, p, end)
                let dEnd = min(end, dp + len)
                t.events.append(SMFEvent(tick: tick, status: 0xF0, data: Array(b[dp..<dEnd])))
                p = dp + len
            case 0xF1...0xFE:
                continue // system common / realtime bytes don't belong in a file: skip
            default:
                let kind = status & 0xF0
                let need = (kind == 0xC0 || kind == 0xD0) ? 1 : 2
                guard p + need <= end else { p = end; break }
                let d1 = b[p] & 0x7F
                let d2 = need == 2 ? b[p + 1] & 0x7F : 0
                p += need
                t.events.append(SMFEvent(tick: tick, status: status, d1: d1, d2: d2))
            }
        }
        return t
    }

    /// Variable-length quantity at `p`; returns (value, next offset).
    static func vlq(_ b: [UInt8], _ p: Int, _ end: Int) -> (Int, Int) {
        var v = 0, i = p
        while i < end {
            let c = b[i]
            i += 1
            v = (v << 7) | Int(c & 0x7F)
            if c & 0x80 == 0 || i - p >= 4 { break }
        }
        return (v, i)
    }

    static func latin1(_ data: [UInt8]) -> String {
        String(data.map { Character(Unicode.Scalar($0)) })
    }

    private static func tag(_ b: [UInt8], _ i: Int, _ s: String) -> Bool {
        let u = Array(s.utf8)
        guard i >= 0, i + u.count <= b.count else { return false }
        for k in 0..<u.count where b[i + k] != u[k] { return false }
        return true
    }

    private static func isPrintableTag(_ b: [UInt8], _ i: Int) -> Bool {
        guard i + 4 <= b.count else { return false }
        return (0..<4).allSatisfy { (0x20...0x7E).contains(b[i + $0]) }
    }

    private static func find(_ b: [UInt8], _ s: String, from: Int, to: Int) -> Int? {
        var i = max(0, from)
        while i + 4 <= min(to + 4, b.count) {
            if tag(b, i, s) { return i }
            i += 1
        }
        return nil
    }

    private static func be16(_ b: [UInt8], _ i: Int) -> UInt16 { UInt16(b[i]) << 8 | UInt16(b[i + 1]) }
    private static func be32(_ b: [UInt8], _ i: Int) -> Int {
        guard i + 4 <= b.count else { return 0 }
        return Int(b[i]) << 24 | Int(b[i + 1]) << 16 | Int(b[i + 2]) << 8 | Int(b[i + 3])
    }
    private static func le32(_ b: [UInt8], _ i: Int) -> Int {
        guard i + 4 <= b.count else { return 0 }
        return Int(b[i]) | Int(b[i + 1]) << 8 | Int(b[i + 2]) << 16 | Int(b[i + 3]) << 24
    }
}
