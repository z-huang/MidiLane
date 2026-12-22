import AppKit
import MidiLaneCore
import MidiLaneUI
import QuickLookUI

/// Finder Quick Look (space bar) for .mid / .midi / .kar / .rmi: piano roll with the transport, playable with the
/// app's sounds.
final class PreviewViewController: NSViewController, QLPreviewingController {
    private let player = Player(soundBank: Bundle.main.url(forResource: "GeneralUserGS", withExtension: "sf2"))
    private var canvas: MidiLaneView!

    override func loadView() {
        canvas = MidiLaneView(player: player, layout: .pianoRoll)
        canvas.setSidebar(false)
        canvas.transport.items = [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .zoomToggle, .layout]
        view = canvas
        preferredContentSize = NSSize(width: 960, height: 560)
    }

    func preparePreviewOfFile(at url: URL, completionHandler handler: @escaping (Error?) -> Void) {
        do {
            let name = url.deletingPathExtension().lastPathComponent
            let song = try MidiSong(data: Data(contentsOf: url), name: name)
            player.load(song, title: name)
            handler(nil)
        } catch {
            handler(error)
        }
    }

    override func viewWillDisappear() {
        super.viewWillDisappear()
        player.pause()
    }
}
