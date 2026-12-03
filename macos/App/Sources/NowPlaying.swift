import AppKit
import MediaPlayer
import MidiCanvasCore

/// Control Center / media keys / AirPods: drives the player of the focused (or last played) window.
final class NowPlaying {
    static let shared = NowPlaying()
    private weak var player: Player?
    private var title = ""
    private var registered = false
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
            self?.update()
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

    func update() {
        guard let p = player, p.song != nil else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            MPNowPlayingInfoCenter.default().playbackState = .stopped
            return
        }
        register()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: p.title.isEmpty ? title : p.title,
            MPMediaItemPropertyArtist: "MIDI",
            MPMediaItemPropertyPlaybackDuration: p.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: p.currentTime,
            MPNowPlayingInfoPropertyPlaybackRate: p.isPlaying ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        MPNowPlayingInfoCenter.default().playbackState = p.isPlaying ? .playing : .paused
    }
}
