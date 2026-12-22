import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

/// The interface shared with the VS Code extension: roll that opens on select, shortcuts, follow, fader detent.
@MainActor
final class ExtensionLookTests: XCTestCase {
    /// A format-1 file with one track per entry: (channel, pitches), a quarter note each at 120 bpm.
    private func song(_ tracks: [(ch: UInt8, pitches: [UInt8])]) throws -> MidiSong {
        var d: [UInt8] = Array("MThd".utf8) + [0, 0, 0, 6, 0, 1, 0, UInt8(tracks.count), 1, 0xE0]
        for t in tracks {
            var b: [UInt8] = []
            for p in t.pitches { b += [0, 0x90 | t.ch, p, 100, 0x83, 0x60, 0x80 | t.ch, p, 0] }
            b += [0, 0xFF, 0x2F, 0]
            d += Array("MTrk".utf8) + [0, 0, UInt8(b.count >> 8), UInt8(b.count & 0xFF)] + b
        }
        return try MidiSong(data: Data(d), name: "t")
    }

    private func canvas(_ height: CGFloat = 700) throws -> MidiLaneView {
        let player = Player()
        let v = MidiLaneView(player: player)
        v.frame = CGRect(x: 0, y: 0, width: 1000, height: height)
        player.load(try song([(0, Array(repeating: 60, count: 80)), (9, [36, 42, 38, 42])]))
        v.layoutSubtreeIfNeeded()
        return v
    }

    private func key(_ chars: String, _ code: UInt16) -> NSEvent {
        NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
                         characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!
    }

    /// Finder's Get Info / preview column: the notes get the room, and the normal interface comes back when it grows.
    func testCompactShowsOnlyTheNotes() throws {
        let player = Player()
        let v = MidiLaneView(player: player, layout: .pianoRoll)
        v.setSidebar(false)
        let items: [TransportItem] = [.play, .time, .layout]
        v.transport.items = items
        v.frame = CGRect(x: 0, y: 0, width: 203, height: 130)
        player.load(try song([(0, [24, 100]), (1, [60])]))
        v.layoutSubtreeIfNeeded()
        let before = v.viewport.width
        v.compact = true
        v.layoutSubtreeIfNeeded()
        XCTAssertEqual(v.viewport.width, 203, "no keyboard: the notes span the full width")
        XCTAssertLessThan(before, 203)
        XCTAssertEqual(v.transport.frame.height, MidiLaneView.compactTransportHeight)
        XCTAssertFalse(v.transport.items.contains(.layout))
        v.compact = false
        v.layoutSubtreeIfNeeded()
        XCTAssertEqual(v.viewport.width, before)
        XCTAssertEqual(v.transport.items, items)
    }

    func testRollOpensOnSelectAndCloses() throws {
        let v = try canvas()
        XCTAssertFalse(v.detailOpen)
        XCTAssertNil(v.arrangement?.selectedId, "nothing selected at first")
        let full = v.arrangement!.frame.height

        v.arrangement!.select(v.player.tracks[0].id)
        XCTAssertTrue(v.detailOpen)
        XCTAssertEqual(v.pianoRoll?.trackFilter, [v.player.tracks[0].id])
        XCTAssertEqual(v.arrangement!.frame.height, full - 280 - 35, "the tracks take the room the roll leaves")
        v.layoutSubtreeIfNeeded()
        let roll = v.convert(v.pianoRoll!.bounds, from: v.pianoRoll!), tracks = v.convert(v.arrangement!.bounds, from: v.arrangement!)
        XCTAssertEqual(tracks.minY, 45, "tracks right under the transport")
        XCTAssertEqual(roll.minY, tracks.maxY + 1, "the roll below them")
        XCTAssertEqual(roll.maxY, v.bounds.height, accuracy: 0.5)

        v.keyDown(with: key("\u{1B}", 53))
        XCTAssertFalse(v.detailOpen)
        XCTAssertNil(v.pianoRoll)
        XCTAssertEqual(v.arrangement!.frame.height, full)
        v.keyDown(with: key("e", 14))
        XCTAssertTrue(v.detailOpen)
    }

    func testRollLeavesRoomForTracksInAShortWindow() throws {
        let v = try canvas(340)
        v.setDetailOpen(true)
        XCTAssertGreaterThanOrEqual(v.arrangement!.frame.height, 180)
        XCTAssertEqual(v.detailHeight, 280, "the chosen height is kept for when the window grows again")
    }

    func testShortcutsWorkWithAChineseInputSource() throws {
        let v = try canvas()
        XCTAssertNotEqual(v.viewport.follow, .off)
        v.keyDown(with: key("ㄑ", 3)) // the F key with Zhuyin
        XCTAssertEqual(v.viewport.follow, .off)
        v.keyDown(with: key("F", 3))
        XCTAssertEqual(v.viewport.follow, .anchor)
    }

    func testToggleZoom() {
        let vp = Viewport()
        vp.reportWidth(vp, 800)
        vp.setDuration(120)
        XCTAssertTrue(vp.isFitted)
        vp.toggleZoom(60)
        XCTAssertFalse(vp.isFitted)
        XCTAssertEqual(vp.pxPerSecond, vp.comfortPxPerSecond, accuracy: 1e-6)
        vp.toggleZoom(60)
        XCTAssertTrue(vp.isFitted)
    }

    func testScrollingByHandStopsFollowingOnlyDuringPlayback() {
        let vp = Viewport(follow: .page)
        vp.reportWidth(vp, 800)
        vp.setDuration(120)
        vp.zoomComfort(0)
        vp.scrollByHand(50, playing: false)
        XCTAssertEqual(vp.follow, .page)
        vp.scrollByHand(50, playing: true)
        XCTAssertEqual(vp.follow, .off)
        // back on while trackpad momentum still comes in: the rest of that scroll is ignored
        vp.toggleFollow()
        XCTAssertEqual(vp.follow, .page, "the mode it had")
        let at = vp.scrollTime
        vp.scrollByHand(50, playing: true)
        XCTAssertEqual(vp.follow, .page)
        XCTAssertEqual(vp.scrollTime, at)
    }

    func testFaderDetentHoldsThenMovesOnWithoutAJump() {
        let up = DragMap(start: 0.5, detent: 0.8)
        XCTAssertEqual(up.value(0, range: 100, free: false).v, 0.5, accuracy: 1e-9)
        XCTAssertEqual(up.value(29, range: 100, free: false).v, 0.79, accuracy: 1e-9)
        XCTAssertTrue(up.value(31, range: 100, free: false).held)
        XCTAssertEqual(up.value(45, range: 100, free: false).v, 0.8)
        XCTAssertEqual(up.value(47, range: 100, free: false).v, 0.81, accuracy: 1e-9)
        XCTAssertEqual(up.value(45, range: 100, free: true).v, 0.95, accuracy: 1e-9, "⌥: no detent")
        let on = DragMap(start: 0.8, detent: 0.8)
        XCTAssertTrue(on.value(-8, range: 100, free: false).held)
        XCTAssertEqual(on.value(-9, range: 100, free: false).v, 0.79, accuracy: 1e-9)
    }

    func testPanSnapsToTheCenter() {
        let m = DragMap(start: 0.2, snapTo: 0.5)
        XCTAssertEqual(m.value(27, range: 100, free: false).v, 0.5)
        XCTAssertEqual(m.value(20, range: 100, free: false).v, 0.4, accuracy: 1e-9)
    }

    func testDrumsGetOneRowPerPitchInUse() throws {
        let v = try canvas()
        v.arrangement!.select(v.player.tracks[1].id)
        XCTAssertEqual(v.pianoRoll?.packedRows, [42, 38, 36])
        v.arrangement!.select(v.player.tracks[0].id)
        XCTAssertNil(v.pianoRoll!.packedRows)
    }

    func testTipShortcut() {
        XCTAssertEqual(ButtonTip.parse("Play / pause (space)").label, "Play / pause")
        XCTAssertEqual(ButtonTip.parse("Play / pause (space)").key, "space")
        XCTAssertNil(ButtonTip.parse("Stop").key)
    }
}
