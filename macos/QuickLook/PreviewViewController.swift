import AppKit
import MidiLaneCore
import MidiLaneUI
import QuickLookUI

/// Finder Quick Look (space bar) for .mid / .midi / .kar / .rmi: piano roll with the transport, playable with the
/// app's sounds.
final class PreviewViewController: NSViewController, QLPreviewingController {
    private let player = Player(soundBank: Bundle.main.url(forResource: "GeneralUserGS", withExtension: "sf2"))
    private var canvas: MidiLaneView!
    private var visible = false
    private var loaded = false
    /// Narrower than this = embedded in a Finder window (Get Info, column / gallery view, preview pane), not the space-bar panel,
    /// which opens at `preferredContentSize`. The system doesn't tell an extension which one it is in.
    private static let panelMinWidth: CGFloat = 600

    override func loadView() {
        canvas = MidiLaneView(player: player, layout: .pianoRoll)
        canvas.setSidebar(false)
        canvas.transport.items = [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .zoomToggle]
        view = canvas
        preferredContentSize = NSSize(width: 960, height: 560)
    }

    func preparePreviewOfFile(at url: URL, completionHandler handler: @escaping (Error?) -> Void) {
        do {
            let name = url.deletingPathExtension().lastPathComponent
            let song = try MidiSong(data: Data(contentsOf: url), name: name)
            player.load(song, title: name)
            loaded = true
            handler(nil)
            autoplay()
        } catch {
            handler(error)
        }
    }

    private var embedded: Bool { view.frame.width < Self.panelMinWidth }

    override func viewDidLayout() {
        super.viewDidLayout()
        canvas.compact = embedded
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        visible = true
        autoplay()
    }

    override func viewWillDisappear() {
        super.viewWillDisappear()
        visible = false
        player.pause()
    }

    /// Start right away in the space-bar panel, like Finder does for audio files; when embedded in a Finder window,
    /// selecting a file stays silent.
    private func autoplay() {
        guard visible, loaded, !embedded else { return }
        player.play()
    }
}
