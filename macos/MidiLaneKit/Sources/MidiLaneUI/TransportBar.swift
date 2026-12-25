import AppKit
import MidiLaneCore

/// Built-in transport items (as in the web `TransportItem`), plus `layout` (segmented layout switch). `zoomToggle` is one
/// button for whole song ⇄ readable zoom; its icon shows what a press does.
public enum TransportItem: String, Sendable {
    case play, stop, rewind, time, position, tempo, title, status, spacer, follow, zoomToggle, fit, zoomComfort, zoomIn, zoomOut,
         metronome, abLoop, sidebar, layout

    /// Name in a menu.
    public var label: String {
        switch self {
        case .play: "Play / Pause"
        case .stop: "Stop"
        case .rewind: "Back to Start"
        case .time: "Time"
        case .position: "Bar and Beat"
        case .tempo: "Tempo"
        case .title: "Song Title"
        case .status: "Status"
        case .spacer: "Space"
        case .follow: "Follow Playhead"
        case .zoomToggle: "Zoom (Whole Song ⇄ Readable)"
        case .fit: "Zoom to Fit"
        case .zoomComfort: "Readable Zoom"
        case .zoomIn: "Zoom In"
        case .zoomOut: "Zoom Out"
        case .metronome: "Metronome"
        case .abLoop: "A–B Loop"
        case .sidebar: "Track Sidebar"
        case .layout: "Layout Switch"
        }
    }
}

/// Play / stop / time toolbar (`.ml-transport`): 44 px, buttons 32 × 30, drawn by hand like the web CSS.
public final class TransportBar: NSView {
    public let player: Player
    public weak var viewport: Viewport?
    public var theme: Theme { didSet { needsLayout = true; needsDisplay = true } }
    public var items: [TransportItem] { didSet { needsLayout = true; needsDisplay = true } }
    /// Space left free on the left (e.g. window buttons).
    public var leadingInset: CGFloat = 0 { didSet { needsLayout = true } }
    public var title: String? { didSet { needsDisplay = true } }
    /// Draw the panel background (off when hosted on a translucent titlebar).
    public var drawsBackground = true { didSet { needsDisplay = true } }

    /// Layouts of the switch (the `layout` item), shown as icons, and the selected one.
    public var layouts: [CanvasLayout] = [] { didSet { needsLayout = true } }
    public var selectedLayout = 0 { didSet { needsDisplay = true } }
    public var onLayout: ((Int) -> Void)?
    /// Backs the `sidebar` item.
    public var sidebarVisible: (() -> Bool)?
    public var onSidebar: (() -> Void)?
    /// Called for zoom / fit when the falling-notes layout handles them itself.
    public var onZoom: ((Double) -> Void)?

    private struct Slot {
        var item: TransportItem
        var rect: CGRect
        var segment = -1
    }
    private var slots: [Slot] = []
    private var hover: Int? { didSet { holdWindow() } }
    /// A button is held down.
    private var pressing = false { didSet { holdWindow() } }
    /// Whether the zoom button currently shows the fitted state.
    private var shownFitted = true
    private var subs: [Subscription] = []
    private var timeText = ""
    private var statusText = ""
    private var tracking: NSTrackingArea?

    public static let defaultItems: [TransportItem] = [.play, .stop, .time, .position, .title, .status, .metronome, .follow, .zoomToggle]

    override public var isFlipped: Bool { true }

    public init(player: Player, viewport: Viewport?, theme: Theme, items: [TransportItem] = TransportBar.defaultItems) {
        self.player = player
        self.viewport = viewport
        self.theme = theme
        self.items = items
        super.init(frame: CGRect(x: 0, y: 0, width: 600, height: 44))
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        subs.append(player.onTime.on { [weak self] t in self?.updateTime(t) })
        subs.append(player.onPlayState.on { [weak self] _ in self?.needsDisplay = true })
        subs.append(player.onLoad.on { [weak self] in self?.needsLayout = true; self?.needsDisplay = true })
        subs.append(player.onMetronome.on { [weak self] _ in self?.needsDisplay = true })
        subs.append(player.onLoop.on { [weak self] in self?.needsDisplay = true })
        subs.append(player.onStatus.on { [weak self] s in
            self?.statusText = s
            self?.needsLayout = true
            self?.needsDisplay = true
        })
        if let viewport {
            subs.append(viewport.onFollow.on { [weak self] in self?.needsDisplay = true })
            subs.append(viewport.onChange.on { [weak self, weak viewport] in
                guard let self, let viewport, viewport.isFitted != self.shownFitted else { return }
                self.shownFitted = viewport.isFitted
                self.needsDisplay = true
            })
            shownFitted = viewport.isFitted
        }
        statusText = player.statusText
        updateTime(player.currentTime)
    }

    required init?(coder: NSCoder) { fatalError() }

    override public var intrinsicContentSize: NSSize { NSSize(width: NSView.noIntrinsicMetric, height: 44) }

    private var font: NSFont { theme.font() }
    private var digits: NSFont { theme.digitsFont() }

    private func positionText(_ t: Double) -> String? {
        let pos = player.positionAt(t)
        return player.hasBars && pos.bar > 0 ? "\(pos.bar).\(pos.beat)" : nil
    }

    private func tempoText(_ t: Double) -> String? { player.bpmAt(t).map { "\(Int($0.rounded())) BPM" } }

    private var lastTick = Int.min

    /// Called every frame while playing: formats only when the time could read differently (40 Hz) and redraws only
    /// the time / position / tempo slots when their text changed.
    private func updateTime(_ t: Double) {
        let tick = Int((t * 40).rounded(.down))
        guard tick != lastTick else { return }
        lastTick = tick
        let s = formatTime(t) + "|" + (positionText(t) ?? "") + "|" + (tempoText(t) ?? "")
        guard s != timeText else { return }
        timeText = s
        for slot in slots where slot.item == .time || slot.item == .position || slot.item == .tempo { setNeedsDisplay(slot.rect) }
    }

    // MARK: layout

    private func width(of item: TransportItem) -> CGFloat {
        let t = player.currentTime
        switch item {
        case .time:
            let longest = formatTime(max(player.duration, 1)).map { $0.isNumber ? "0" : String($0) }.joined()
            return ceil(Text.width(longest + " / " + formatTime(player.duration), theme.digitsFont(weight: .medium))) + 12
        case .position: return positionText(t) == nil ? 0 : ceil(Text.width(String(repeating: "0", count: String(max(1, player.positionAt(player.duration).bar)).count) + ".0", digits)) + 12
        case .tempo: return tempoText(t) == nil ? 0 : ceil(Text.width("000 BPM", digits)) + 12
        case .title, .spacer: return 0
        case .status: return statusText.isEmpty ? 0 : min(260, ceil(Text.width(statusText, theme.font(0.9))))
        case .layout: return Self.layoutSwitchWidth(layouts.count)
        default: return 32
        }
    }

    static let segment: CGFloat = 32

    static func layoutSwitchWidth(_ n: Int) -> CGFloat { CGFloat(n) * segment + CGFloat(max(0, n - 1)) * 2 + 6 }

    /// The layer redraws only on `needsDisplay` (`.onSetNeedsDisplay`, so the clock can redraw just its slots): a
    /// resize must ask for the new layout and a full redraw, or a live window resize keeps showing the old bar.
    override public func setFrameSize(_ newSize: NSSize) {
        let changed = newSize != frame.size
        super.setFrameSize(newSize)
        if changed {
            needsLayout = true
            needsDisplay = true
        }
    }

    override public func layout() {
        super.layout()
        needsDisplay = true
        slots = []
        let h = bounds.height
        let gap: CGFloat = 6
        var visible = items.filter { item in
            switch item {
            case .follow, .zoomToggle, .fit, .zoomComfort, .zoomIn, .zoomOut: return viewport != nil || onZoom != nil && item != .follow && item != .zoomToggle
            case .sidebar: return sidebarVisible != nil
            case .layout: return layouts.count > 1
            default: return true
            }
        }
        // Narrow windows: drop the least useful items until it fits
        // (the title keeps at least `minTitle` px when present).
        let minTitle: CGFloat = 60
        func measure(_ vis: [TransportItem]) -> (widths: [CGFloat], need: CGFloat) {
            let widths = vis.map { width(of: $0) }
            let fixed = zip(vis, widths).filter { $0.0 != .title && $0.0 != .spacer }.map(\.1).reduce(0, +)
            let shown = vis.enumerated().filter { widths[$0.offset] > 0 || $0.element == .title || $0.element == .spacer }.count
            let need = leadingInset + 20 + fixed + CGFloat(max(0, shown - 1)) * gap + (vis.contains(.title) ? minTitle : 0)
            return (widths, need)
        }
        var m = measure(visible)
        var drops: [TransportItem] = [.tempo, .status, .rewind, .fit, .zoomComfort, .abLoop, .position, .metronome, .sidebar, .follow, .stop,
                                       .zoomOut, .zoomIn, .zoomToggle, .title, .layout, .time]
        while m.need > bounds.width, !drops.isEmpty {
            let d = drops.removeFirst()
            visible.removeAll { $0 == d }
            m = measure(visible)
        }
        let widths = m.widths
        let fixed = zip(visible, widths).filter { $0.0 != .title && $0.0 != .spacer }.map(\.1).reduce(0, +)
        let flexCount = visible.filter { $0 == .title || $0 == .spacer }.count
        let shown = visible.enumerated().filter { widths[$0.offset] > 0 || $0.element == .title || $0.element == .spacer }.count
        let free = bounds.width - leadingInset - 20 - fixed - CGFloat(max(0, shown - 1)) * gap
        let flex = flexCount > 0 ? max(0, free / CGFloat(flexCount)) : 0
        var x = leadingInset + 10
        for (i, item) in visible.enumerated() {
            var w = widths[i]
            if item == .title || item == .spacer { w = flex }
            if w <= 0, item != .title, item != .spacer { continue }
            if item == .layout {
                slots.append(Slot(item: .spacer, rect: CGRect(x: x, y: (h - 32) / 2, width: w, height: 32), segment: -2))
                var sx = x + 3
                for k in layouts.indices {
                    slots.append(Slot(item: .layout, rect: CGRect(x: sx, y: (h - 26) / 2, width: Self.segment, height: 26), segment: k))
                    sx += Self.segment + 2
                }
            } else {
                let ih: CGFloat = [.time, .position, .tempo, .title, .status, .spacer].contains(item) ? h : 30
                slots.append(Slot(item: item, rect: CGRect(x: x, y: ((h - ih) / 2).rounded(), width: w, height: ih)))
            }
            x += w + gap
        }
    }

    private func tip(_ s: Slot) -> String? {
        s.item == .layout ? "\(layouts[s.segment].label) (⌘\(s.segment + 1))" : tip(s.item)
    }

    private func tip(_ item: TransportItem) -> String? {
        switch item {
        case .play: "Play / pause (space)"
        case .stop: "Stop"
        case .rewind: "Back to start"
        case .follow: "Follow playhead (F)"
        case .zoomToggle: shownFitted ? "Zoom in around the playhead (Z)" : "Show the whole song (Z)"
        case .fit: "Zoom to fit (0)"
        case .zoomComfort: "Zoom to 1:1 around the playhead (1)"
        case .zoomIn: "Zoom in (⌘ + scroll, pinch)"
        case .zoomOut: "Zoom out"
        case .metronome: "Metronome"
        case .abLoop: player.loopRange != nil ? "Clear A–B loop (L)" : player.loopMark != nil ? "Loop: set end B at the playhead (L)" : "Loop: set start A at the playhead (L)"
        case .sidebar: "Show / hide track sidebar"
        default: nil
        }
    }

    // MARK: drawing

    private func isOn(_ item: TransportItem) -> Bool {
        switch item {
        case .follow: return viewport.map { $0.follow != .off } ?? false
        case .metronome: return player.metronomeEnabled
        case .abLoop: return player.loopRange != nil
        case .sidebar: return sidebarVisible?() ?? false
        default: return false
        }
    }

    /// Full or partial redraws since creation (tests).
    private(set) var draws = 0

    override public func draw(_ dirtyRect: NSRect) {
        draws += 1
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        // cacheDisplay passes a dirty rect larger than the bar: never paint outside it
        if drawsBackground { ctx.fill(dirtyRect.intersection(bounds), theme.panel) }
        let t = player.currentTime
        for (i, s) in slots.enumerated() where s.rect.intersects(dirtyRect) {
            let r = s.rect
            switch s.item {
            case .time:
                let b = theme.digitsFont(weight: .medium)
                let cur = formatTime(t)
                Text.draw(cur, x: r.minX + 6, cy: r.midY, font: b, color: theme.text)
                Text.draw(" / " + formatTime(player.duration), x: r.minX + 6 + Text.width(cur, b), cy: r.midY, font: digits, color: theme.textDim)
            case .position:
                if let p = positionText(t) { Text.draw(p, x: r.minX + 6, cy: r.midY, font: digits, color: theme.textDim) }
            case .tempo:
                if let p = tempoText(t) { Text.draw(p, x: r.minX + 6, cy: r.midY, font: digits, color: theme.textDim) }
            case .title:
                let f = theme.font(weight: .semibold)
                Text.draw(Text.fit(title ?? player.title, f, r.width - 6), x: r.minX + 6, cy: r.midY, font: f, color: theme.text)
            case .status:
                let f = theme.font(0.9)
                let err = statusText.lowercased().contains("error") || statusText.lowercased().contains("fail")
                Text.draw(Text.fit(statusText, f, r.width), x: r.minX, cy: r.midY, font: f, color: err ? theme.danger : theme.textDim)
            case .spacer:
                if s.segment == -2 {
                    ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius + 2, theme.control)
                }
            case .layout:
                let on = s.segment == selectedLayout
                if on {
                    ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius, theme.accent.alpha(0.16))
                } else if hover == i {
                    ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius, theme.hover)
                }
                layouts[s.segment].icon.draw(in: ctx, center: CGPoint(x: r.midX, y: r.midY), color: on ? theme.accent : theme.textDim)
            default:
                drawButton(ctx, s, i)
            }
        }
    }

    static func icon(_ item: TransportItem, playing: Bool = false, fitted: Bool = true) -> Icon {
        switch item {
        case .play: playing ? .pause : .play
        case .stop: .stop
        case .rewind: .rewind
        case .follow: .follow
        case .zoomToggle: fitted ? .zoomIn : .zoomOut
        case .fit: .fit
        case .zoomComfort: .zoomComfort
        case .zoomIn: .zoomIn
        case .zoomOut: .zoomOut
        case .metronome: .metronome
        case .abLoop: .abLoop
        default: .sidebar
        }
    }

    private func drawButton(_ ctx: CGContext, _ s: Slot, _ i: Int) {
        let r = s.rect
        let on = isOn(s.item)
        let hot = hover == i
        if s.item == .play {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius, hot ? theme.hover : theme.control)
        } else if on {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius, theme.accent.alpha(hot ? 0.26 : 0.16))
        } else if hot {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius, theme.hover)
        }
        let icon = Self.icon(s.item, playing: player.isPlaying, fitted: shownFitted)
        let color = on ? theme.accent : theme.text.alpha(hot ? 1 : 0.85)
        if s.item == .abLoop, player.loopMark != nil {
            return Icon.drawLoopMarked(in: ctx, center: CGPoint(x: r.midX, y: r.midY), accent: theme.accent, rest: color)
        }
        icon.draw(in: ctx, center: CGPoint(x: r.midX, y: r.midY), color: color)
    }

    // MARK: interaction

    override public func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)
        addTrackingArea(t)
        tracking = t
    }

    private func slot(at p: CGPoint) -> Int? {
        slots.firstIndex { s in
            switch s.item {
            case .time, .position, .tempo, .title, .status, .spacer: return false
            default: return s.rect.contains(p)
            }
        }
    }

    /// The bar sits in the titlebar, where the system drags the window whatever view is under the pointer
    /// (`mouseDownCanMoveWindow` doesn't help): pin the window while the pointer is on a button.
    private func holdWindow() {
        let movable = hover == nil && !pressing
        if let window, window.isMovable != movable { window.isMovable = movable }
    }

    override public func viewWillMove(toWindow newWindow: NSWindow?) {
        super.viewWillMove(toWindow: newWindow)
        pressing = false
        hover = nil
    }

    override public func mouseMoved(with event: NSEvent) {
        let i = slot(at: convert(event.locationInWindow, from: nil))
        if i != hover {
            hover = i
            needsDisplay = true
        }
        ButtonTip.shared.hover(i.flatMap { tip(slots[$0]) }, i.map { slots[$0].rect } ?? .null, of: self, theme: theme)
    }

    override public func mouseExited(with event: NSEvent) {
        hover = nil
        needsDisplay = true
        ButtonTip.shared.hover(nil, .null, of: self, theme: theme)
    }

    override public func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    /// Clicks on empty parts drag the window (it sits in the titlebar).
    override public var mouseDownCanMoveWindow: Bool { false }

    override public func mouseDown(with e: NSEvent) {
        if let menu, e.modifierFlags.contains(.control) { return NSMenu.popUpContextMenu(menu, with: e, for: self) }
        guard let i = slot(at: convert(e.locationInWindow, from: nil)) else {
            window?.performDrag(with: e)
            return
        }
        pressing = true
        ButtonTip.shared.press()
        needsDisplay = true
        activate(slots[i])
    }

    override public func mouseUp(with event: NSEvent) {
        hover = slot(at: convert(event.locationInWindow, from: nil))
        pressing = false
        needsDisplay = true
    }

    // MARK: accessibility

    private var controls = AccessibleControls()

    override public func isAccessibilityElement() -> Bool { true }
    override public func accessibilityRole() -> NSAccessibility.Role? { .toolbar }
    override public func accessibilityLabel() -> String? { "Playback" }

    override public func accessibilityChildren() -> [Any]? {
        layoutSubtreeIfNeeded()
        let t = player.currentTime
        return controls.update(slots.compactMap { s in
            spec(s, t).map { ("\(s.item) \(s.segment)", $0) }
        }, in: self)
    }

    private func spec(_ s: Slot, _ t: Double) -> AccessibleControl.Spec? {
        let press = { [weak self] in self?.activate(s) ?? () }
        func button(_ label: String) -> AccessibleControl.Spec { .button(label, s.rect, help: tip(s.item), press) }
        func toggle(_ label: String) -> AccessibleControl.Spec { .toggle(label, s.rect, on: isOn(s.item), help: tip(s.item), press) }
        switch s.item {
        case .play: return button(player.isPlaying ? "Pause" : "Play")
        case .stop: return button("Stop")
        case .rewind: return button("Back to start")
        case .follow: return toggle("Follow playhead")
        case .zoomToggle: return button(shownFitted ? "Zoom in around the playhead" : "Show the whole song")
        case .fit: return button("Zoom to fit")
        case .zoomComfort: return button("Readable zoom")
        case .zoomIn: return button("Zoom in")
        case .zoomOut: return button("Zoom out")
        case .metronome: return toggle("Metronome")
        case .abLoop: return toggle("A–B loop")
        case .sidebar: return toggle("Track sidebar")
        case .layout: return .toggle(layouts[s.segment].label, s.rect, on: s.segment == selectedLayout, role: .radioButton, press)
        case .time: return .text("Time", "\(formatTime(t)) of \(formatTime(player.duration))", s.rect)
        case .position: return positionText(t).map { .text("Bar and beat", $0, s.rect) }
        case .tempo: return tempoText(t).map { .text("Tempo", $0, s.rect) }
        case .title: return .text("Song", title ?? player.title, s.rect)
        case .status: return .text("Status", statusText, s.rect)
        case .spacer: return nil
        }
    }

    private func activate(_ s: Slot) {
        let vp = viewport
        switch s.item {
        case .play: player.toggle()
        case .stop: player.stop()
        case .rewind: player.seek(0)
        case .follow:
            vp?.toggleFollow()
        case .zoomToggle: vp?.toggleZoom(player.currentTime, animate: true)
        case .fit: if let onZoom { onZoom(0) } else { vp?.fit(animate: true) }
        case .zoomComfort: if let onZoom { onZoom(-1) } else { vp?.zoomComfort(player.currentTime, animate: true) }
        case .zoomIn: if let onZoom { onZoom(1.5) } else { vp?.zoom(1.5, animate: true) }
        case .zoomOut: if let onZoom { onZoom(1 / 1.5) } else { vp?.zoom(1 / 1.5, animate: true) }
        case .metronome: player.metronomeEnabled.toggle()
        case .abLoop: player.markLoop()
        case .sidebar: onSidebar?()
        case .layout:
            selectedLayout = s.segment
            onLayout?(s.segment)
        default: break
        }
        needsDisplay = true
    }
}
