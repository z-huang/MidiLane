import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

/// Setting the A–B loop with the mouse and the keyboard.
@MainActor
final class LoopTests: XCTestCase {
    private var window: NSWindow!
    private var player: Player!

    override func tearDown() async throws { window?.close() }

    /// One note of 8 beats: 4 s.
    private func open(_ layout: CanvasLayout) throws -> MidiLaneView {
        let ev: [UInt8] = [0, 0x90, 60, 100, 0x9E, 0x00, 0x80, 60, 0, 0, 0xFF, 0x2F, 0]
        let d = Array("MThd".utf8) + [0, 0, 0, 6, 0, 1, 0, 1, 1, 0xE0] + Array("MTrk".utf8) + [0, 0, 0, UInt8(ev.count)] + ev
        player = Player()
        player.load(try MidiSong(data: Data(d), name: "t"))
        let ml = MidiLaneView(player: player, layout: layout)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 400), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = ml
        window.layoutIfNeeded()
        return ml
    }

    private func ruler(_ root: NSView) -> TimelineSurface? {
        if let s = root as? TimelineSurface, s.setsLoop { return s }
        return root.subviews.lazy.compactMap { self.ruler($0) }.first
    }

    private func drag(_ v: NSView, _ a: Double, _ b: Double, _ mods: NSEvent.ModifierFlags = []) {
        func send(_ type: NSEvent.EventType, _ x: Double) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: v.convert(CGPoint(x: x, y: 10), to: nil), modifierFlags: mods, timestamp: 0,
                               windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        }
        v.mouseDown(with: send(.leftMouseDown, a))
        if a != b { v.mouseDragged(with: send(.leftMouseDragged, b)) }
        v.mouseUp(with: send(.leftMouseUp, b))
    }

    func testRuler() throws {
        for layout in [CanvasLayout.tracks, .pianoRoll] {
            let ml = try open(layout)
            let r = try XCTUnwrap(ruler(ml))
            let x = { ml.viewport.timeToX($0) }
            drag(r, x(3) - 3, x(1) + 3, .shift)
            XCTAssertEqual(try XCTUnwrap(player.loopRange).start, 1, accuracy: 1e-6, "snaps to the grid")
            XCTAssertEqual(try XCTUnwrap(player.loopRange).end, 3, accuracy: 1e-6)
            XCTAssertEqual(player.currentTime, 0, "not a seek")
            XCTAssertFalse(ml.viewport.interacting)
            drag(r, x(3), x(2))
            XCTAssertEqual(try XCTUnwrap(player.loopRange).end, 2, accuracy: 1e-6, "edge")
            drag(r, x(1), x(0.5) + 3, .option)
            XCTAssertEqual(x(try XCTUnwrap(player.loopRange).start), x(0.5) + 3, accuracy: 0.01, "⌥: no snapping")
            drag(r, 300, 300, .shift)
            XCTAssertNil(player.loopRange, "shift + click clears")
            drag(r, x(1), x(2))
            XCTAssertNil(player.loopRange)
            XCTAssertEqual(player.currentTime, 2, accuracy: 0.01, "a plain drag still scrubs")
            window.close()
        }
    }

    func testKey() throws {
        for layout in CanvasLayout.allCases {
            let ml = try open(layout)
            func press() {
                ml.keyDown(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil,
                                                  characters: "l", charactersIgnoringModifiers: "l", isARepeat: false, keyCode: 37)!)
            }
            player.seek(1)
            press()
            player.seek(2)
            press()
            XCTAssertEqual(player.loopRange, LoopRange(start: 1, end: 2))
            press()
            XCTAssertNil(player.loopRange)
            window.close()
        }
    }
}
