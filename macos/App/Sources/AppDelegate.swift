import AppKit
import MidiLaneUI

@main
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var settings: SettingsWindowController?
    private var topBar: TopBarWindowController?
    /// Shows the Open panel (replaced in tests).
    var openPanel: () -> Void = { NSDocumentController.shared.openDocument(nil) }

    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.mainMenu = MainMenu.build()
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        _ = NSDocumentController.shared
    }

    /// No untitled documents: show the Open panel when launched without a file.
    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool {
        DispatchQueue.main.async {
            if NSDocumentController.shared.documents.isEmpty { self.openPanel() }
        }
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        guard !flag else { return true }
        openPanel()
        return false // true would make AppKit ask for an untitled document: a second panel
    }

    @objc func showSettings(_ sender: Any?) {
        if settings == nil { settings = SettingsWindowController() }
        settings?.showWindow(nil)
        settings?.window?.makeKeyAndOrderFront(nil)
    }

    /// Starts with the bar of the layout in front.
    @objc func customizeTopBar(_ sender: Any?) {
        let front = (NSApp.mainWindow?.windowController as? PlayerWindowController)?.canvas.layoutMode
        if topBar == nil { topBar = TopBarWindowController() }
        if let front { topBar?.kind = TopBarKind(front) }
        topBar?.showWindow(nil)
        topBar?.window?.makeKeyAndOrderFront(nil)
    }

    @objc func openHelp(_ sender: Any?) {
        NSWorkspace.shared.open(URL(string: "https://github.com/z-huang/MidiLane")!)
    }
}

/// Shows shortcuts without ⌘ (L, F, ←, …) but leaves them to `MidiLaneView.keyDown`: the menu would also take them from
/// a text field, such as the search field of the Open panel. Space plays wherever the focus is.
final class MainMenuBar: NSMenu {
    override func performKeyEquivalent(with e: NSEvent) -> Bool {
        if e.modifierFlags.isDisjoint(with: [.command, .control]), e.keyCode != 49 { return false }
        return super.performKeyEquivalent(with: e)
    }
}

/// The main menu, built in code (no nib).
enum MainMenu {
    static func build() -> NSMenu {
        let main = MainMenuBar()
        let name = ProcessInfo.processInfo.processName

        main.addItem(submenu("", [
            item("About \(name)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("Settings…", #selector(AppDelegate.showSettings(_:)), ","),
            .separator(),
            servicesItem(),
            .separator(),
            item("Hide \(name)", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit \(name)", #selector(NSApplication.terminate(_:)), "q"),
        ]))

        let recent = NSMenuItem(title: "Open Recent", action: nil, keyEquivalent: "")
        let recentMenu = NSMenu(title: "Open Recent")
        recentMenu.perform(NSSelectorFromString("_setMenuName:"), with: "NSRecentDocumentsMenu")
        recentMenu.addItem(item("Clear Menu", #selector(NSDocumentController.clearRecentDocuments(_:))))
        recent.submenu = recentMenu
        main.addItem(submenu("File", [
            item("Open…", #selector(NSDocumentController.openDocument(_:)), "o"),
            recent,
            .separator(),
            item("Close", #selector(NSWindow.performClose(_:)), "w"),
            item("Show in Finder", #selector(MidiDocument.showInFinder(_:))),
        ]))

        main.addItem(submenu("Edit", [
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ]))

        var layouts: [NSMenuItem] = []
        for (i, l) in CanvasLayout.allCases.enumerated() {
            let it = item(l.label, #selector(PlayerWindowController.setLayout(_:)), "\(i + 1)")
            it.tag = i
            layouts.append(it)
        }
        var clips: [NSMenuItem] = []
        for (i, c) in ClipMode.allCases.enumerated() {
            let it = item(["Segments", "One per Track", "Whole Song", "None"][i], #selector(PlayerWindowController.setClipMode(_:)))
            it.tag = i
            clips.append(it)
            _ = c
        }
        main.addItem(submenu("View", layouts + [
            .separator(),
            item("Show Piano Roll Below Tracks", #selector(PlayerWindowController.toggleDetail(_:)), "e", []),
            item("Show Track Sidebar", #selector(PlayerWindowController.toggleTrackSidebar(_:)), "b"),
            .separator(),
            item("Zoom In", #selector(PlayerWindowController.zoomInView(_:)), "+"),
            item("Zoom Out", #selector(PlayerWindowController.zoomOutView(_:)), "-"),
            item("Zoom to Fit", #selector(PlayerWindowController.zoomToFit(_:)), "0"),
            item("Readable Zoom", #selector(PlayerWindowController.zoomReadable(_:)), "1", []),
            item("Follow Playhead", #selector(PlayerWindowController.toggleFollow(_:)), "f", []),
            .separator(),
            item("Customize Top Bar…", #selector(AppDelegate.customizeTopBar(_:))),
            submenu("Clips", clips),
            item("Pedals", #selector(PlayerWindowController.togglePedals(_:))),
            item("Velocity as Opacity", #selector(PlayerWindowController.toggleVelocityOpacity(_:))),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ]))

        main.addItem(submenu("Playback", [
            item("Play", #selector(PlayerWindowController.togglePlay(_:)), " ", []),
            item("Stop", #selector(PlayerWindowController.stopPlayback(_:)), "."),
            item("Back to Start", #selector(PlayerWindowController.rewind(_:)), String(UnicodeScalar(NSUpArrowFunctionKey)!)),
            item("Back 2 Seconds", #selector(PlayerWindowController.skipBack(_:)), String(UnicodeScalar(NSLeftArrowFunctionKey)!), []),
            item("Forward 2 Seconds", #selector(PlayerWindowController.skipForward(_:)), String(UnicodeScalar(NSRightArrowFunctionKey)!), []),
            .separator(),
            item("Metronome", #selector(PlayerWindowController.toggleMetronome(_:)), "m", [.command, .option]),
            item("Set Loop Start", #selector(PlayerWindowController.markLoop(_:)), "l", []),
            .separator(),
            item("Mute Selected Track", #selector(PlayerWindowController.muteSelected(_:)), "m", []),
            item("Solo Selected Track", #selector(PlayerWindowController.soloSelected(_:)), "s", []),
            item("Unmute All", #selector(PlayerWindowController.unmuteAll(_:))),
        ]))

        let window = submenu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
        ])
        main.addItem(window)
        NSApp.windowsMenu = window.submenu

        let help = submenu("Help", [item("MidiLane on GitHub", #selector(AppDelegate.openHelp(_:)))])
        main.addItem(help)
        NSApp.helpMenu = help.submenu
        return main
    }

    private static func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.keyEquivalentModifierMask = mods
        return i
    }

    private static func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        let m = NSMenu(title: title)
        items.forEach(m.addItem)
        i.submenu = m
        return i
    }

    private static func servicesItem() -> NSMenuItem {
        let i = NSMenuItem(title: "Services", action: nil, keyEquivalent: "")
        let m = NSMenu(title: "Services")
        i.submenu = m
        NSApp.servicesMenu = m
        return i
    }
}
