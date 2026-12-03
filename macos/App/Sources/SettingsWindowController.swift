import AppKit
import MidiCanvasUI

/// Settings: appearance, default layout, clips, track splitting and the sound bank.
final class SettingsWindowController: NSWindowController {
    private let theme = NSPopUpButton()
    private let layout = NSPopUpButton()
    private let clips = NSPopUpButton()
    private let split = NSPopUpButton()
    private let bank = NSPopUpButton()
    private let bankPath = NSTextField(labelWithString: "")

    init() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 240), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Settings"
        super.init(window: window)
        build()
        window.center()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func build() {
        let p = Preferences.shared
        theme.addItems(withTitles: ["Match System", "Dark", "Light"])
        theme.selectItem(at: ThemeMode.allCases.firstIndex(of: p.themeMode) ?? 0)
        layout.addItems(withTitles: CanvasLayout.allCases.map(\.label))
        layout.selectItem(at: CanvasLayout.allCases.firstIndex(of: p.layout) ?? 0)
        clips.addItems(withTitles: ["Split at silences", "One per track", "Whole song", "None"])
        clips.selectItem(at: ClipMode.allCases.firstIndex(of: p.clipMode) ?? 0)
        split.addItems(withTitles: ["Automatic", "By track", "By channel", "By track and channel"])
        split.selectItem(at: ["auto", "track", "channel", "trackChannel"].firstIndex(of: p.splitMode.rawValue) ?? 0)
        bank.addItems(withTitles: ["GeneralUser GS (bundled)", "macOS built-in (lighter)", "Custom SF2 / DLS…"])
        bank.selectItem(at: Preferences.Bank.allCases.firstIndex(of: p.bank) ?? 0)
        if Preferences.bundledBankURL == nil { bank.item(at: 0)?.isEnabled = false }
        bank.autoenablesItems = false
        bankPath.textColor = .secondaryLabelColor
        bankPath.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        bankPath.lineBreakMode = .byTruncatingMiddle
        updateBankPath()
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

    private func updateBankPath() {
        let p = Preferences.shared
        bankPath.stringValue = p.bank == .custom ? (p.customBankURL?.lastPathComponent ?? "No file chosen") : ""
        bankPath.isHidden = p.bank != .custom
    }

    @objc private func themeChanged() { Preferences.shared.themeMode = ThemeMode.allCases[theme.indexOfSelectedItem] }
    @objc private func layoutChanged() { Preferences.shared.layout = CanvasLayout.allCases[layout.indexOfSelectedItem] }
    @objc private func clipsChanged() { Preferences.shared.clipMode = ClipMode.allCases[clips.indexOfSelectedItem] }

    @objc private func splitChanged() {
        let raw = ["auto", "track", "channel", "trackChannel"][split.indexOfSelectedItem]
        Preferences.shared.splitMode = .init(rawValue: raw) ?? .auto
    }

    @objc private func bankChanged() {
        let choice = Preferences.Bank.allCases[bank.indexOfSelectedItem]
        if choice == .custom {
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.init(filenameExtension: "sf2"), .init(filenameExtension: "dls")].compactMap { $0 }
            panel.message = "Choose an SF2 or DLS sound bank (SF3 is not supported by the macOS synthesizer)."
            panel.beginSheetModal(for: window!) { [weak self] r in
                guard let self else { return }
                if r == .OK, let u = panel.url {
                    Preferences.shared.customBankURL = u
                    Preferences.shared.bank = .custom
                } else {
                    self.bank.selectItem(at: Preferences.Bank.allCases.firstIndex(of: Preferences.shared.bank) ?? 0)
                }
                self.updateBankPath()
            }
            return
        }
        Preferences.shared.bank = choice
        updateBankPath()
    }
}
