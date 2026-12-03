import AppKit
import MidiCanvasCore
import MidiCanvasUI
import QuickLookUI

/// Finder Quick Look (space bar) for .mid / .midi / .kar / .rmi: piano roll with the transport, playable with the
/// macOS built-in GS sounds (small and quick to load).
final class PreviewViewController: NSViewController, QLPreviewingController {
    private let player = Player(soundBank: .system)
    private var canvas: MidiCanvasView!

    override func loadView() {
        canvas = MidiCanvasView(player: player, layout: .pianoRoll)
        canvas.setSidebar(false)
        canvas.transport.items = [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .fit, .layout]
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
