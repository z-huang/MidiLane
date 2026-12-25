import Foundation
@testable import MidiLaneCore
import XCTest

/// Builds Standard MIDI Files in memory (like test/support/midi on the web side).
struct SMFBuilder {
    var ppq = 480
    var tracks: [[UInt8]] = []

    static func vlq(_ v: Int) -> [UInt8] {
        var v = v, out = [UInt8(v & 0x7F)]
        v >>= 7
        while v > 0 {
            out.insert(UInt8(v & 0x7F) | 0x80, at: 0)
            v >>= 7
        }
        return out
    }

    /// Events as (absolute tick, bytes); end-of-track is appended.
    mutating func track(_ events: [(Int, [UInt8])]) {
        var bytes: [UInt8] = []
        var last = 0
        for (tick, ev) in events.sorted(by: { $0.0 < $1.0 }) {
            bytes += Self.vlq(tick - last) + ev
            last = tick
        }
        bytes += [0, 0xFF, 0x2F, 0]
        tracks.append(bytes)
    }

    var data: Data {
        func be32(_ v: Int) -> [UInt8] { [UInt8(v >> 24 & 0xFF), UInt8(v >> 16 & 0xFF), UInt8(v >> 8 & 0xFF), UInt8(v & 0xFF)] }
        var d: [UInt8] = Array("MThd".utf8) + be32(6) + [0, 1, 0, UInt8(tracks.count), UInt8(ppq >> 8), UInt8(ppq & 0xFF)]
        for t in tracks { d += Array("MTrk".utf8) + be32(t.count) + t }
        return Data(d)
    }

    static func tempo(_ bpm: Double) -> [UInt8] {
        let us = Int((60_000_000 / bpm).rounded())
        return [0xFF, 0x51, 3, UInt8(us >> 16), UInt8(us >> 8 & 0xFF), UInt8(us & 0xFF)]
    }

    static func name(_ s: String) -> [UInt8] { [0xFF, 0x03] + vlq(s.utf8.count) + Array(s.utf8) }
    static func on(_ ch: Int, _ p: Int, _ v: Int = 100) -> [UInt8] { [0x90 | UInt8(ch), UInt8(p), UInt8(v)] }
    static func off(_ ch: Int, _ p: Int) -> [UInt8] { [0x80 | UInt8(ch), UInt8(p), 0] }
}

final class TempoMapTests: XCTestCase {
    func testConstantTempo() {
        let m = TempoMap(ppq: 480, tempos: [(0, 120)])
        XCTAssertEqual(m.tickToTime(480), 0.5, accuracy: 1e-9)
        XCTAssertEqual(m.timeToTick(1), 960, accuracy: 1e-9)
        XCTAssertEqual(m.positionAt(2.0).bar, 2) // 4/4 at 120 bpm: a bar is 2 s
        XCTAssertEqual(m.barToTime(3), 4, accuracy: 1e-9)
    }

    func testTempoChange() {
        let m = TempoMap(ppq: 480, tempos: [(0, 120), (1920, 60)])
        XCTAssertEqual(m.tickToTime(1920), 2, accuracy: 1e-9)
        XCTAssertEqual(m.tickToTime(2400), 3, accuracy: 1e-9) // one beat at 60 bpm = 1 s
        XCTAssertEqual(m.timeToTick(3), 2400, accuracy: 1e-6)
        XCTAssertEqual(m.bpmAt(2.5), 60)
    }

    func testTimeSignature() {
        let m = TempoMap(ppq: 480, tempos: [(0, 120)], timeSignatures: [TimeSignatureEvent(tick: 0, numerator: 3, denominator: 4)])
        let p = m.positionAt(1.5 + 0.5) // 3/4: bar 2 starts at 1.5 s
        XCTAssertEqual(p.bar, 2)
        XCTAssertEqual(p.beat, 2)
        XCTAssertEqual(m.secondsPerBarAt(0), 1.5, accuracy: 1e-9)
    }
}

final class MidiSongTests: XCTestCase {
    private func twoTrackSong() throws -> MidiSong {
        var b = SMFBuilder()
        b.track([(0, SMFBuilder.tempo(120))])
        b.track([(0, SMFBuilder.name("Piano")), (0, [0xC0, 0]), (0, SMFBuilder.on(0, 60)), (480, SMFBuilder.off(0, 60)),
                 (480, SMFBuilder.on(0, 64, 80)), (960, SMFBuilder.off(0, 64))])
        b.track([(0, SMFBuilder.name("Beat")), (0, SMFBuilder.on(9, 36)), (120, SMFBuilder.off(9, 36))])
        return try MidiSong(data: b.data, name: "t")
    }

    func testParsesLanes() throws {
        let s = try twoTrackSong()
        XCTAssertEqual(s.tracks.map(\.name), ["Piano", "Beat"])
        XCTAssertEqual(s.tracks.map(\.id), ["midi-0", "midi-1"])
        XCTAssertEqual(s.tracks[0].notes.count, 2)
        XCTAssertEqual(s.tracks[0].notes[1].start, 0.5, accuracy: 1e-9)
        XCTAssertEqual(s.tracks[0].notes[1].velocity, 80)
        XCTAssertEqual(s.tracks[0].pitchRange.lo, 60)
        XCTAssertEqual(s.tracks[0].pitchRange.hi, 64)
        XCTAssertTrue(s.tracks[1].isDrum)
        XCTAssertEqual(s.duration, 1, accuracy: 0.01)
    }

    func testRunningStatusAndNoteOnZeroVelocity() throws {
        var b = SMFBuilder()
        // note on, then "running status" note on with velocity 0 (= note off)
        b.track([(0, [0x90, 60, 100]), (240, [60, 0])])
        let s = try MidiSong(data: b.data)
        XCTAssertEqual(s.tracks.first?.notes.count, 1)
        XCTAssertEqual(s.tracks.first!.notes[0].end, 0.25, accuracy: 1e-9) // default 120 bpm
    }

    func testRejectsGarbage() {
        XCTAssertThrowsError(try MidiSong(data: Data("not a midi file".utf8)))
    }

    func testSplitByChannel() throws {
        var b = SMFBuilder()
        b.track([(0, SMFBuilder.on(0, 60)), (480, SMFBuilder.off(0, 60)), (0, SMFBuilder.on(1, 40)), (480, SMFBuilder.off(1, 40))])
        let s = try MidiSong(data: b.data, splitBy: .auto) // one SMF track with notes → by channel
        XCTAssertEqual(s.tracks.count, 2)
        XCTAssertEqual(s.tracks.map(\.channels), [[0], [1]])
    }

    func testFirstVisibleNote() throws {
        let s = try twoTrackSong()
        let notes = s.tracks[0].notes
        XCTAssertEqual(firstVisibleNote(notes, 0.6, s.tracks[0].maxNoteLength), 1)
        XCTAssertEqual(firstVisibleNote(notes, 0, s.tracks[0].maxNoteLength), 0)
    }

    func testNoteNames() {
        XCTAssertEqual(noteName(60), "C4")
        XCTAssertEqual(noteName(60, middleCOctave: 3), "C3")
        XCTAssertTrue(isBlackKey(61))
        XCTAssertEqual(gmProgramNames[0], "Acoustic Grand Piano")
    }

    func testDemoFiles() throws {
        let media = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../demo/public/media").standardized
        let band = try MidiSong(data: Data(contentsOf: media.appendingPathComponent("band.mid")))
        XCTAssertEqual(band.tracks.count, 5)
        XCTAssertTrue(band.tracks[0].isDrum)
    }
}

final class PlayerEngineTests: XCTestCase {
    private func song() throws -> MidiSong {
        var b = SMFBuilder()
        b.track([(0, SMFBuilder.tempo(120)), (0, SMFBuilder.on(0, 60)), (960, SMFBuilder.off(0, 60))])
        return try MidiSong(data: b.data, name: "t")
    }

    private func waitUntil(_ cond: () -> Bool, timeout: Double = 10) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while !cond(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
        return cond()
    }

    /// Regression: load + play before the sounds were ready set playback up twice, on a running engine.
    func testPlayWhileLoadingStartsOnce() throws {
        let player = Player(soundBank: try TestBank.url())
        var states: [Bool] = []
        let sub = player.onPlayState.on { states.append($0) }
        defer { sub.cancel() }
        player.load(try song())
        player.play()
        XCTAssertTrue(player.isPlaying)
        XCTAssertTrue(waitUntil({ player.currentTime > 0.05 || player.statusText.hasPrefix("Audio error") }), "playback should start")
        if player.statusText.hasPrefix("Audio error") { throw XCTSkip("no audio output: \(player.statusText)") }
        XCTAssertEqual(states, [true])
        XCTAssertTrue(waitUntil({ player.level(player.tracks[0].id).left > 0.01 }), "level meter")
        // seeking while playing goes on from there
        player.seek(0.5)
        XCTAssertEqual(player.currentTime, 0.5, accuracy: 0.02)
        XCTAssertTrue(waitUntil({ player.currentTime > 0.55 }))
        player.pause()
        let t = player.currentTime
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertEqual(player.currentTime, t)
    }

    /// Regression: the audio engine ran from the moment a file was open until it was closed, which kept the Mac awake.
    func testEngineRunsOnlyWhileThereIsSound() throws {
        let player = Player(soundBank: try TestBank.url())
        player.output.idleTimeout = 0.3
        player.load(try song())
        XCTAssertTrue(waitUntil { player.statusText.isEmpty })
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertNil(player.output.engine, "opening a file doesn't start it")
        player.play()
        XCTAssertTrue(waitUntil({ player.currentTime > 0.05 || player.statusText.hasPrefix("Audio error") }))
        if player.statusText.hasPrefix("Audio error") { throw XCTSkip("no audio output: \(player.statusText)") }
        XCTAssertNotNil(player.output.engine)
        player.pause()
        let t = player.currentTime
        XCTAssertTrue(waitUntil({ player.output.engine == nil }), "stops after the tails")
        player.play()
        XCTAssertTrue(waitUntil({ player.currentTime > t + 0.05 }), "and starts again")
        player.pause()
        XCTAssertTrue(waitUntil({ player.output.engine == nil }))
        player.previewNote(60, trackId: nil)
        XCTAssertNotNil(player.output.engine, "a clicked key sounds too")
    }

    /// Regression: seeks and stops didn't reach Control Center.
    func testSeekSignal() throws {
        let player = Player()
        player.load(try song())
        var seeks: [Double] = []
        let sub = player.onSeek.on { seeks.append($0) }
        defer { sub.cancel() }
        player.seek(0.5)
        player.stop()
        XCTAssertEqual(seeks, [0.5, 0])
        player.beginScrub()
        player.seek(0.2)
        player.seek(0.4)
        XCTAssertEqual(seeks.count, 2, "not on every step of a drag")
        player.endScrub()
        XCTAssertEqual(seeks, [0.5, 0, 0.4])
    }

    func testLoopRange() throws {
        let player = Player()
        player.load(try song()) // 1 s
        var changes = 0
        let sub = player.onLoop.on { changes += 1 }
        defer { sub.cancel() }
        player.setLoopRange(.init(start: 0.75, end: 0.25))
        XCTAssertEqual(player.loopRange, .init(start: 0.25, end: 0.75))
        player.setLoopRange(.init(start: 0.5, end: 0.51))
        XCTAssertNil(player.loopRange, "too short")
        player.seek(0.25)
        player.markLoop()
        XCTAssertEqual(player.loopMark, 0.25)
        player.seek(0.75)
        player.markLoop()
        XCTAssertNil(player.loopMark)
        XCTAssertEqual(player.loopRange, .init(start: 0.25, end: 0.75))
        XCTAssertEqual(changes, 4)
        player.reload(try song())
        XCTAssertNotNil(player.loopRange, "the file changed on disk")
        player.load(try song())
        XCTAssertNil(player.loopRange, "another song")
    }

    /// Plays a loop to the end of the song: it goes round instead of ending, and the clock stays inside.
    func testPlaysTheLoop() throws {
        let player = Player(soundBank: try TestBank.url())
        player.load(try song())
        player.setLoopRange(.init(start: 0.7, end: 1))
        player.play()
        XCTAssertTrue(waitUntil({ player.currentTime > 0.05 || player.statusText.hasPrefix("Audio error") }))
        if player.statusText.hasPrefix("Audio error") { throw XCTSkip("no audio output: \(player.statusText)") }
        XCTAssertLessThan(player.currentTime, 0.7, "leads into the loop")
        XCTAssertTrue(waitUntil({ player.tick(); return player.currentTime > 0.75 }))
        var laps = 0, last = 0.0
        let sub = player.onTime.on { t in
            if t < last { laps += 1 }
            last = t
            XCTAssertGreaterThan(t, 0.69)
        }
        let end = Date().addingTimeInterval(1.5)
        while Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)); player.tick() }
        sub.cancel()
        XCTAssertTrue(player.isPlaying)
        XCTAssertTrue((4...6).contains(laps), "\(laps) laps of 0.3 s in 1.5 s")
        player.seek(0.1)
        XCTAssertEqual(player.currentTime, 0.1, accuracy: 0.03)
        player.pause()
    }

    /// Regression: a reload dropped the colors picked for the tracks.
    func testReloadKeepsMixerColorsAndPosition() throws {
        let player = Player()
        player.load(try song())
        let id = player.tracks[0].id
        player.setTrackColor(id, .init(base: "#ff0000"))
        player.setMuted(id, true)
        player.seek(0.5)
        player.reload(try song())
        XCTAssertNotNil(player.tracks[0].color)
        XCTAssertTrue(player.mixerState(id).muted)
        XCTAssertEqual(player.currentTime, 0.5)
        player.load(try song())
        XCTAssertNil(player.tracks[0].color, "another song starts fresh")
    }

    func testMissingSoundBankIsReported() throws {
        let player = Player(soundBank: URL(fileURLWithPath: "/nonexistent.sf2"))
        player.load(try song())
        player.play()
        XCTAssertTrue(waitUntil({ player.statusText.hasPrefix("Audio error") }))
        XCTAssertFalse(player.isPlaying)
    }

    func testChannelMix() throws {
        var b = SMFBuilder()
        b.track([(0, SMFBuilder.on(0, 60)), (960, SMFBuilder.off(0, 60))])
        b.track([(0, SMFBuilder.on(1, 60)), (960, SMFBuilder.off(1, 60))])
        let player = Player()
        let song = try MidiSong(data: b.data)
        player.load(song)
        player.setGainDb(song.tracks[0].id, -20)
        player.setPan(song.tracks[0].id, -0.5)
        player.setSolo(song.tracks[0].id, true)
        let mix = player.channelMix()
        XCTAssertEqual(mix.map(\.channel), [0, 1])
        XCTAssertEqual(mix.map(\.muted), [false, true])
        XCTAssertEqual(mix[0].gain, 0.1, accuracy: 1e-9)
        XCTAssertEqual(mix[0].pan, -0.5)
    }
}

/// Opt-in soak test: ML_SOAK_BANK=<sf2> ML_SOAK_MID=<mid> swift test --filter PlayerSoakTests
final class PlayerSoakTests: XCTestCase {
    func testSoak() throws {
        let env = ProcessInfo.processInfo.environment
        guard let bank = env["ML_SOAK_BANK"], let mid = env["ML_SOAK_MID"] else { throw XCTSkip("set ML_SOAK_BANK / ML_SOAK_MID") }
        let player = Player(soundBank: URL(fileURLWithPath: bank))
        player.load(try MidiSong(data: Data(contentsOf: URL(fileURLWithPath: mid))))
        player.play()
        final class Peak: @unchecked Sendable { var value: Float = 0 }
        let peak = Peak()
        var tapped = false
        let end = Date().addingTimeInterval(Double(env["ML_SOAK_SECONDS"] ?? "8") ?? 8)
        while Date() < end {
            RunLoop.main.run(until: Date().addingTimeInterval(1 / 60))
            player.tick()
            if !tapped, player.currentTime > 0, let mixer = player.output.engine?.mainMixerNode {
                tapped = true
                mixer.installTap(onBus: 0, bufferSize: 4096, format: nil) { b, _ in
                    guard let d = b.floatChannelData else { return }
                    for i in 0..<Int(b.frameLength) { peak.value = max(peak.value, abs(d[0][i])) }
                }
            }
        }
        print("SOAK peak", peak.value, "time", player.currentTime, "status", player.statusText)
        XCTAssertGreaterThan(player.currentTime, 1)
        XCTAssertGreaterThan(peak.value, 0.001, "the output is silent")
    }
}
