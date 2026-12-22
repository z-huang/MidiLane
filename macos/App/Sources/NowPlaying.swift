import AppKit
import MediaPlayer
import MidiLaneCore
import MidiLaneUI

/// Control Center / media keys / AirPods: drives the player of the focused (or last played) window.
final class NowPlaying {
    static let shared = NowPlaying()
    private weak var player: Player?
    private var title = ""
    private var registered = false
    /// The artwork of `artworkSong`, drawn once per song (`update` runs on every play / pause / seek).
    private var artwork: MPMediaItemArtwork?
    private weak var artworkSong: MidiSong?
    private var observer: NSObjectProtocol?

    private init() {
        observer = NotificationCenter.default.addObserver(forName: Player.willPlayNotification, object: nil, queue: .main) { [weak self] note in
            guard let self, let p = note.object as? Player else { return }
            self.player = p
            self.title = p.title
            self.update()
        }
    }

    func focus(_ p: Player, title: String) {
        // a playing window keeps the media controls until it stops
        if let cur = player, cur !== p, cur.isPlaying { return }
        player = p
        self.title = title
        register()
        update()
    }

    /// The player's window closed.
    func forget(_ p: Player) {
        guard player === p else { return }
        player = nil
        update()
    }

    private func register() {
        guard !registered else { return }
        registered = true
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in self?.player?.play(); return .success }
        c.pauseCommand.addTarget { [weak self] _ in self?.player?.pause(); return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in self?.player?.toggle(); return .success }
        c.stopCommand.addTarget { [weak self] _ in self?.player?.stop(); return .success }
        c.changePlaybackPositionCommand.addTarget { [weak self] e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.player?.seek(e.positionTime)
            return .success
        }
        c.skipBackwardCommand.preferredIntervals = [5]
        c.skipForwardCommand.preferredIntervals = [5]
        c.skipBackwardCommand.addTarget { [weak self] _ in
            guard let p = self?.player else { return .noSuchContent }
            p.seek(p.currentTime - 5)
            return .success
        }
        c.skipForwardCommand.addTarget { [weak self] _ in
            guard let p = self?.player else { return .noSuchContent }
            p.seek(p.currentTime + 5)
            return .success
        }
    }

    /// A square piano roll of the song's opening, like its Finder icon. Without artwork the system shows an empty
    /// placeholder. Corners are left square: the system rounds them.
    private func artwork(for song: MidiSong) -> MPMediaItemArtwork? {
        if let artwork, artworkSong === song { return artwork }
        let size = CGSize(width: 512, height: 512)
        artworkSong = song
        artwork = MidiThumbnail.image(song, size: size, rounded: false).map { cg in
            let image = NSImage(cgImage: cg, size: size)
            return MPMediaItemArtwork(boundsSize: size) { _ in image }
        }
        return artwork
    }

    func update() {
        guard let p = player, let song = p.song else {
            artwork = nil
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            MPNowPlayingInfoCenter.default().playbackState = .stopped
            return
        }
        register()
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: p.title.isEmpty ? title : p.title,
            MPMediaItemPropertyArtist: "MIDI",
            MPMediaItemPropertyPlaybackDuration: p.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: p.currentTime,
            MPNowPlayingInfoPropertyPlaybackRate: p.isPlaying ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        if let artwork = artwork(for: song) { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = p.isPlaying ? .playing : .paused
    }
}
