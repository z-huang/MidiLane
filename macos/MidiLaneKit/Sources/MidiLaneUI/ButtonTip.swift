import AppKit

/// Styled hover tooltip of the buttons (port of `src/ui/buttontips.ts`): a trailing "(…)" in the text is the shortcut,
/// shown as a key cap: "Play / pause (space)" → "Play / pause [space]". One for the app: there is one pointer.
final class ButtonTip {
    static let shared = ButtonTip()
    private static let delay = 0.45
    /// Moving to another button within this long after a tooltip hid shows the next one at once.
    private static let warm = 0.4

    private let view = TipView()
    private weak var owner: NSView?
    private var rect = CGRect.null
    private var timer: Timer?
    private var hiddenAt = -Double.infinity

    static func parse(_ title: String) -> (label: String, key: String?) {
        guard title.hasSuffix(")"), let open = title.lastIndex(of: "("), open > title.startIndex else { return (title, nil) }
        let key = title[title.index(after: open)...].dropLast()
        return (title[..<open].trimmingCharacters(in: .whitespaces), key.isEmpty ? nil : String(key))
    }

    /// The pointer is over the button at `rect` of `owner` (nil text: over no button of `owner`).
    func hover(_ text: String?, _ rect: CGRect, of owner: NSView, theme: Theme) {
        guard let text else {
            if self.owner === owner { hide() }
            return
        }
        if self.owner === owner, self.rect == rect { return }
        let isWarm = view.superview != nil || now() - hiddenAt < Self.warm
        hide()
        self.owner = owner
        self.rect = rect
        let show = { [weak self, weak owner] in
            guard let self, let owner else { return }
            self.show(text, rect, owner, theme)
        }
        if isWarm { show() } else {
            timer = Timer.scheduledTimer(withTimeInterval: Self.delay, repeats: false) { _ in show() }
        }
    }

    /// A press usually changes what the button means: hide until the pointer comes to another button.
    func press() {
        timer?.invalidate()
        view.removeFromSuperview()
        hiddenAt = -.infinity
    }

    private func hide() {
        timer?.invalidate()
        timer = nil
        if view.superview != nil { hiddenAt = now() }
        view.removeFromSuperview()
        owner = nil
        rect = .null
    }

    private func show(_ text: String, _ rect: CGRect, _ owner: NSView, _ theme: Theme) {
        guard let window = owner.window, window.isVisible, let root = window.contentView else { return }
        let (label, key) = Self.parse(text)
        view.set(label, key, theme)
        let b = owner.convert(rect, to: root)
        let size = view.fittingSize
        let gap: CGFloat = 6
        let x = max(4, min(root.bounds.width - size.width - 4, b.midX - size.width / 2))
        // `root` may be flipped or not
        let down: CGFloat = root.isFlipped ? 1 : -1
        let below = down > 0 ? b.maxY + gap : b.minY - gap - size.height
        let above = down > 0 ? b.minY - gap - size.height : b.maxY + gap
        let fits = below >= 4 && below + size.height <= root.bounds.height - 4
        view.frame = CGRect(x: x.rounded(), y: (fits ? below : above).rounded(), width: size.width, height: size.height)
        root.addSubview(view)
    }
}

private final class TipView: NSView {
    private var label = "", key: String?
    private var theme = Theme.dark

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private var font: NSFont { theme.font(0.9) }

    func set(_ label: String, _ key: String?, _ theme: Theme) {
        (self.label, self.key, self.theme) = (label, key, theme)
        wantsLayer = true
        layer?.cornerRadius = theme.radius
        layer?.backgroundColor = theme.tooltip.cg
        layer?.borderColor = theme.border.cg
        layer?.borderWidth = 1
        needsDisplay = true
    }

    override var fittingSize: NSSize {
        let keyW = key.map { ceil(Text.width($0, font)) + 12 + 8 } ?? 0
        return NSSize(width: ceil(Text.width(label, font)) + 18 + keyW, height: 26)
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let cy = bounds.midY
        Text.draw(label, x: 9, cy: cy, font: font, color: theme.tooltipText)
        guard let key else { return }
        let w = ceil(Text.width(key, font)) + 12
        let r = CGRect(x: bounds.width - 9 - w, y: cy - 9, width: w, height: 18)
        ctx.beginPath()
        ctx.addRoundRect(r.minX + 0.5, r.minY + 0.5, r.width - 1, r.height - 1, 4)
        ctx.setStroke(theme.tooltipText.alpha(0.75))
        ctx.setLineWidth(1)
        ctx.strokePath()
        Text.draw(key, x: r.midX, cy: cy, font: font, color: theme.tooltipText.alpha(0.75), align: .center)
    }
}
