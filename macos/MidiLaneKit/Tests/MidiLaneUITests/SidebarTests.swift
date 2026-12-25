import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

/// Regression: the track sidebar went back to its default width on a layout switch, and in every new window.
@MainActor
final class SidebarTests: XCTestCase {
    private func resizer(_ v: NSView?) throws -> ResizerView {
        try XCTUnwrap(v?.subviews.lazy.compactMap { $0 as? ResizerView }.first)
    }

    func testCornerViewFollowsTheLayout() {
        let ml = MidiLaneView(player: Player(), layout: .pianoRoll)
        ml.frame = CGRect(x: 0, y: 0, width: 1200, height: 600)
        let mine = NSView()
        ml.sidebarCorner = mine
        for layout in [CanvasLayout.pianoRoll, .tracks, .falling, .pianoRoll] {
            ml.layoutMode = layout
            ml.layoutSubtreeIfNeeded()
            guard layout != .falling else { continue }
            XCTAssertTrue(mine.isDescendant(of: ml), "\(layout)")
            XCTAssertEqual(mine.frame.size, CGSize(width: layout == .tracks ? 260 : 220, height: 34))
        }
        ml.sidebarCorner = nil
        XCTAssertNil(mine.superview)
    }

    func testWidthIsKept() throws {
        let ml = MidiLaneView(player: Player(), layout: .tracks)
        ml.frame = CGRect(x: 0, y: 0, width: 1200, height: 600)
        ml.layoutSubtreeIfNeeded()
        var saved: [CGFloat?] = []
        ml.onSidebarResize = { saved.append($0) }
        func drag(_ r: ResizerView, _ dx: CGFloat) {
            r.onDrag?(.began, 0)
            r.onDrag?(.changed, dx / 2)
            r.onDrag?(.changed, dx)
            r.onDrag?(.ended, dx)
        }
        drag(try resizer(ml.arrangement), 40)
        XCTAssertEqual(saved, [300], "once, when let go")
        ml.layoutMode = .pianoRoll
        ml.layoutSubtreeIfNeeded()
        XCTAssertEqual(ml.pianoRoll?.sidebarWidth, 300)
        drag(try resizer(ml.pianoRoll), -60)
        XCTAssertEqual(saved, [300, 240])
        // closing it by dragging keeps the width for when it opens again
        drag(try resizer(ml.pianoRoll), -230)
        XCTAssertFalse(ml.sidebarShown)
        ml.setSidebar(true)
        XCTAssertEqual(ml.pianoRoll?.sidebarWidth, 240)
        ml.layoutMode = .tracks
        ml.layoutSubtreeIfNeeded()
        XCTAssertEqual(ml.arrangement?.headerWidth, 240)
        try resizer(ml.arrangement).onDoubleClick?()
        XCTAssertEqual(saved, [300, 240, nil])
        XCTAssertEqual(ml.arrangement?.headerWidth, 260)
        ml.layoutMode = .pianoRoll
        ml.layoutSubtreeIfNeeded()
        XCTAssertEqual(ml.pianoRoll?.sidebarWidth, 220)
    }
}
