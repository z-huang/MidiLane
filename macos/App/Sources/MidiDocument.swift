import AppKit
import MidiLaneCore
import MidiLaneUI

/// A MIDI file opened for viewing / playback (viewer role: never saved).
final class MidiDocument: NSDocument {
    private(set) var song: MidiSong?
    /// What `song` was read from.
    private var loadedData: Data?
    let player = Player(soundBank: Preferences.shared.soundBank)

    override class var autosavesInPlace: Bool { false }
    override class var readableTypes: [String] { ["public.midi-audio", "com.midilane.kar", "com.midilane.rmi"] }
    override class func isNativeType(_ type: String) -> Bool { false }

    override func read(from data: Data, ofType typeName: String) throws {
        let name = fileURL?.deletingPathExtension().lastPathComponent ?? "Untitled"
        do {
            let s = try MidiSong(data: data, name: name, splitBy: Preferences.shared.splitMode)
            song = s
            loadedData = data
            if windowControllers.isEmpty { player.load(s, title: name) } else { player.reload(s, title: name) }
        } catch {
            throw NSError(domain: NSCocoaErrorDomain, code: NSFileReadCorruptFileError, userInfo: [
                NSLocalizedDescriptionKey: "“\(name)” is not a readable MIDI file.",
                NSLocalizedFailureReasonErrorKey: String(describing: error),
            ])
        }
    }

    override func makeWindowControllers() {
        let wc = PlayerWindowController(document: self)
        addWindowController(wc)
        #if DEBUG
        UITestDriver.startIfRequested(wc)
        #endif
        // `-autoplay YES` (launch argument): start playing on open (testing / scripting)
        if UserDefaults.standard.bool(forKey: "autoplay") { player.play() }
        // `-zoom 4` (launch argument): open zoomed in, so playback follows the playhead (testing / profiling)
        let zoom = UserDefaults.standard.double(forKey: "zoom")
        if zoom > 0 {
            DispatchQueue.main.async { wc.canvas.viewport.zoom(zoom, anchor: 0) }
        }
    }

    /// Reload when the file changes on disk (e.g. re-exported from a DAW), keeping position, view, mixer and colors.
    override func presentedItemDidChange() {
        super.presentedItemDidChange()
        DispatchQueue.main.async { [weak self] in self?.reloadIfChanged() }
    }

    /// The system also reports changes of attributes only (Finder tags, the "last opened" date set by opening it): those
    /// must not interrupt playback.
    func reloadIfChanged() {
        guard let url = fileURL, let data = try? Data(contentsOf: url) else { return }
        if data != loadedData { try? read(from: data, ofType: fileType ?? "public.midi-audio") }
        fileModificationDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
    }

    override func close() {
        player.pause()
        NowPlaying.shared.forget(player)
        super.close()
    }
}

extension MidiDocument {
    @objc func showInFinder(_ sender: Any?) {
        if let url = fileURL { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    }
}
