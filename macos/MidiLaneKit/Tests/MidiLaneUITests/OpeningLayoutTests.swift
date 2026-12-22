import MidiLaneUI
import XCTest

final class OpeningLayoutTests: XCTestCase {
    func testASingleTrackOpensInThePianoRollInsteadOfTheTrackList() {
        XCTAssertEqual(CanvasLayout.tracks.opening(trackCount: 1), .pianoRoll)
        XCTAssertEqual(CanvasLayout.tracks.opening(trackCount: 2), .tracks)
        XCTAssertEqual(CanvasLayout.tracks.opening(trackCount: 0), .tracks)
        XCTAssertEqual(CanvasLayout.pianoRoll.opening(trackCount: 3), .pianoRoll)
        XCTAssertEqual(CanvasLayout.falling.opening(trackCount: 1), .falling)
    }
}
