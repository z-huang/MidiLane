import AppKit
@testable import MidiLaneCore
@testable import MidiLaneUI
import XCTest

final class DetailPanelTests: XCTestCase {
    /// Regression: while the piano roll slid out, the tracks kept their short height until the end of the animation, so
    /// the uncovered area was blank first.
    func testTracksFillTheRoomAsSoonAsTheRollCloses() throws {
        let media = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../demo/public/media/band.mid").standardized
        let player = Player()
        let view = MidiLaneView(player: player, layout: .tracks)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 700), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0
        window.contentView = view
        window.orderFront(nil)
        defer { window.close() }
        player.load(try MidiSong(data: Data(contentsOf: media)))
        view.layoutSubtreeIfNeeded()
        let tracks = try XCTUnwrap(view.arrangement)
        let full = tracks.frame.height

        view.detailAnimation = 0
        view.setDetailOpen(true)
        XCTAssertLessThan(tracks.frame.height, full)

        view.detailAnimation = 60
        view.setDetailOpen(false)
        XCTAssertNotNil(view.pianoRoll, "still sliding out")
        XCTAssertEqual(tracks.frame.height, full)
    }

    /// A document reads its file before its window exists. The timeline then never got the song's length, and a restored
    /// window opened zoomed in to the first second.
    func testSongLoadedBeforeTheView() throws {
        let media = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../demo/public/media").standardized
        for layout in [CanvasLayout.tracks, .pianoRoll] {
            let player = Player()
            player.load(try MidiSong(data: Data(contentsOf: media.appendingPathComponent("band.mid"))))
            let view = MidiLaneView(player: player, layout: layout)
            view.frame = NSRect(x: 0, y: 0, width: 1180, height: 720)
            view.layoutSubtreeIfNeeded()
            XCTAssertGreaterThanOrEqual(view.viewport.duration, player.duration)
            XCTAssertGreaterThanOrEqual(view.viewport.endTime, player.duration)
        }
    }
}
