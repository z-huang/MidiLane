import AppKit
import MidiCanvasCore
import MidiCanvasUI

/// A MIDI file opened for viewing / playback (viewer role: never saved).
final class MidiDocument: NSDocument {
    private(set) var song: MidiSong?
    let player = Player(soundBank: Preferences.shared.soundBank)

    override class var autosavesInPlace: Bool { false }
    override class var readableTypes: [String] { ["public.midi-audio", "com.midicanvas.kar", "com.midicanvas.rmi"] }
    override class func isNativeType(_ type: String) -> Bool { false }

    override func read(from data: Data, ofType typeName: String) throws {
        let name = fileURL?.deletingPathExtension().lastPathComponent ?? "Untitled"
        do {
            let s = try MidiSong(data: data, name: name, splitBy: Preferences.shared.splitMode)
            song = s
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

    /// Reload when the file changes on disk (e.g. re-exported from a DAW), keeping position and mixer.
    override func presentedItemDidChange() {
        super.presentedItemDidChange()
        DispatchQueue.main.async { [weak self] in
            guard let self, let url = self.fileURL, let data = try? Data(contentsOf: url) else { return }
            try? self.read(from: data, ofType: self.fileType ?? "public.midi-audio")
            self.fileModificationDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        }
    }

    override func close() {
        player.pause()
        super.close()
    }
}

extension MidiDocument {
    @objc func showInFinder(_ sender: Any?) {
        if let url = fileURL { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    }
}
