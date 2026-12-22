import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

final class MidiThumbnailTests: XCTestCase {
    /// One track (480 ppq, 120 bpm): (pitch, start beat, length in beats).
    private func song(_ notes: [(Int, Int, Int)]) throws -> MidiSong {
        func vlq(_ v: Int) -> [UInt8] {
            var v = v, out = [UInt8(v & 0x7F)]
            v >>= 7
            while v > 0 { out.insert(UInt8(v & 0x7F) | 0x80, at: 0); v >>= 7 }
            return out
        }
        var events: [(Int, [UInt8])] = []
        for (p, s, l) in notes {
            events.append((s * 480, [0x90, UInt8(p), 100]))
            events.append(((s + l) * 480, [0x80, UInt8(p), 0]))
        }
        var bytes: [UInt8] = [], last = 0
        for (t, e) in events.sorted(by: { $0.0 < $1.0 }) { bytes += vlq(t - last) + e; last = t }
        bytes += [0, 0xFF, 0x2F, 0]
        let n = bytes.count
        var d: [UInt8] = Array("MThd".utf8) + [0, 0, 0, 6, 0, 0, 0, 1, 1, 0xE0]
        d += Array("MTrk".utf8) + [UInt8(n >> 24 & 0xFF), UInt8(n >> 16 & 0xFF), UInt8(n >> 8 & 0xFF), UInt8(n & 0xFF)] + bytes
        return try MidiSong(data: Data(d), name: "t")
    }

    func testSizeFitsTheRequestAt4by3() {
        XCTAssertEqual(MidiThumbnail.size(fitting: CGSize(width: 256, height: 256)), CGSize(width: 256, height: 192))
        XCTAssertEqual(MidiThumbnail.size(fitting: CGSize(width: 400, height: 150)), CGSize(width: 200, height: 150))
        XCTAssertEqual(MidiThumbnail.size(fitting: .zero), .zero)
    }

    func testSpanStartsAtTheFirstNoteAndPadsANarrowRange() throws {
        let s = try XCTUnwrap(MidiThumbnail.span(of: song([(60, 4, 1), (62, 6, 2)])))
        XCTAssertEqual(s.start, 2, accuracy: 1e-9) // beat 4 at 120 bpm
        XCTAssertEqual(s.end, 4, accuracy: 1e-9)
        XCTAssertGreaterThanOrEqual(s.hi - s.lo + 1, 24)
        XCTAssertTrue((s.lo...s.hi).contains(60) && (s.lo...s.hi).contains(62))
    }

    func testSpanCapsALongSongAndStaysInMidiRange() throws {
        let s = try XCTUnwrap(MidiThumbnail.span(of: song([(0, 0, 1), (127, 200, 1)]), maxDuration: 40))
        XCTAssertEqual(s.end - s.start, 40, accuracy: 1e-9)
        XCTAssertGreaterThanOrEqual(s.lo, 0)
        XCTAssertLessThanOrEqual(s.hi, 127)
    }

    /// Regression: 40 seconds and every pitch in one icon made the notes too small to see.
    func testShowsFewEnoughNotesToSeeThem() throws {
        // a low outlier, then a long melody
        let s = try XCTUnwrap(MidiThumbnail.span(of: song([(24, 0, 1)] + (0..<100).map { (72 + $0 % 12, $0, 1) })))
        XCTAssertLessThanOrEqual(s.end - s.start, 10)
        XCTAssertLessThanOrEqual(s.hi - s.lo + 1, 36)
        XCTAssertTrue((s.lo...s.hi).contains(72) && (s.lo...s.hi).contains(83))
    }

    func testLeavesOutDrumsUnlessTheyAreAlone() throws {
        let media = URL(fileURLWithPath: #filePath).appendingPathComponent("../../../../../demo/public/media").standardizedFileURL
        let band = try MidiSong(data: Data(contentsOf: media.appendingPathComponent("band.mid")), name: "band")
        XCTAssertTrue(band.tracks.contains(where: \.isDrum))
        XCTAssertFalse(MidiThumbnail.tracks(of: band).contains(where: \.isDrum))
        let drums = try MidiSong(data: Data(contentsOf: media.appendingPathComponent("drums-groundtruth.mid")), name: "drums")
        XCTAssertNotNil(MidiThumbnail.span(of: drums))
    }

    func testDrawsNotesAndAnEmptySongWithoutNotes() throws {
        XCTAssertNil(MidiThumbnail.span(of: try song([])))
        XCTAssertNotNil(MidiThumbnail.image(try song([]), size: CGSize(width: 64, height: 48)))
        let img = try XCTUnwrap(MidiThumbnail.image(try song([(60, 0, 8)]), size: CGSize(width: 64, height: 48), scale: 1))
        XCTAssertEqual(img.width, 64)
        XCTAssertEqual(img.height, 48)
    }

    /// Now Playing artwork: the system rounds it, so the picture itself must reach into the corners.
    func testUnroundedPictureIsOpaqueInTheCorners() throws {
        func cornerAlpha(rounded: Bool) throws -> CGFloat {
            let img = try XCTUnwrap(MidiThumbnail.image(try song([(60, 0, 8)]), size: CGSize(width: 64, height: 64), scale: 1, rounded: rounded))
            return try XCTUnwrap(NSBitmapImageRep(cgImage: img).colorAt(x: 63, y: 0)).alphaComponent
        }
        XCTAssertEqual(try cornerAlpha(rounded: false), 1)
        XCTAssertLessThan(try cornerAlpha(rounded: true), 0.5)
    }
}
