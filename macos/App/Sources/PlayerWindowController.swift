import AppKit
import MidiCanvasCore
import MidiCanvasUI

/// One window per document: the MidiCanvas UI under a transparent titlebar, transport in the titlebar row.
final class PlayerWindowController: NSWindowController, NSWindowDelegate, NSMenuItemValidation {
    let canvas: MidiCanvasView
    private var player: Player { canvas.player }
    private var prefsObserver: NSObjectProtocol?
    private var subs: [Subscription] = []

    init(document: MidiDocument) {
        let prefs = Preferences.shared
        canvas = MidiCanvasView(player: document.player, layout: prefs.layout)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 720),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.minSize = NSSize(width: 560, height: 340)
        window.tabbingMode = .preferred
        window.collectionBehavior.insert(.fullScreenPrimary)
        // an empty compact toolbar gives the titlebar the height of the transport row, centring the window buttons
        let toolbar = NSToolbar(identifier: "player")
        toolbar.showsBaselineSeparator = false
        window.toolbar = toolbar
        window.toolbarStyle = .unifiedCompact
        window.contentView = canvas
        super.init(window: window)
        window.delegate = self
        shouldCascadeWindows = true
        window.setFrameAutosaveName("PlayerWindow")
        canvas.transport.leadingInset = 72
        canvas.onLayoutChange = { Preferences.shared.layout = $0 }
        applyPrefs()
        prefsObserver = NotificationCenter.default.addObserver(forName: Preferences.didChange, object: nil, queue: .main) { [weak self] _ in
            self?.applyPrefs()
        }
        subs.append(player.onPlayState.on { _ in NowPlaying.shared.update() })
        subs.append(player.onLoad.on { NowPlaying.shared.update() })
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        if let prefsObserver { NotificationCenter.default.removeObserver(prefsObserver) }
    }

    private func applyPrefs() {
        let p = Preferences.shared
        canvas.themeMode = p.themeMode
        canvas.clipMode = p.clipMode
        canvas.showPedals = p.showPedals
        canvas.velocityOpacity = p.velocityOpacity
        if player.soundBank != p.soundBank { player.soundBank = p.soundBank }
        window?.appearance = switch p.themeMode {
        case .auto: nil
        case .dark: NSAppearance(named: .darkAqua)
        case .light: NSAppearance(named: .aqua)
        }
    }

    override func windowTitle(forDocumentDisplayName displayName: String) -> String { displayName }

    func windowWillEnterFullScreen(_ notification: Notification) { canvas.transport.leadingInset = 0 }
    func windowDidExitFullScreen(_ notification: Notification) { canvas.transport.leadingInset = 72 }

    func windowDidBecomeKey(_ notification: Notification) {
        NowPlaying.shared.focus(player, title: document?.displayName ?? player.title)
    }

    // MARK: menu actions (responder chain)

    @objc func togglePlay(_ sender: Any?) { player.toggle() }
    @objc func stopPlayback(_ sender: Any?) { player.stop() }
    @objc func rewind(_ sender: Any?) { player.seek(0) }
    @objc func skipBack(_ sender: Any?) { player.seek(player.currentTime - 5) }
    @objc func skipForward(_ sender: Any?) { player.seek(player.currentTime + 5) }
    @objc func toggleMetronome(_ sender: Any?) { player.metronomeEnabled.toggle() }

    @objc func toggleFollow(_ sender: Any?) {
        canvas.viewport.follow = canvas.viewport.follow == .off ? .anchor : .off
        canvas.transport.needsDisplay = true
    }

    @objc func setLayout(_ sender: NSMenuItem) {
        let l = CanvasLayout.allCases[sender.tag]
        canvas.layoutMode = l
        Preferences.shared.layout = l
    }

    @objc func toggleTrackSidebar(_ sender: Any?) { canvas.toggleSidebar() }
    @objc func zoomInView(_ sender: Any?) { canvas.zoom(1.5) }
    @objc func zoomOutView(_ sender: Any?) { canvas.zoom(1 / 1.5) }
    @objc func zoomToFit(_ sender: Any?) { canvas.zoomFit() }
    @objc func zoomReadable(_ sender: Any?) { canvas.zoomComfort() }
    @objc func togglePedals(_ sender: Any?) { Preferences.shared.showPedals.toggle() }
    @objc func toggleVelocityOpacity(_ sender: Any?) { Preferences.shared.velocityOpacity.toggle() }

    @objc func setClipMode(_ sender: NSMenuItem) { Preferences.shared.clipMode = ClipMode.allCases[sender.tag] }

    @objc func muteSelected(_ sender: Any?) {
        guard let id = canvas.selectedTrackId else { return }
        player.setMuted(id, !player.mixerState(id).muted)
    }

    @objc func soloSelected(_ sender: Any?) {
        guard let id = canvas.selectedTrackId else { return }
        player.setSolo(id, !player.mixerState(id).solo)
    }

    @objc func unmuteAll(_ sender: Any?) {
        for t in player.tracks {
            player.setMuted(t.id, false)
            player.setSolo(t.id, false)
        }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(togglePlay(_:)):
            item.title = player.isPlaying ? "Pause" : "Play"
        case #selector(toggleMetronome(_:)):
            item.state = player.metronomeEnabled ? .on : .off
        case #selector(toggleFollow(_:)):
            item.state = canvas.viewport.follow != .off ? .on : .off
            return canvas.layoutMode != .falling
        case #selector(setLayout(_:)):
            item.state = CanvasLayout.allCases[item.tag] == canvas.layoutMode ? .on : .off
        case #selector(toggleTrackSidebar(_:)):
            item.title = canvas.sidebarShown ? "Hide Track Sidebar" : "Show Track Sidebar"
            return canvas.layoutMode != .falling
        case #selector(zoomToFit(_:)), #selector(zoomReadable(_:)):
            return canvas.layoutMode != .falling
        case #selector(togglePedals(_:)):
            item.state = Preferences.shared.showPedals ? .on : .off
        case #selector(toggleVelocityOpacity(_:)):
            item.state = Preferences.shared.velocityOpacity ? .on : .off
        case #selector(setClipMode(_:)):
            item.state = ClipMode.allCases[item.tag] == Preferences.shared.clipMode ? .on : .off
            return canvas.arrangement != nil
        case #selector(muteSelected(_:)), #selector(soloSelected(_:)):
            return canvas.selectedTrackId != nil
        default: break
        }
        return true
    }
}
