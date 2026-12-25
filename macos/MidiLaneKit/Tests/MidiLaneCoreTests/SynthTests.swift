import Foundation
@testable import MidiLaneCore
@testable import MidiLaneSynth
import XCTest

/// A tiny SF2: program 0 = a looped 480 Hz sine at any key (root 60), program 1 = the same panned left, drum kit = the
/// sine as key 42 and 46, sharing an exclusive class. No effect sends of its own.
enum TestBank {
    static let sampleRate = 48_000

    private static func chunk(_ id: String, _ body: [UInt8]) -> [UInt8] {
        Array(id.utf8) + le32(body.count) + body + (body.count % 2 == 1 ? [0] : [])
    }
    private static func le16(_ v: Int) -> [UInt8] { [UInt8(v & 255), UInt8(v >> 8 & 255)] }
    private static func le32(_ v: Int) -> [UInt8] { le16(v & 0xFFFF) + le16(v >> 16) }
    private static func name(_ s: String) -> [UInt8] { Array(s.utf8) + [UInt8](repeating: 0, count: 20 - s.utf8.count) }

    static func data() -> Data {
        let frames = 4800 // 48 whole periods
        let pcm = (0..<frames).flatMap { i in le16(Int(16_000 * sin(2 * .pi * 480 * Double(i) / Double(sampleRate))) & 0xFFFF) }
        // presets: bank 0 program 0 / 1, bank 128 program 0
        var phdr: [UInt8] = []
        for (i, p) in [("Sine", 0, 0), ("Left", 1, 0), ("Kit", 0, 128), ("EOP", 0, 0)].enumerated() {
            phdr += name(p.0) + le16(p.1) + le16(p.2) + le16(i) + le32(0) + le32(0) + le32(0)
        }
        let pbag = (0...3).flatMap { le16($0) + le16(0) }
        let pgen = (0..<3).flatMap { le16(41) + le16($0) } + le16(0) + le16(0)
        // instruments: Sine (1 zone), Left (1 zone), Kit (2 zones)
        var inst: [UInt8] = [], ibag: [UInt8] = [], igen: [UInt8] = []
        var bags = 0, gens = 0
        func zone(_ g: [(Int, Int)]) {
            ibag += le16(gens) + le16(0)
            for (op, v) in g { igen += le16(op) + le16(v & 0xFFFF) }
            gens += g.count
            bags += 1
        }
        inst += name("Sine") + le16(bags); zone([(54, 1), (53, 0)])
        inst += name("Left") + le16(bags); zone([(17, -500), (54, 1), (53, 0)])
        inst += name("Kit") + le16(bags)
        zone([(43, 42 | 42 << 8), (57, 1), (58, 60), (54, 1), (53, 0)])
        zone([(43, 46 | 46 << 8), (57, 1), (58, 60), (54, 1), (53, 0)])
        inst += name("EOI") + le16(bags)
        ibag += le16(gens) + le16(0)
        igen += le16(0) + le16(0)
        let shdr = name("sine") + le32(0) + le32(frames) + le32(0) + le32(frames) + le32(sampleRate) + [60, 0] + le16(0) + le16(1)
            + name("EOS") + [UInt8](repeating: 0, count: 26)
        let none = [UInt8](repeating: 0, count: 10)
        let pdta = chunk("phdr", phdr) + chunk("pbag", pbag) + chunk("pmod", none) + chunk("pgen", pgen) + chunk("inst", inst)
            + chunk("ibag", ibag) + chunk("imod", none) + chunk("igen", igen) + chunk("shdr", shdr)
        let body = Array("sfbk".utf8)
            + chunk("LIST", Array("INFO".utf8) + chunk("ifil", le16(2) + le16(1)))
            + chunk("LIST", Array("sdta".utf8) + chunk("smpl", pcm + [UInt8](repeating: 0, count: 92)))
            + chunk("LIST", Array("pdta".utf8) + pdta)
        return Data(chunk("RIFF", body))
    }

    static func url() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("midilane-test-\(UUID().uuidString).sf2")
        try data().write(to: url)
        return url
    }

    static let shared: SoundFont = {
        let url = try! TestBank.url()
        defer { try? FileManager.default.removeItem(at: url) } // stays mapped
        return try! SoundFont(url: url, sampleRate: 48_000)
    }()
}

/// Rendered stereo audio.
struct Audio {
    var left: [Float], right: [Float]

    init(_ r: SongRenderer, seconds: Double) {
        let n = Int(seconds * 48_000)
        left = [Float](repeating: 0, count: n)
        right = left
        left.withUnsafeMutableBufferPointer { l in right.withUnsafeMutableBufferPointer { r2 in
            // odd buffer sizes, like a device may ask for
            var at = 0
            while at < n { let c = min(471, n - at); r.render(l.baseAddress! + at, r2.baseAddress! + at, c); at += c }
        } }
    }

    static func rms(_ x: ArraySlice<Float>) -> Double { (x.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(max(1, x.count))).squareRoot() }
    static func slice(_ x: [Float], _ a: Double, _ b: Double) -> ArraySlice<Float> { x[Int(a * 48_000)..<min(x.count, Int(b * 48_000))] }
    func level(_ a: Double, _ b: Double) -> Double { (Self.rms(Self.slice(left, a, b)) + Self.rms(Self.slice(right, a, b))) / 2 }

    /// Hz, from upward zero crossings.
    func pitch(_ a: Double, _ b: Double) -> Double {
        let x = Array(Self.slice(left, a, b))
        let ups = (1..<x.count).filter { x[$0 - 1] < 0 && x[$0] >= 0 }
        guard ups.count > 2 else { return 0 }
        return Double(ups.count - 1) * 48_000 / Double(ups.last! - ups.first!)
    }
}

final class SynthTests: XCTestCase {
    private typealias E = SynthEvent
    /// Dry: no reverb.
    private let dry = E(time: 0, kind: 0xB0, channel: 0, d1: 91, d2: 0)

    private func play(_ events: [SynthEvent], from: Double = 0, seconds: Double, clicks: [Click] = [], _ setup: (SongRenderer) -> Void = { _ in }) -> Audio {
        let r = SongRenderer(bank: TestBank.shared, events: events, clicks: clicks)
        setup(r)
        r.play(from: from)
        return Audio(r, seconds: seconds)
    }
    private func on(_ t: Double, _ note: UInt8 = 60, _ vel: UInt8 = 100, ch: Int = 0) -> E { E(time: t, kind: 0x90, channel: ch, d1: note, d2: vel) }
    private func off(_ t: Double, _ note: UInt8 = 60, ch: Int = 0) -> E { E(time: t, kind: 0x80, channel: ch, d1: note) }
    private func cc(_ t: Double, _ n: UInt8, _ v: UInt8, ch: Int = 0) -> E { E(time: t, kind: 0xB0, channel: ch, d1: n, d2: v) }

    func testPitchFollowsKeyAndBend() {
        XCTAssertEqual(play([dry, on(0.05)], seconds: 0.5).pitch(0.1, 0.5), 480, accuracy: 0.5)
        XCTAssertEqual(play([dry, on(0.05, 72)], seconds: 0.5).pitch(0.1, 0.5), 960, accuracy: 1)
        let up = E(time: 0, kind: 0xE0, channel: 0, d1: 127, d2: 127)
        XCTAssertEqual(play([dry, up, on(0.05)], seconds: 0.5).pitch(0.1, 0.5), 480 * pow(2, 2.0 / 12), accuracy: 1, "±2 semitones by default")
        let range = [cc(0, 101, 0), cc(0, 100, 0), cc(0, 6, 12)]
        XCTAssertEqual(play([dry] + range + [up, on(0.05)], seconds: 0.5).pitch(0.1, 0.5), 960, accuracy: 6, "RPN 0: 12 semitones (the web synth bends 1% short too)")
    }

    func testLevelFollowsVelocityVolumeAndNoteOff() {
        let loud = play([dry, on(0.05, 60, 127), off(0.4)], seconds: 1)
        XCTAssertGreaterThan(loud.level(0.1, 0.4), 0.05)
        XCTAssertLessThan(loud.level(0.6, 1), 1e-5, "released")
        let ratio = { (a: Audio) in a.level(0.1, 0.4) / loud.level(0.1, 0.4) }
        // velocity and volume: 40·log10 (127 / v) dB
        XCTAssertEqual(ratio(play([dry, on(0.05, 60, 64)], seconds: 0.5)), pow(64.0 / 127, 2), accuracy: 0.02)
        XCTAssertEqual(ratio(play([dry, cc(0, 7, 50), on(0.05, 60, 127)], seconds: 0.5)), pow(50.0 / 100, 2), accuracy: 0.02)
    }

    func testSustainPedalHoldsNotes() {
        let a = play([dry, cc(0, 64, 127), on(0.05), off(0.1), cc(0.6, 64, 0)], seconds: 1)
        XCTAssertGreaterThan(a.level(0.3, 0.6), 0.02)
        XCTAssertLessThan(a.level(0.8, 1), 1e-5)
    }

    func testMixerMutesScalesAndPans() {
        let events = [dry, on(0.05)]
        let full = play(events, seconds: 0.4)
        let half = play(events, seconds: 0.4) { $0.setMix([ChannelMix(channel: 0, muted: false, gain: 0.5, pan: 0)]) }
        XCTAssertEqual(half.level(0.1, 0.4) / full.level(0.1, 0.4), 0.5, accuracy: 0.001)
        XCTAssertEqual(play(events, seconds: 0.4) { $0.setMix([ChannelMix(channel: 0, muted: true, gain: 1, pan: 0)]) }.level(0, 0.4), 0)
        let left = play(events, seconds: 0.4) { $0.setMix([ChannelMix(channel: 0, muted: false, gain: 1, pan: -1)]) }
        XCTAssertGreaterThan(Audio.rms(left.left[5000...]), 0.02)
        XCTAssertLessThan(Audio.rms(left.right[5000...]), 1e-5)
        let program = play([dry, E(time: 0, kind: 0xC0, channel: 0, d1: 1), on(0.05)], seconds: 0.4)
        XCTAssertLessThan(Audio.rms(program.right[5000...]), 1e-5, "program 1 is panned left by the bank")
    }

    /// Level meters: each channel on its own, after its gain and pan, back to zero after the note.
    func testChannelPeaks() {
        let r = SongRenderer(bank: TestBank.shared, events: [dry, on(0.05), off(0.3)])
        r.setMix([ChannelMix(channel: 0, muted: false, gain: 0.5, pan: -1)])
        r.play(from: 0)
        func peaks() -> [Float] {
            var p = [Float](repeating: -1, count: r.channelCount * 2)
            p.withUnsafeMutableBufferPointer { r.peaks(into: $0) }
            return p
        }
        let a = Audio(r, seconds: 0.2)
        XCTAssertEqual(Double(peaks()[0]), Double(Audio.slice(a.left, 0.18, 0.2).max()!), accuracy: 0.001)
        XCTAssertLessThan(peaks()[1], 1e-5)
        XCTAssertEqual(Array(peaks()[2...]), [Float](repeating: 0, count: 30))
        _ = Audio(r, seconds: 1)
        XCTAssertEqual(peaks(), [Float](repeating: 0, count: 32))
    }

    func testExclusiveClassCutsTheOpenHiHat() {
        let quiet = cc(0, 91, 0, ch: 9)
        let a = play([quiet, on(0.05, 46, ch: 9), on(0.3, 42, 1, ch: 9)], seconds: 0.8)
        XCTAssertGreaterThan(a.level(0.1, 0.3), 0.02)
        XCTAssertLessThan(a.level(0.6, 0.8), a.level(0.1, 0.3) / 100)
    }

    func testReverbIsOnByDefault() {
        let a = play([on(0.05), off(0.3)], seconds: 1)
        XCTAssertGreaterThan(a.level(0.6, 1), 1e-4)
    }

    /// Seeking brings back controllers and programs set earlier, and plays no old notes.
    func testPlayFromTheMiddleRestoresState() {
        let events = [dry, E(time: 0.1, kind: 0xC0, channel: 0, d1: 1), cc(0.1, 7, 50), on(0.2, 72), off(0.3, 72), on(1.05)]
        let whole = play(events, seconds: 1.5), part = play(events, from: 1, seconds: 0.5)
        XCTAssertEqual(part.level(0, 0.04), 0)
        XCTAssertEqual(part.level(0.1, 0.5), whole.level(1.1, 1.5), accuracy: 1e-4)
        XCTAssertLessThan(Audio.rms(part.right[...]), 1e-5)
    }

    func testPauseReleasesNotesAndKeepsPosition() {
        let r = SongRenderer(bank: TestBank.shared, events: [dry, on(0.05)])
        r.play(from: 0)
        _ = Audio(r, seconds: 0.5)
        XCTAssertEqual(r.position, 0.5, accuracy: 1e-6)
        r.pause()
        _ = Audio(r, seconds: 0.5)
        XCTAssertEqual(r.position, 0.5, accuracy: 1e-6)
        XCTAssertEqual(r.activeVoices, 0)
        XCTAssertFalse(r.isPlaying)
    }

    func testMetronomeClicksOnTheBeat() {
        let clicks = [Click(time: 0.25, accent: true), Click(time: 0.5, accent: false)]
        XCTAssertEqual(play([], seconds: 1, clicks: clicks).level(0, 1), 0, "off by default")
        let a = play([], seconds: 1, clicks: clicks) { $0.metronome = true }
        XCTAssertEqual(a.level(0, 0.249), 0)
        XCTAssertEqual(a.pitch(0.25, 0.27), 1600, accuracy: 30)
        XCTAssertEqual(a.pitch(0.5, 0.52), 1000, accuracy: 30)
        XCTAssertEqual(a.level(0.6, 1), 0)
    }

    /// A–B loop: the note on its start sounds every lap, the one on its end never does, and laps keep time.
    func testLoop() {
        // 480 Hz at 0.5 s, 960 Hz at 1 s (the loop's end), over laps of 0.5 s
        let a = play([dry, on(0.5), off(0.6), on(1, 72), off(1.2, 72)], from: 0, seconds: 4) { $0.loop = (0.5, 1) }
        for lap in 0..<7 {
            let t = 0.5 + Double(lap) * 0.5
            XCTAssertEqual(a.pitch(t + 0.02, t + 0.09), 480, accuracy: 3, "lap \(lap)")
            // the start of the note, to the block: no drift
            XCTAssertGreaterThan(a.level(t + 0.004, t + 0.02), 0.01, "lap \(lap)")
        }
    }

    func testLoopPositionAndClicks() {
        let r = SongRenderer(bank: TestBank.shared, events: [], clicks: [0.0, 0.5, 1].map { Click(time: $0, accent: false) })
        r.metronome = true
        r.loop = (0.5, 1)
        r.play(from: 0)
        XCTAssertNil(r.lap)
        let a = Audio(r, seconds: 3.25)
        XCTAssertEqual(r.position, 0.75, accuracy: 0.004)
        XCTAssertEqual(r.lap?.start, 0.5)
        // one click per lap, on the beat
        for t in stride(from: 0.0, through: 3, by: 0.5) {
            XCTAssertGreaterThan(a.level(t + 0.004, t + 0.02), 0.05, "\(t)")
            XCTAssertLessThan(a.level(t + 0.2, t + 0.24), 1e-3, "\(t)")
        }
        r.loop = nil
        _ = Audio(r, seconds: 0.5)
        XCTAssertEqual(r.position, 1.25, accuracy: 0.004, "cleared: plays on")
    }

    func testMalformedSysExAndMessagesAreSafe() {
        var g = SystemRandomNumberGenerator()
        let heads: [[UInt8]] = [[0x41, 0x10, 0x42, 0x12], [0x43, 0x10, 0x4C], [0x7E, 0x7F], [0x7F, 0x7F, 0x04], [0x7E, 0x7F, 0x08, 0x08], []]
        var events: [E] = []
        for i in 0..<4000 {
            let t = Double(i) / 4000
            if i % 2 == 0 {
                var data = heads[i / 2 % heads.count] + (0..<Int.random(in: 0...20, using: &g)).map { _ in UInt8.random(in: 0...127, using: &g) }
                if heads[i / 2 % heads.count].first == 0x41, data.count > 5 { data[4] = 0x40 | (data[4] & 1) }
                events.append(E(time: t, kind: 0xF0, channel: 0, data: data + [0xF7]))
            } else {
                events.append(E(time: t, kind: UInt8.random(in: 8...14, using: &g) << 4, channel: Int.random(in: 0..<16, using: &g),
                                d1: UInt8.random(in: 0...127, using: &g), d2: UInt8.random(in: 0...127, using: &g)))
            }
        }
        let a = play(events, seconds: 1.5)
        XCTAssertTrue(a.left.allSatisfy(\.isFinite) && a.right.allSatisfy(\.isFinite))
    }

    /// Regression: a corrupt file with bytes above 127 in a GS drum message crashed the app (they index the drum keys).
    func testSysExWithBytesAbove127IsIgnored() {
        let bad: [[UInt8]] = [
            [0x41, 0x10, 0x42, 0x12, 0x41, 0x01, 0xF7, 0x40, 0xF7],
            [0x41, 0x10, 0x42, 0x12, 0x41, 0x02, 0x80, 0x40, 0xF7],
            [0x41, 0x10, 0x42, 0x12, 0x40, 0x11, 0x19, 0xFF, 0xF7],
            [0x43, 0x10, 0x4C, 0x08, 0x00, 0x0B, 0xFF, 0xF7],
        ]
        let gs: [UInt8] = [0x41, 0x10, 0x42, 0x12, 0x40, 0, 0x7F, 0, 0x41, 0xF7]
        let events = [E(time: 0, kind: 0xF0, channel: 0, data: gs)] + bad.map { E(time: 0.01, kind: 0xF0, channel: 0, data: $0) } + [dry, on(0.02)]
        let a = play(events, seconds: 0.4)
        XCTAssertTrue(a.left.allSatisfy(\.isFinite))
        XCTAssertGreaterThan(a.level(0.1, 0.4), 0.02)
    }

    /// SMF → events: tracks merged in playing order, 16 channels per port, SysEx kept.
    func testSongEvents() throws {
        var b = SMFBuilder()
        b.track([(0, SMFBuilder.tempo(120)), (0, [0xF0, 5, 0x7E, 0x7F, 9, 1, 0xF7]), (480, SMFBuilder.on(0, 60)), (960, SMFBuilder.off(0, 60))])
        b.track([(0, [0xFF, 0x21, 1, 1]), (0, [0xC2, 5]), (480, SMFBuilder.on(2, 64)), (960, SMFBuilder.off(2, 64))])
        let e = try MidiSong(data: b.data).synthEvents()
        XCTAssertEqual(e.map(\.kind), [0xF0, 0xC0, 0x90, 0x90, 0x80, 0x80])
        XCTAssertEqual(e.map(\.channel), [0, 18, 0, 18, 0, 18])
        XCTAssertEqual(e[0].data.prefix(4), [0x7E, 0x7F, 9, 1])
        XCTAssertEqual(e[2].time, 0.5, accuracy: 1e-9)
    }
}

/// The app has to sound like the web version. `Fixtures/web-levels.json`: level (dB) of the left and right channel per
/// 100 ms, rendered with the web player's synthesizer (vendor/spessasynth_core, 128-frame blocks at 48 kHz) and
/// GeneralUserGS.sf3. Regression: Apple's synth was 6–20 dB louder with other envelopes, filters and reverb, and the
/// converted bank had its loop points off by 128 frames.
final class WebParityTests: XCTestCase {
    private func check(_ name: String) throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let bank = root.appendingPathComponent("../../../build-resources/GeneralUserGS.sf2").standardized
        guard FileManager.default.fileExists(atPath: bank.path) else { throw XCTSkip("build the app once to convert the sound bank") }
        let web = try JSONDecoder().decode([String: [[Double]]].self, from: Data(contentsOf: root.appendingPathComponent("Fixtures/web-levels.json")))
        let expected = try XCTUnwrap(web[name])
        let song = try MidiSong(data: Data(contentsOf: root.appendingPathComponent("../../../../demo/public/media/\(name).mid").standardized))
        let r = SongRenderer(bank: try SoundFont(url: bank, sampleRate: 48_000), events: song.synthEvents())
        r.play(from: 0)
        let a = Audio(r, seconds: Double(expected.count) / 10)
        for (i, e) in expected.enumerated() {
            let t = Double(i) / 10
            for (channel, want) in zip([a.left, a.right], e) where want > -70 {
                let got = 20 * log10(Audio.rms(Audio.slice(channel, t, t + 0.1)) + 1e-9)
                XCTAssertEqual(got, want, accuracy: 0.1, "\(name) at \(t) s")
            }
        }
    }

    func testBandSoundsLikeTheWeb() throws { try check("band") }
    func testPianoWaltzSoundsLikeTheWeb() throws { try check("piano-waltz") }
}
