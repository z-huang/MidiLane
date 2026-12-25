import AppKit
import MidiLaneUI

/// "Customize Top Bar": drag the items into place. Changes show in every open window right away.
final class TopBarWindowController: NSWindowController {
    private let prefs: Preferences
    private var observer: NSObjectProtocol?
    private let kinds = NSSegmentedControl(labels: TopBarKind.allCases.map(\.label), trackingMode: .selectOne, target: nil, action: nil)
    private let resetButton = NSButton(title: "Reset to Default", target: nil, action: nil)
    let editor: TopBarEditor

    var kind: TopBarKind {
        get { editor.kind }
        set {
            editor.kind = newValue
            sync()
        }
    }

    init(prefs: Preferences = .shared) {
        self.prefs = prefs
        editor = TopBarEditor(items: TopBarKind.timeline.defaultItems)
        let window = NSWindow(contentRect: .zero, styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Customize Top Bar"
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        super.init(window: window)
        editor.onChange = { [weak self] items in
            guard let kind = self?.kind else { return }
            prefs.topBars[kind] = items == kind.defaultItems ? nil : items
        }
        kinds.target = self
        kinds.action = #selector(kindChanged)
        resetButton.target = self
        resetButton.action = #selector(reset)
        let done = NSButton(title: "Done", target: window, action: #selector(NSWindow.performClose(_:)))
        done.keyEquivalent = "\r"
        let bottom = NSStackView()
        bottom.addView(resetButton, in: .leading)
        bottom.addView(done, in: .trailing)
        let stack = NSStackView(views: [kinds, editor, bottom])
        stack.orientation = .vertical
        stack.spacing = 4
        stack.edgeInsets = NSEdgeInsets(top: 14, left: 0, bottom: 16, right: 0)
        NSLayoutConstraint.activate([
            editor.widthAnchor.constraint(equalToConstant: TopBarEditor.size.width),
            editor.heightAnchor.constraint(equalToConstant: TopBarEditor.size.height),
            bottom.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -40),
        ])
        window.contentView = stack
        window.setContentSize(stack.fittingSize)
        window.center()
        sync()
        observer = NotificationCenter.default.addObserver(forName: Preferences.didChange, object: prefs, queue: .main) { [weak self] _ in self?.sync() }
    }

    required init?(coder: NSCoder) { fatalError() }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    private func sync() {
        kinds.selectedSegment = TopBarKind.allCases.firstIndex(of: kind) ?? 0
        editor.items = prefs.topBars[kind] ?? kind.defaultItems
        resetButton.isEnabled = prefs.topBars[kind] != nil
        window?.appearance = prefs.themeMode.appearance
    }

    @objc private func kindChanged() { kind = TopBarKind.allCases[kinds.selectedSegment] }
    @objc private func reset() { prefs.topBars[kind] = nil }
}
