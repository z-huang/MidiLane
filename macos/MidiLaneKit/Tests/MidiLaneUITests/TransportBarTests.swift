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
        bar.layouts = CanvasLayout.allCases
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

    /// Regression: pressing a button of the bar (it is in the titlebar) and moving dragged the window.
    @MainActor
    func testButtonsDontDragTheWindow() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 800, height: 44), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let bar = TransportBar(player: Player(), viewport: Viewport(), theme: .dark, items: [.play, .spacer, .metronome])
        window.contentView = bar
        window.layoutIfNeeded()
        func e(_ type: NSEvent.EventType, _ x: CGFloat) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: bar.convert(CGPoint(x: x, y: bar.bounds.midY), to: nil), modifierFlags: [], timestamp: 0,
                               windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        }
        let button = bar.bounds.maxX - 26, empty = bar.bounds.midX
        bar.mouseMoved(with: e(.mouseMoved, button))
        XCTAssertFalse(window.isMovable)
        bar.mouseMoved(with: e(.mouseMoved, empty))
        XCTAssertTrue(window.isMovable)
        // pressed without moving there first; let go elsewhere
        bar.mouseDown(with: e(.leftMouseDown, button))
        bar.mouseExited(with: e(.mouseMoved, empty))
        XCTAssertFalse(window.isMovable, "still pressed")
        bar.mouseUp(with: e(.leftMouseUp, empty))
        XCTAssertTrue(window.isMovable)
    }

    @MainActor
    func testCustomItems() {
        let ml = MidiLaneView(player: Player(), layout: .tracks)
        XCTAssertEqual(ml.transport.items, [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .follow, .zoomToggle])
        ml.layoutMode = .falling
        XCTAssertEqual(ml.transport.items, [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .zoomOut, .zoomIn])
        ml.topBars = [.falling: [.layout, .zoomToggle, .spacer, .sidebar, .play]]
        XCTAssertEqual(ml.transport.items, [.layout, .zoomOut, .zoomIn, .status, .spacer, .play], "no sidebar here")
        ml.layoutMode = .tracks
        XCTAssertEqual(ml.transport.items, [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .follow, .zoomToggle], "a bar of its own")
        ml.topBars = [.timeline: []]
        XCTAssertEqual(ml.transport.items, [.status], "errors still show")
    }
}

/// The "Customize Top Bar" window's editor, with the mouse.
@MainActor
final class TopBarEditorTests: XCTestCase {
    private var editor: TopBarEditor!
    private var window: NSWindow!
    private var changes: [[TransportItem]] = []

    override func setUp() async throws {
        editor = TopBarEditor(items: [.play, .stop, .title, .metronome])
        editor.onChange = { [weak self] in self?.changes.append($0) }
        window = NSWindow(contentRect: editor.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = editor
    }

    override func tearDown() async throws { window.close() }

    private func drag(_ a: CGPoint, _ b: CGPoint) {
        func e(_ type: NSEvent.EventType, _ p: CGPoint) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: editor.convert(p, to: nil), modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber,
                               context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        }
        editor.mouseDown(with: e(.leftMouseDown, a))
        if a != b {
            for k in 1...4 { editor.mouseDragged(with: e(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * CGFloat(k) / 4, y: a.y + (b.y - a.y) * CGFloat(k) / 4))) }
        }
        editor.mouseUp(with: e(.leftMouseUp, b))
        RunLoop.main.run(until: Date().addingTimeInterval(0.25)) // the chips glide into place
    }

    private func mid(_ r: CGRect) -> CGPoint { CGPoint(x: r.midX, y: r.midY) }
    private var away: CGPoint { CGPoint(x: editor.bounds.midX, y: editor.bounds.maxY - 10) }

    func testDragging() throws {
        // from below into the bar, before Stop
        let stop = editor.barItemRect(1)
        drag(mid(try XCTUnwrap(editor.tileRect(.rewind))), CGPoint(x: stop.minX + 2, y: stop.midY))
        XCTAssertEqual(editor.items, [.play, .rewind, .stop, .title, .metronome])
        // along the bar, to the end
        drag(mid(editor.barItemRect(0)), CGPoint(x: editor.barRect.maxX - 2, y: stop.midY))
        XCTAssertEqual(editor.items, [.rewind, .stop, .title, .metronome, .play])
        // out of it
        drag(mid(editor.barItemRect(1)), away)
        XCTAssertEqual(editor.items, [.rewind, .title, .metronome, .play])
        XCTAssertEqual(changes.count, 3)
        // one that is there already moves; missing the bar changes nothing
        drag(mid(try XCTUnwrap(editor.tileRect(.play))), CGPoint(x: editor.barRect.minX + 2, y: stop.midY))
        XCTAssertEqual(editor.items, [.play, .rewind, .title, .metronome])
        drag(mid(try XCTUnwrap(editor.tileRect(.play))), away)
        drag(mid(try XCTUnwrap(editor.tileRect(.layout))), away)
        XCTAssertEqual(editor.items, [.play, .rewind, .title, .metronome])
        XCTAssertEqual(changes.count, 4)
        XCTAssertEqual(editor.subviews.count, 4, "no chip left behind")
    }

    func testClickingAddsAndRemoves() throws {
        let layout = mid(try XCTUnwrap(editor.tileRect(.layout))), space = mid(try XCTUnwrap(editor.tileRect(.spacer)))
        drag(layout, layout)
        XCTAssertEqual(editor.items.last, .layout)
        drag(layout, layout)
        XCTAssertEqual(editor.items, [.play, .stop, .title, .metronome])
        for _ in 0..<TopBarEditor.maxSpaces { drag(space, space) }
        XCTAssertEqual(editor.items.filter { $0 == .spacer }.count, 3)
        let bar = editor.items.count
        drag(mid(editor.barItemRect(0)), mid(editor.barItemRect(0)))
        XCTAssertEqual(editor.items.count, bar, "a click in the bar does nothing")
    }

    func testEverythingFitsInTheBar() {
        for kind in TopBarKind.allCases {
            editor.kind = kind
            editor.items = kind.allItems + [.spacer, .spacer]
            XCTAssertLessThanOrEqual(editor.barItemRect(editor.items.count - 1).maxX, editor.barRect.maxX)
        }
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
