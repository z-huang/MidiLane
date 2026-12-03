import AppKit
import MidiCanvasCore
@testable import MidiCanvasUI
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

        bar.frame = NSRect(x: 0, y: 0, width: 640, height: 44) // how MidiCanvasView.layout() resizes it
        settle()
        XCTAssertGreaterThan(bar.draws, before, "a resize redraws the bar")

        let after = bar.draws
        bar.frame = NSRect(x: 0, y: 0, width: 640, height: 44)
        settle()
        XCTAssertEqual(bar.draws, after, "same size: no redraw")
    }
}
