import AppKit
import MidiLaneCore
@testable import MidiLaneUI
import XCTest

/// Two-finger scrolling moves both axes at once: a slightly slanted horizontal swipe used to count as vertical only.
@MainActor
final class ScrollTests: XCTestCase {
    private var window: NSWindow!

    override func tearDown() async throws { window?.close() }

    /// 12 tracks (more than fit), with pitches over the whole range so the piano roll scrolls too.
    private func song() throws -> MidiSong {
        func track(_ i: UInt8) -> [UInt8] {
            let p = 12 + i * 9
            let ev: [UInt8] = [0, 0x90 | (i % 9), p, 100, 0xC0, 0x00, 0x80 | (i % 9), p, 0, 0, 0xFF, 0x2F, 0]
            return Array("MTrk".utf8) + [0, 0, 0, UInt8(ev.count)] + ev
        }
        let d = Array("MThd".utf8) + [0, 0, 0, 6, 0, 1, 0, 12, 1, 0xE0] + (0..<12).flatMap { track(UInt8($0)) }
        return try MidiSong(data: Data(d), name: "t")
    }

    private func all<T: NSView>(_ type: T.Type, in root: NSView) -> [T] {
        ((root as? T).map { [$0] } ?? []) + root.subviews.flatMap { all(type, in: $0) }
    }

    private func open(_ layout: CanvasLayout) throws -> MidiLaneView {
        let player = Player()
        player.load(try song())
        let ml = MidiLaneView(player: player, layout: layout)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 400), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = ml
        window.orderBack(nil)
        settle()
        return ml
    }

    private func settle(_ s: Double = 0.1) {
        window.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(s))
    }

    /// A trackpad event; `phase`: 1 began, 2 changed, 4 ended.
    private func swipe(_ v: NSView, dx: Int32, dy: Int32, phase: Int64) {
        let cg = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)!
        cg.flags = [] // else it carries the modifiers held on the real keyboard: ⌘ zooms
        cg.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
        cg.setIntegerValueField(.scrollWheelEventScrollPhase, value: phase)
        v.scrollWheel(with: NSEvent(cgEvent: cg)!)
    }

    private func gesture(_ v: NSView, dx: Int32, dy: Int32) {
        // spread out like a trackpad's: the scroll view applies them on the next screen refresh
        for i in 0..<6 {
            swipe(v, dx: dx, dy: dy, phase: i == 0 ? 1 : 2)
            settle(0.03)
        }
        swipe(v, dx: 0, dy: 0, phase: 4)
        settle()
    }

    func testTracksScrollBothWays() throws {
        for (dx, dy) in [(-4, -10), (-10, -4)] as [(Int32, Int32)] {
            let ml = try open(.tracks)
            let a = try XCTUnwrap(ml.arrangement)
            a.viewport.zoom(8, anchor: 0)
            settle()
            let scroll = try XCTUnwrap(all(NSScrollView.self, in: a).first)
            let lane = try XCTUnwrap(all(TimelineSurface.self, in: scroll).first)
            let t0 = a.viewport.scrollTime
            gesture(lane, dx: dx, dy: dy)
            XCTAssertEqual((a.viewport.scrollTime - t0) * a.viewport.pxPerSecond, Double(-dx) * 6, accuracy: 1, "\(dx), \(dy): time")
            XCTAssertEqual(Double(scroll.contentView.bounds.minY), Double(-dy) * 6, accuracy: 1, "\(dx), \(dy): tracks")
            window.close()
        }
    }

    func testPianoRollScrollsBothWays() throws {
        for (dx, dy) in [(-4, -10), (-10, -4)] as [(Int32, Int32)] {
            let ml = try open(.pianoRoll)
            let r = try XCTUnwrap(ml.pianoRoll)
            r.viewport.zoom(8, anchor: 0)
            for _ in 0..<5 { r.zoomRows(200) }
            settle()
            let notes = try XCTUnwrap(all(TimelineSurface.self, in: r).first { $0.panY != nil })
            let pan = notes.panY!
            var panned: CGFloat = 0
            notes.panY = { panned += $0; return pan($0) }
            let t0 = r.viewport.scrollTime
            gesture(notes, dx: dx, dy: dy)
            XCTAssertEqual((r.viewport.scrollTime - t0) * r.viewport.pxPerSecond, Double(-dx) * 6, accuracy: 1, "\(dx), \(dy): time")
            XCTAssertEqual(Double(panned), Double(-dy) * 6, accuracy: 1, "\(dx), \(dy): rows")
            window.close()
        }
    }

    /// Scrolling to other tracks during playback, with fingers that drift sideways, must not turn following off.
    func testVerticalDriftKeepsFollowing() {
        XCTAssertFalse(TimelineSurface.scrollsTime(dx: 2, dy: 10, following: true))
        XCTAssertTrue(TimelineSurface.scrollsTime(dx: 6, dy: 10, following: true))
        XCTAssertTrue(TimelineSurface.scrollsTime(dx: 2, dy: 10, following: false))
        XCTAssertFalse(TimelineSurface.scrollsTime(dx: 0, dy: 10, following: false))
    }
}
