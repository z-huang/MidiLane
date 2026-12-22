import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

/// Dragging the track sidebar's edge: the headers' layers redraw only when told to, so without that they kept the old
/// picture (M / S and pan left where they were, a blank strip at the right).
@MainActor
final class SidebarResizeTests: XCTestCase {
    private func song() throws -> MidiSong {
        func track(_ ch: UInt8, _ pitch: UInt8) -> [UInt8] {
            let ev: [UInt8] = [0, 0x90 | ch, pitch, 100, 0x87, 0x40, 0x80 | ch, pitch, 0, 0, 0xFF, 0x2F, 0]
            return Array("MTrk".utf8) + [0, 0, 0, UInt8(ev.count)] + ev
        }
        let d = Array("MThd".utf8) + [0, 0, 0, 6, 0, 1, 0, 2, 1, 0xE0] + track(0, 60) + track(1, 64)
        return try MidiSong(data: Data(d), name: "t")
    }

    private func all<T: NSView>(_ type: T.Type, in root: NSView) -> [T] {
        ((root as? T).map { [$0] } ?? []) + root.subviews.flatMap { all(type, in: $0) }
    }

    private func display(_ window: NSWindow) {
        window.layoutIfNeeded()
        window.displayIfNeeded()
        CATransaction.flush()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    private func check(_ layout: CanvasLayout, _ widen: (MidiLaneView) -> Void) throws {
        let player = Player()
        player.load(try song())
        let ml = MidiLaneView(player: player, layout: layout)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 500), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = ml
        window.orderBack(nil)
        defer { window.close() }
        display(window)
        let headers = all(TrackHeaderView.self, in: ml)
        XCTAssertEqual(headers.count, 2)
        // count real drawing: `needsDisplay` (view and layer) is set by any resize, also when nothing gets drawn
        var drawn: [ObjectIdentifier: CGFloat] = [:]
        // (not the lists of rows: their `layout` sets a new drawer)
        let canvases = all(CanvasView.self, in: ml).filter { !$0.isHidden && $0.drawer != nil && !($0 is FlippedView) }
        for c in canvases {
            let draw = c.drawer
            c.drawer = { ctx, r in drawn[ObjectIdentifier(c)] = r.width; draw?(ctx, r) }
        }
        let before = canvases.map(\.frame.width)
        widen(ml)
        display(window)
        for h in headers { XCTAssertEqual(h.drawnWidth, h.bounds.width, "\(layout): a header kept its old picture") }
        let resized = zip(canvases, before).filter { $0.0.frame.width != $0.1 }.map(\.0)
        XCTAssertFalse(resized.isEmpty)
        for c in resized { XCTAssertEqual(drawn[ObjectIdentifier(c)], c.bounds.width, "\(layout): a canvas kept its old picture") }
    }

    func testTrackListHeadersRedraw() throws {
        try check(.tracks) { $0.arrangement?.headerWidthPreferred = 340 }
    }

    func testPianoRollSidebarRedraws() throws {
        try check(.pianoRoll) { $0.pianoRoll?.sidebarWidthPreferred = 340 }
    }
}
