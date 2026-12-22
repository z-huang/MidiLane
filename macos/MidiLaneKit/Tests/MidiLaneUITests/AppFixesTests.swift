import AppKit
@testable import MidiLaneCore
@testable import MidiLaneUI
import XCTest

@MainActor
final class ReloadTests: XCTestCase {
    /// Regression: a file changed on disk reset the zoom.
    func testReloadKeepsTheZoom() throws {
        let player = Player()
        player.load(try TestSong.make())
        let view = MidiLaneView(player: player, layout: .tracks)
        view.frame = NSRect(x: 0, y: 0, width: 900, height: 500)
        view.layoutSubtreeIfNeeded()
        let vp = view.viewport
        XCTAssertTrue(vp.isFitted)
        player.reload(try TestSong.make())
        XCTAssertTrue(vp.isFitted, "a fitted view stays fitted")
        vp.zoom(4, anchor: 0)
        vp.scrollTime = 1
        let zoom = vp.pxPerSecond
        player.reload(try TestSong.make())
        XCTAssertEqual(vp.pxPerSecond, zoom)
        XCTAssertEqual(vp.scrollTime, 1)
        player.load(try TestSong.make())
        XCTAssertTrue(vp.isFitted, "another song is shown whole")
    }
}

@MainActor
final class FallingRangeTests: XCTestCase {
    private func range(_ tracks: [(UInt8, UInt8)]) throws -> ClosedRange<Int> {
        let player = Player()
        player.load(try TestSong.make(tracks))
        let ml = MidiLaneView(player: player, layout: .falling)
        ml.frame = NSRect(x: 0, y: 0, width: 900, height: 500)
        ml.layoutSubtreeIfNeeded()
        let v = try XCTUnwrap(TestSong.all(FallingNotesView.self, in: ml).first)
        return v.lo...v.hi
    }

    /// Regression: with drums only, kick and snare were left of the keyboard and the view stayed empty.
    func testDrumsOnly() throws {
        let r = try range([(9, 36), (9, 38)])
        XCTAssertTrue(r.contains(36) && r.contains(38), "\(r)")
    }

    func testDrumsDontWidenTheRangeOfOtherTracks() throws {
        XCTAssertEqual(try range([(9, 36), (0, 72)]), try range([(0, 72)]))
    }
}

/// Regression: VoiceOver found nothing in the hand-drawn controls.
@MainActor
final class AccessibilityTests: XCTestCase {
    private func controls(_ v: NSView) -> [String: AccessibleControl] {
        let all = (v.accessibilityChildren() ?? []).compactMap { $0 as? AccessibleControl }
        return Dictionary(uniqueKeysWithValues: all.map { ($0.accessibilityLabel() ?? "", $0) })
    }

    private func view(_ layout: CanvasLayout) throws -> (Player, MidiLaneView, NSWindow) {
        let player = Player()
        player.load(try TestSong.make())
        let ml = MidiLaneView(player: player, layout: layout)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 500), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = ml
        window.layoutIfNeeded()
        return (player, ml, window)
    }

    func testTrackHeader() throws {
        let (player, ml, window) = try view(.tracks)
        defer { window.close() }
        let header = try XCTUnwrap(TestSong.all(TrackHeaderView.self, in: ml).first)
        let id = header.track.id, name = header.track.name
        let c = controls(header)
        let mute = try XCTUnwrap(c["Mute \(name)"]), volume = try XCTUnwrap(c["Volume of \(name)"]), pan = try XCTUnwrap(c["Pan of \(name)"])
        XCTAssertNotNil(c["Solo \(name)"])
        XCTAssertTrue(window.frame.contains(mute.accessibilityFrame()))
        XCTAssertFalse(mute.accessibilityFrame().isEmpty)

        XCTAssertEqual(mute.accessibilityValue() as? Int, 0)
        XCTAssertTrue(mute.accessibilityPerformPress())
        XCTAssertTrue(player.mixerState(id).muted)
        XCTAssertEqual(mute.accessibilityValue() as? Int, 1, "the same element shows the new state")
        XCTAssertFalse(mute.accessibilityPerformIncrement())

        XCTAssertTrue(volume.accessibilityPerformDecrement())
        XCTAssertEqual(player.mixerState(id).gainDb, -1)
        XCTAssertEqual(volume.accessibilityValueDescription(), "-1.0 dB")
        for _ in 0..<70 { _ = volume.accessibilityPerformDecrement() }
        XCTAssertEqual(player.mixerState(id).gainDb, -.infinity)
        XCTAssertTrue(volume.accessibilityPerformIncrement())
        XCTAssertEqual(player.mixerState(id).gainDb, -59)

        XCTAssertTrue(pan.accessibilityPerformIncrement())
        XCTAssertEqual(player.mixerState(id).pan, 0.125)
        XCTAssertEqual(pan.accessibilityValueDescription(), "8R")
    }

    func testTransport() throws {
        let (player, _, window) = try view(.tracks)
        defer { window.close() }
        let viewport = Viewport() // the bar holds it weakly
        defer { withExtendedLifetime(viewport) {} }
        let bar = TransportBar(player: player, viewport: viewport, theme: .dark)
        bar.frame = NSRect(x: 0, y: 0, width: 900, height: 44)
        let c = controls(bar)
        for label in ["Play", "Stop", "Metronome", "Follow playhead", "Time", "Song"] { XCTAssertNotNil(c[label], label) }
        XCTAssertTrue(try XCTUnwrap(c["Metronome"]).accessibilityPerformPress())
        XCTAssertTrue(player.metronomeEnabled)
        XCTAssertEqual(c["Metronome"]?.accessibilityValue() as? Int, 1)
    }

    func testLegend() throws {
        let (player, ml, window) = try view(.falling)
        defer { window.close() }
        let legend = try XCTUnwrap(TestSong.all(LegendView.self, in: ml).first)
        legend.layoutSubtreeIfNeeded()
        let t = player.tracks[1]
        XCTAssertTrue(try XCTUnwrap(controls(legend)["Solo \(t.name)"]).accessibilityPerformPress())
        XCTAssertTrue(player.mixerState(t.id).solo)
    }
}

enum TestSong {
    /// One 4 s note per track: (channel, pitch).
    static func make(_ tracks: [(UInt8, UInt8)] = [(0, 60), (1, 64)]) throws -> MidiSong {
        var d = Array("MThd".utf8) + [0, 0, 0, 6, 0, 1, 0, UInt8(tracks.count), 1, 0xE0]
        for (i, t) in tracks.enumerated() {
            let ev: [UInt8] = [0, 0xFF, 0x03, 2, 0x54, 0x31 + UInt8(i), 0, 0x90 | t.0, t.1, 100, 0x9E, 0, 0x80 | t.0, t.1, 0, 0, 0xFF, 0x2F, 0]
            d += Array("MTrk".utf8) + [0, 0, 0, UInt8(ev.count)] + ev
        }
        return try MidiSong(data: Data(d), name: "t")
    }

    @MainActor static func all<T: NSView>(_ type: T.Type, in root: NSView) -> [T] {
        ((root as? T).map { [$0] } ?? []) + root.subviews.flatMap { all(type, in: $0) }
    }
}
