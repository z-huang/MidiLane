import AppKit
import MidiCanvasCore
import MidiCanvasUI
import QuickLookThumbnailing

/// Finder icons for .mid / .midi / .kar / .rmi: a small piano roll of the song's opening (`MidiThumbnail`).
final class ThumbnailProvider: QLThumbnailProvider {
    override func provideThumbnail(for request: QLFileThumbnailRequest, _ handler: @escaping (QLThumbnailReply?, Error?) -> Void) {
        let song: MidiSong
        do {
            song = try MidiSong(data: Data(contentsOf: request.fileURL), name: request.fileURL.deletingPathExtension().lastPathComponent)
        } catch {
            handler(nil, error) // Finder falls back to the generic icon
            return
        }
        let size = MidiThumbnail.size(fitting: request.maximumSize)
        handler(QLThumbnailReply(contextSize: size) { ctx in
            // The context is contextSize × scale pixels and (macOS 27) not pre-scaled: fill whatever user space it has.
            let user = ctx.width > 0 ? ctx.convertToUserSpace(CGSize(width: ctx.width, height: ctx.height)) : size
            MidiThumbnail.draw(song, in: ctx, rect: CGRect(x: 0, y: 0, width: abs(user.width), height: abs(user.height)))
            return true
        }, nil)
    }
}
