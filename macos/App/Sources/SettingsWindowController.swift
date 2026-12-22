import AppKit
import MidiLaneUI

/// Settings: appearance, default layout, clips, track splitting and the sound bank.
final class SettingsWindowController: NSWindowController {
    private let prefs: Preferences
    private var observer: NSObjectProtocol?
    private let theme = NSPopUpButton()
    let layout = NSPopUpButton()
    let clips = NSPopUpButton()
    private let split = NSPopUpButton()
    private let bank = NSPopUpButton()
    private let bankPath = NSTextField(labelWithString: "")

    init(prefs: Preferences = .shared) {
        self.prefs = prefs
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 240), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Settings"
        super.init(window: window)
        build()
        window.center()
        observer = NotificationCenter.default.addObserver(forName: Preferences.didChange, object: prefs, queue: .main) { [weak self] _ in self?.sync() }
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        theme.addItems(withTitles: ["Match System", "Dark", "Light"])
        layout.addItems(withTitles: CanvasLayout.allCases.map(\.label))
        clips.addItems(withTitles: ["Split at silences", "One per track", "Whole song", "None"])
        split.addItems(withTitles: ["Automatic", "By track", "By channel", "By track and channel"])
        bank.addItems(withTitles: ["GeneralUser GS (bundled)", "Custom SF2…"])
        if Preferences.bundledBankURL == nil { bank.item(at: 0)?.isEnabled = false }
        bank.autoenablesItems = false
        bankPath.textColor = .secondaryLabelColor
        bankPath.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        bankPath.lineBreakMode = .byTruncatingMiddle
        sync()
        for (b, s) in [(theme, #selector(themeChanged)), (layout, #selector(layoutChanged)), (clips, #selector(clipsChanged)),
                       (split, #selector(splitChanged)), (bank, #selector(bankChanged))] {
            b.target = self
            b.action = s
        }
        let label = { (s: String) in NSTextField(labelWithString: s) }
        let grid = NSGridView(views: [
            [label("Appearance:"), theme],
            [label("Layout for new windows:"), layout],
            [label("Clips:"), clips],
            [label("Tracks:"), split],
            [label("Sound bank:"), bank],
            [NSGridCell.emptyContentView, bankPath],
        ])
        grid.column(at: 0).xPlacement = .trailing
        grid.rowAlignment = .firstBaseline
        grid.rowSpacing = 10
        grid.columnSpacing = 8
        grid.translatesAutoresizingMaskIntoConstraints = false
        bankPath.widthAnchor.constraint(lessThanOrEqualToConstant: 260).isActive = true
        let note = NSTextField(wrappingLabelWithString: "Track splitting applies to files opened from now on.")
        note.textColor = .secondaryLabelColor
        note.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        let stack = NSStackView(views: [grid, note])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 14
        stack.edgeInsets = NSEdgeInsets(top: 20, left: 24, bottom: 20, right: 24)
        window?.contentView = stack
    }

    /// Show the current settings (the menus change some of them too).
    private func sync() {
        theme.selectItem(at: ThemeMode.allCases.firstIndex(of: prefs.themeMode) ?? 0)
        layout.selectItem(at: CanvasLayout.allCases.firstIndex(of: prefs.layout) ?? 0)
        clips.selectItem(at: ClipMode.allCases.firstIndex(of: prefs.clipMode) ?? 0)
        split.selectItem(at: ["auto", "track", "channel", "trackChannel"].firstIndex(of: prefs.splitMode.rawValue) ?? 0)
        bank.selectItem(at: Preferences.Bank.allCases.firstIndex(of: prefs.bank) ?? 0)
        updateBankPath()
    }

    private func updateBankPath() {
        bankPath.stringValue = prefs.bank == .custom ? (prefs.customBankURL?.lastPathComponent ?? "No file chosen") : ""
        bankPath.isHidden = prefs.bank != .custom
    }

    @objc private func themeChanged() { prefs.themeMode = ThemeMode.allCases[theme.indexOfSelectedItem] }
    @objc private func layoutChanged() { prefs.layout = CanvasLayout.allCases[layout.indexOfSelectedItem] }
    @objc private func clipsChanged() { prefs.clipMode = ClipMode.allCases[clips.indexOfSelectedItem] }

    @objc private func splitChanged() {
        let raw = ["auto", "track", "channel", "trackChannel"][split.indexOfSelectedItem]
        prefs.splitMode = .init(rawValue: raw) ?? .auto
    }

    @objc private func bankChanged() {
        let choice = Preferences.Bank.allCases[bank.indexOfSelectedItem]
        if choice == .custom {
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.init(filenameExtension: "sf2")].compactMap { $0 }
            panel.message = "Choose an SF2 sound bank (compressed SF3 files are not supported)."
            panel.beginSheetModal(for: window!) { [weak self] r in
                guard let self else { return }
                if r == .OK, let u = panel.url {
                    prefs.customBankURL = u
                    prefs.bank = .custom
                } else {
                    self.bank.selectItem(at: Preferences.Bank.allCases.firstIndex(of: prefs.bank) ?? 0)
                }
                self.updateBankPath()
            }
            return
        }
        prefs.bank = choice
        updateBankPath()
    }
}
