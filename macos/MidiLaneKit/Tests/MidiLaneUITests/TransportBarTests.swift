import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

final class TransportBarTests: XCTestCase {
    /// Regression: the bar's layer redraws only on `needsDisplay` (`.onSetNeedsDisplay`), and a window resize didn't
    /// set it, so while resizing the top bar kept showing its old layout (cut off, or not filling the width).
    @MainActor
    func testResizeRedrawsTheBar() throws {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 44), styleMask: [.titled, .resizable],
                              backing: .buffered, defer: false)
        let host = NSView(frame: NSRect(x: 0, y: 0, width: 1180, height: 44))
        window.contentView = host
        let bar = TransportBar(player: Player(), viewport: Viewport(), theme: .dark)
        bar.layoutNames = ["Tracks", "Tracks + Roll", "Piano roll", "Falling"]
        host.addSubview(bar)
        bar.frame = host.bounds
        func settle() {
            window.contentView?.layoutSubtreeIfNeeded()
            window.displayIfNeeded()
            CATransaction.flush()
            bar.layer?.displayIfNeeded()
        }
        settle()
        let before = bar.draws
        XCTAssertGreaterThan(before, 0)

        bar.frame = NSRect(x: 0, y: 0, width: 640, height: 44) // how MidiLaneView.layout() resizes it
        settle()
        XCTAssertGreaterThan(bar.draws, before, "a resize redraws the bar")

        let after = bar.draws
        bar.frame = NSRect(x: 0, y: 0, width: 640, height: 44)
        settle()
        XCTAssertEqual(bar.draws, after, "same size: no redraw")
    }
}

final class LevelMeterTests: XCTestCase {
    func testRisesAtOnceHoldsThenFalls() {
        var m = LevelMeter()
        XCTAssertTrue(m.update((0.5, 0), now: 0, dt: 0.016, silence: -60))
        XCTAssertEqual(m.left.level, -6.02, accuracy: 0.01)
        XCTAssertEqual(m.right.level, LevelMeter.floor)
        XCTAssertTrue(m.update((0, 0), now: 0.5, dt: 0.5, silence: -60))
        XCTAssertEqual(m.left.level, -19.02, accuracy: 0.01, "26 dB per second")
        XCTAssertEqual(m.left.hold, -6.02, accuracy: 0.01)
        for i in 6...60 { _ = m.update((0, 0), now: Double(i) / 10, dt: 0.1, silence: -60) }
        XCTAssertFalse(m.update((0, 0), now: 6.1, dt: 0.1, silence: -60), "at rest")
        XCTAssertFalse(m.clipped)
    }

    func testClipMark() {
        var m = LevelMeter()
        _ = m.update((0, 1.2), now: 0, dt: 0, silence: -60)
        XCTAssertTrue(m.clipped)
        m.resetClip()
        XCTAssertFalse(m.clipped)
    }
}
