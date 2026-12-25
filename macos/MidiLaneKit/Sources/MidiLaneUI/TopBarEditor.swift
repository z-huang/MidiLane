import AppKit

/// The layouts that share a top bar. Falling notes have their own: no sidebar, no timeline to follow.
public enum TopBarKind: String, CaseIterable, Sendable {
    case timeline, falling

    public init(_ layout: CanvasLayout) { self = layout == .falling ? .falling : .timeline }

    public var label: String { self == .timeline ? "Tracks & Piano Roll" : "Falling Notes" }

    /// The items to choose from.
    public var allItems: [TransportItem] {
        let all: [TransportItem] = [.sidebar, .rewind, .play, .stop, .time, .position, .tempo, .title, .metronome, .abLoop, .follow, .zoomToggle, .layout, .spacer]
        return self == .timeline ? all : all.filter { $0 != .sidebar && $0 != .follow }
    }

    /// The items a bar starts with.
    public var defaultItems: [TransportItem] {
        [.play, .stop, .time, .position, .tempo, .title, .metronome, .follow, .zoomToggle].filter(allItems.contains)
    }

    /// The transport for the chosen items (nil = default). Falling notes have no whole song to zoom to: their zoom item is
    /// zoom out + in. The status isn't up for choice: it only shows while loading or on an error.
    func transportItems(_ chosen: [TransportItem]?) -> [TransportItem] {
        var items = (chosen ?? defaultItems).filter(allItems.contains)
        if self == .falling { items = items.flatMap { $0 == .zoomToggle ? [.zoomOut, .zoomIn] : [$0] } }
        let at = items.firstIndex(of: .title).map { $0 + 1 } ?? items.firstIndex(of: .spacer) ?? items.count
        items.insert(.status, at: at)
        return items
    }
}

/// Puts the top bar together by dragging: the bar on top, every item below. Drag an item into the bar, along it, or out
/// of it; clicking one below adds or removes it.
public final class TopBarEditor: NSView {
    /// Whose bar it is. Set the `items` after it.
    public var kind: TopBarKind {
        didSet {
            guard kind != oldValue, held == nil else { return }
            ButtonTip.shared.hover(nil, .null, of: self, theme: theme)
            // the zoom item looks different
            let row = items
            items = []
            items = row
            needsDisplay = true
        }
    }
    /// The items in the bar. Setting them doesn't call `onChange`.
    public var items: [TransportItem] {
        get { chips.map(\.item) }
        set {
            guard newValue != items, held == nil else { return }
            chips.forEach { $0.removeFromSuperview() }
            chips = newValue.map(makeChip)
            arrange(animated: false)
        }
    }
    public var onChange: (([TransportItem]) -> Void)?

    static let maxSpaces = 3
    private static let tile = CGSize(width: 136, height: 66), columns = 7, margin: CGFloat = 20
    var barRect: CGRect { CGRect(x: Self.margin, y: Self.margin, width: bounds.width - Self.margin * 2, height: 48) }

    /// An item in the bar or under the pointer.
    private final class Chip: CanvasView {
        let item: TransportItem
        init(_ item: TransportItem) {
            self.item = item
            super.init()
            passThrough = true
        }
        required init?(coder: NSCoder) { fatalError() }
    }

    private var chips: [Chip] = []
    private var theme = Theme.editorDark
    private var controls = AccessibleControls()
    private var tracking: NSTrackingArea?

    /// The press: what is under it and where it started.
    private var press: (chip: Chip?, item: TransportItem, at: CGPoint)?
    /// The chip being dragged: where it was in the bar (nil = new), whether it was picked up below, its grab point.
    private var held: (chip: Chip, from: Int?, fromPalette: Bool, grab: CGPoint)?
    /// Where the held chip would land.
    private var gap: Int?

    public static let size = CGSize(width: tile.width * CGFloat(columns) + margin * 2, height: 252)

    override public var isFlipped: Bool { true }
    override public var intrinsicContentSize: NSSize { Self.size }

    public init(kind: TopBarKind = .timeline, items: [TransportItem]) {
        self.kind = kind
        super.init(frame: CGRect(origin: .zero, size: Self.size))
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        chips = items.map(makeChip)
        arrange(animated: false)
    }

    required init?(coder: NSCoder) { fatalError() }

    override public func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        theme = .matching(effectiveAppearance)
        needsDisplay = true
        chips.forEach { $0.needsDisplay = true }
    }

    override public func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        viewDidChangeEffectiveAppearance()
    }

    private func makeChip(_ item: TransportItem) -> Chip {
        let c = Chip(item)
        c.drawer = { [weak self, unowned c] ctx, r in
            guard let self else { return }
            let lifted = self.held?.chip === c
            if lifted { ctx.fillRoundRect(0, 0, r.width, r.height, self.theme.radius, self.theme.selected) }
            self.drawItem(ctx, item, r, inBar: true)
        }
        addSubview(c)
        return c
    }

    // MARK: layout

    private static func sample(_ item: TransportItem) -> String? {
        switch item {
        case .time: "0:05.0 / 3:20.0"
        case .position: "3.2"
        case .tempo: "120 BPM"
        case .title: "Song Title"
        default: nil
        }
    }

    private func font(_ item: TransportItem) -> NSFont {
        item == .title ? theme.font(weight: .semibold) : item == .time ? theme.digitsFont(weight: .medium) : theme.digitsFont()
    }

    private func width(_ item: TransportItem) -> CGFloat {
        if item == .spacer { return 20 }
        if item == .layout { return TransportBar.layoutSwitchWidth(CanvasLayout.allCases.count) }
        if item == .zoomToggle, kind == .falling { return 70 }
        return Self.sample(item).map { ceil(Text.width($0, font(item))) + 12 } ?? 32
    }

    /// Frames of `row` in the bar; the title and spaces share what is left, like in the real one.
    private func frames(_ row: [TransportItem]) -> [CGRect] {
        let bar = barRect.insetBy(dx: 10, dy: 0)
        let widths = row.map(width)
        let used = widths.reduce(0, +), n = CGFloat(max(1, row.count - 1))
        let gap = max(0, min(6, (bar.width - used) / n))
        let flexible = row.filter { $0 == .title || $0 == .spacer }.count
        let extra = flexible > 0 ? max(0, bar.width - used - gap * n) / CGFloat(flexible) : 0
        var x = bar.minX
        return zip(row, widths).map { item, w in
            let w = w + (item == .title || item == .spacer ? extra : 0)
            defer { x += w + gap }
            return CGRect(x: x, y: bar.midY - 16, width: w, height: 32)
        }
    }

    private func arrange(animated: Bool) {
        var row = chips.map(\.item)
        if let held, let gap { row.insert(held.chip.item, at: gap) }
        var to = frames(row)
        if held != nil, let gap { to.remove(at: gap) }
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = animated && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0.16 : 0
            ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
            for (c, f) in zip(chips, to) where c.frame != f {
                if ctx.duration > 0 { c.animator().frame = f } else { c.frame = f }
            }
        }
        needsDisplay = true
    }

    /// Where the held chip goes for a pointer at `p`: nil away from the bar.
    private func gapIndex(_ p: CGPoint) -> Int? {
        guard barRect.insetBy(dx: -20, dy: -16).contains(p) else { return nil }
        return frames(chips.map(\.item)).filter { $0.midX < p.x }.count
    }

    func tileRect(_ item: TransportItem) -> CGRect? {
        kind.allItems.firstIndex(of: item).map { i in
            CGRect(x: Self.margin + CGFloat(i % Self.columns) * Self.tile.width, y: 108 + CGFloat(i / Self.columns) * Self.tile.height,
                   width: Self.tile.width, height: Self.tile.height)
        }
    }

    /// Frame of the bar's item at `i`.
    func barItemRect(_ i: Int) -> CGRect { frames(items)[i] }

    // MARK: drawing

    override public func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let b = barRect
        ctx.fillRoundRect(b.minX, b.minY, b.width, b.height, 9, theme.border)
        ctx.fillRoundRect(b.minX + 1, b.minY + 1, b.width - 2, b.height - 2, 8, theme.panel)
        if let held, let gap {
            var row = chips.map(\.item)
            row.insert(held.chip.item, at: gap)
            let f = frames(row)[gap]
            ctx.fillRoundRect(f.minX, f.minY, f.width, f.height, theme.radius, theme.accent.alpha(0.18))
        } else if chips.isEmpty {
            Text.draw("Drag items here", x: b.midX, cy: b.midY, font: theme.font(), color: theme.textDim, align: .center)
        }
        Text.draw("Drag items into the bar, drag them along it, or drag them out to remove them. Clicking an item below adds or removes it.",
                  x: b.minX, cy: b.maxY + 22, font: theme.font(0.92), color: theme.textDim)
        let used = Set(chips.map(\.item))
        for item in kind.allItems {
            guard let r = tileRect(item) else { continue }
            let gone = item != .spacer && (used.contains(item) || held?.chip.item == item)
            ctx.saveGState()
            if gone { ctx.setAlpha(0.35) }
            let w = min(r.width - 12, width(item) + (item == .spacer ? 20 : 0))
            drawItem(ctx, item, CGRect(x: r.midX - w / 2, y: r.minY + 6, width: w, height: 32), inBar: false)
            let f = theme.font(0.85)
            Text.draw(Text.fit(Self.name(item), f, r.width - 4), x: r.midX, cy: r.minY + 50, font: f, color: theme.textDim, align: .center)
            ctx.restoreGState()
        }
    }

    /// Short name under an item.
    static func name(_ item: TransportItem) -> String {
        switch item {
        case .play: "Play"
        case .follow: "Follow"
        case .zoomToggle: "Zoom"
        case .position: "Bar and Beat"
        case .spacer: "Flexible Space"
        default: item.label
        }
    }

    private func drawItem(_ ctx: CGContext, _ item: TransportItem, _ r: CGRect, inBar: Bool) {
        if let s = Self.sample(item) {
            let f = font(item)
            let color = item == .time || item == .title ? theme.text : theme.textDim
            Text.draw(Text.fit(inBar || item != .time ? s : "0:05.0", f, r.width), x: inBar ? r.minX + 6 : r.midX, cy: r.midY, font: f, color: color,
                      align: inBar ? .left : .center)
        } else if item == .spacer {
            ctx.saveGState()
            ctx.setStroke(theme.textDim.alpha(0.7))
            ctx.setLineWidth(1)
            ctx.setLineDash(phase: 0, lengths: [3, 3])
            ctx.beginPath()
            ctx.addRoundRect(r.minX + 1.5, r.minY + 4.5, max(1, r.width - 3), r.height - 9, 4)
            ctx.strokePath()
            ctx.restoreGState()
        } else if item == .layout {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius + 2, theme.control)
            for (i, l) in CanvasLayout.allCases.enumerated() {
                let seg = CGRect(x: r.minX + 3 + CGFloat(i) * (TransportBar.segment + 2), y: r.minY + 3, width: TransportBar.segment, height: r.height - 6)
                if i == 0 { ctx.fillRoundRect(seg.minX, seg.minY, seg.width, seg.height, theme.radius, theme.accent.alpha(0.16)) }
                l.icon.draw(in: ctx, center: CGPoint(x: seg.midX, y: seg.midY), color: i == 0 ? theme.accent : theme.textDim)
            }
        } else if item == .zoomToggle, kind == .falling {
            for (icon, x) in [(Icon.zoomOut, r.minX), (.zoomIn, r.maxX - 32)] {
                if !inBar { ctx.fillRoundRect(x, r.minY + 1, 32, 30, theme.radius, theme.control) }
                icon.draw(in: ctx, center: CGPoint(x: x + 16, y: r.midY), color: theme.text.alpha(0.85))
            }
        } else {
            if item == .play || !inBar { ctx.fillRoundRect(r.minX, r.minY + 1, r.width, 30, theme.radius, theme.control) }
            TransportBar.icon(item).draw(in: ctx, center: CGPoint(x: r.midX, y: r.midY), color: theme.text.alpha(0.85))
        }
    }

    // MARK: mouse

    override public func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override public var mouseDownCanMoveWindow: Bool { false }

    override public func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
        addTrackingArea(t)
        tracking = t
    }

    /// Names of the bar's items as tooltips.
    override public func mouseMoved(with e: NSEvent) {
        let p = convert(e.locationInWindow, from: nil)
        let c = chips.first { $0.frame.contains(p) }
        ButtonTip.shared.hover(c?.item.label, c?.frame ?? .null, of: self, theme: theme)
    }

    override public func mouseExited(with event: NSEvent) { ButtonTip.shared.hover(nil, .null, of: self, theme: theme) }

    override public func mouseDown(with e: NSEvent) {
        ButtonTip.shared.hover(nil, .null, of: self, theme: theme)
        let p = convert(e.locationInWindow, from: nil)
        if let c = chips.first(where: { $0.frame.contains(p) }) {
            press = (c, c.item, p)
        } else {
            press = kind.allItems.first { tileRect($0)?.contains(p) ?? false }.map { (nil, $0, p) }
        }
    }

    override public func mouseDragged(with e: NSEvent) {
        let p = convert(e.locationInWindow, from: nil)
        if held == nil {
            guard let press, hypot(p.x - press.at.x, p.y - press.at.y) >= 3, lift(press.chip, press.item, press.at) else { return }
        }
        guard let held else { return }
        let c = held.chip
        c.frame.origin = CGPoint(x: p.x - held.grab.x, y: p.y - held.grab.y)
        let g = gapIndex(p)
        // dropping it here takes it out of the bar
        c.alphaValue = g == nil && held.from != nil && !held.fromPalette ? 0.5 : 1
        guard g != gap else { return }
        gap = g
        arrange(animated: true)
    }

    /// Pick up a chip of the bar, or an item from below (which moves the one in the bar, if there is one).
    private func lift(_ pressed: Chip?, _ item: TransportItem, _ p: CGPoint) -> Bool {
        let c: Chip, from: Int?
        if let i = chips.firstIndex(where: { pressed == nil ? $0.item == item && item != .spacer : $0 === pressed }) {
            c = chips.remove(at: i)
            from = i
        } else {
            guard canAdd(item) else { return false }
            c = makeChip(item)
            from = nil
        }
        // the title and spaces are as wide as the room they fill
        let w = width(item) + (item == .spacer ? 12 : 0)
        let grab = pressed == nil ? CGPoint(x: w / 2, y: 16) : CGPoint(x: min(p.x - c.frame.minX, w - 6), y: p.y - c.frame.minY)
        held = (c, from, pressed == nil, grab)
        c.frame = CGRect(x: p.x - grab.x, y: p.y - grab.y, width: w, height: 32)
        c.needsDisplay = true
        addSubview(c, positioned: .above, relativeTo: nil)
        gap = pressed == nil ? nil : from
        arrange(animated: true)
        return true
    }

    override public func mouseUp(with e: NSEvent) {
        defer { press = nil }
        guard let h = held else {
            if let press, press.chip == nil { toggle(press.item) }
            return
        }
        // an item from below that missed the bar changes nothing
        let to = gap ?? (h.fromPalette ? h.from : nil)
        held = nil
        gap = nil
        h.chip.alphaValue = 1
        h.chip.needsDisplay = true
        if let to { chips.insert(h.chip, at: to) } else { h.chip.removeFromSuperview() }
        arrange(animated: true)
        if to != h.from { onChange?(items) }
    }

    private func canAdd(_ item: TransportItem) -> Bool {
        let n = chips.filter { $0.item == item }.count
        return item == .spacer ? n < Self.maxSpaces : n == 0
    }

    private func toggle(_ item: TransportItem) {
        if canAdd(item) {
            let c = makeChip(item)
            chips.append(c)
            c.frame = frames(items).last!
        } else if let i = chips.lastIndex(where: { $0.item == item }) {
            chips.remove(at: i).removeFromSuperview()
        }
        arrange(animated: true)
        onChange?(items)
    }

    // MARK: accessibility

    override public func isAccessibilityElement() -> Bool { true }
    override public func accessibilityRole() -> NSAccessibility.Role? { .group }
    override public func accessibilityLabel() -> String? { "Top bar items" }

    override public func accessibilityChildren() -> [Any]? {
        controls.update(kind.allItems.map { item in
            (item.rawValue, .toggle(item.label, tileRect(item)!, on: items.contains(item), help: "Show in the top bar") { [weak self] in self?.toggle(item) })
        }, in: self)
    }
}
