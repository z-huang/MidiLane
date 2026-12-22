import AppKit
import MidiLaneCore

/// Track chips under the piano roll / falling notes (`.ml-legend`): click mutes, ⌥-click solos, the dot picks a
/// color, hover emphasizes the track.
final class LegendView: NSView {
    unowned let player: Player
    var theme: Theme { didSet { needsDisplay = true } }
    var tracks: [MidiTrackData] = [] { didSet { needsLayout = true; needsDisplay = true } }
    var hotId: String? { didSet { if hotId != oldValue { needsDisplay = true } } }
    var onHover: ((String?) -> Void)?
    var onPickColor: ((MidiTrackData, NSView, NSPoint) -> Void)?

    private struct Chip {
        var track: MidiTrackData
        var rect: CGRect
        var dot: CGRect
    }
    private var chips: [Chip] = []
    private var controls = AccessibleControls()
    private var tracking: NSTrackingArea?
    private static let pad = (h: CGFloat(10), v: CGFloat(8))
    private static let chipH: CGFloat = 24
    private static let gap: CGFloat = 6

    override var isFlipped: Bool { true }

    init(player: Player, theme: Theme) {
        self.player = player
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
    }

    required init?(coder: NSCoder) { fatalError() }

    private var chipFont: NSFont { theme.font(0.9) }

    /// Height needed for `width` (chips wrap).
    func height(for width: CGFloat) -> CGFloat {
        let lines = layoutChips(width).lines
        return lines == 0 ? 0 : Self.pad.v * 2 + CGFloat(lines) * Self.chipH + CGFloat(lines - 1) * Self.gap + 1
    }

    private func layoutChips(_ width: CGFloat) -> (chips: [Chip], lines: Int) {
        var out: [Chip] = []
        var x = Self.pad.h, y = Self.pad.v + 1
        var lines = tracks.isEmpty ? 0 : 1
        for t in tracks {
            let w = 1 + 7 + 10 + 7 + ceil(Text.width(t.name, chipFont)) + 9 + 1
            if x + w > width - Self.pad.h, x > Self.pad.h {
                x = Self.pad.h
                y += Self.chipH + Self.gap
                lines += 1
            }
            let r = CGRect(x: x, y: y, width: w, height: Self.chipH)
            out.append(Chip(track: t, rect: r, dot: CGRect(x: r.minX + 8, y: r.midY - 5, width: 10, height: 10)))
            x += w + Self.gap
        }
        return (out, lines)
    }

    override func layout() {
        super.layout()
        chips = layoutChips(bounds.width).chips
        removeAllToolTips()
        for c in chips {
            addToolTip(c.dot.insetBy(dx: -2, dy: -2), owner: "Change color" as NSString, userData: nil)
            addToolTip(c.rect, owner: "Click: mute · ⌥-click: solo" as NSString, userData: nil)
        }
    }

    /// The layer keeps its old picture on a resize (`.onSetNeedsDisplay`): draw it again.
    override func setFrameSize(_ newSize: NSSize) {
        let changed = newSize != frame.size
        super.setFrameSize(newSize)
        if changed { needsDisplay = true }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.fill(bounds, theme.panel)
        ctx.fill(CGRect(x: 0, y: 0, width: bounds.width, height: 1), theme.border)
        for c in chips {
            let t = c.track
            let m = player.mixerState(t.id)
            ctx.saveGState()
            if !player.isAudible(t.id) { ctx.setAlpha(0.4) }
            let r = c.rect
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, r.height / 2, t.id == hotId ? theme.accent.alpha(0.22) : theme.control)
            if m.solo {
                ctx.beginPath()
                ctx.addRoundRect(r.minX + 0.5, r.minY + 0.5, r.width - 1, r.height - 1, r.height / 2)
                ctx.setStroke(theme.solo)
                ctx.setLineWidth(1)
                ctx.strokePath()
            }
            ctx.fillRoundRect(c.dot.minX, c.dot.minY, 10, 10, 5, theme.colorOf(t).light)
            Text.draw(t.name, x: c.dot.maxX + 7, cy: r.midY, font: chipFont, color: theme.text)
            ctx.restoreGState()
        }
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
        addTrackingArea(t)
        tracking = t
    }

    private func chip(at p: CGPoint) -> Chip? { chips.first { $0.rect.contains(p) } }

    override func mouseMoved(with event: NSEvent) {
        let c = chip(at: convert(event.locationInWindow, from: nil))
        onHover?(c?.track.id)
        (c != nil ? NSCursor.pointingHand : NSCursor.arrow).set()
    }

    override func mouseExited(with event: NSEvent) {
        onHover?(nil)
        NSCursor.arrow.set()
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with e: NSEvent) {
        let p = convert(e.locationInWindow, from: nil)
        guard let c = chip(at: p) else { return }
        if c.dot.insetBy(dx: -2, dy: -2).contains(p) {
            onPickColor?(c.track, self, p)
            return
        }
        let m = player.mixerState(c.track.id)
        if e.modifierFlags.contains(.option) { player.setSolo(c.track.id, !m.solo) } else { player.setMuted(c.track.id, !m.muted) }
    }
}

extension LegendView {
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .group }
    override func accessibilityLabel() -> String? { "Tracks" }

    override func accessibilityChildren() -> [Any]? {
        controls.update(chips.flatMap { c -> [(String, AccessibleControl.Spec)] in
            let t = c.track, m = player.mixerState(t.id)
            var out: [(String, AccessibleControl.Spec)] = [
                (t.id + " mute", .toggle("Mute \(t.name)", c.rect, on: m.muted) { [player] in player.setMuted(t.id, !m.muted) }),
                (t.id + " solo", .toggle("Solo \(t.name)", c.rect, on: m.solo) { [player] in player.setSolo(t.id, !m.solo) }),
            ]
            if let onPickColor {
                out.append((t.id + " color", .button("Color of \(t.name)", c.dot) { [weak self] in
                    if let self { onPickColor(t, self, CGPoint(x: c.dot.midX, y: c.dot.midY)) }
                }))
            }
            return out
        }, in: self)
    }
}

/// Note / pedal tooltip (`.ml-tooltip`): rounded box near the cursor.
final class TooltipView: NSView {
    private var lines: [NSAttributedString] = []
    var theme = Theme.dark {
        didSet {
            layer?.backgroundColor = theme.tooltip.cg
            layer?.borderColor = theme.border.cg
        }
    }

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.cornerRadius = 6
        layer?.backgroundColor = theme.tooltip.cg
        layer?.borderColor = theme.border.cg
        layer?.borderWidth = 1
        shadow = {
            let s = NSShadow()
            s.shadowColor = NSColor.black.withAlphaComponent(0.3)
            s.shadowBlurRadius = 14
            s.shadowOffset = NSSize(width: 0, height: -4)
            return s
        }()
        isHidden = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// Segments are (text, bold, dim).
    func show(_ content: [[(String, Bool, Bool)]], near p: CGPoint, in bounds: CGRect) {
        let regular = NSFont.systemFont(ofSize: 12), bold = NSFont.systemFont(ofSize: 12, weight: .semibold)
        let fg = theme.tooltipText
        lines = content.map { segs in
            let s = NSMutableAttributedString()
            for (text, b, dim) in segs {
                s.append(NSAttributedString(string: text, attributes: [.font: b ? bold : regular, .foregroundColor: (dim ? fg.alpha(0.6) : fg).ns]))
            }
            return s
        }
        let lineH: CGFloat = 17.4
        let w = ceil(lines.map { $0.size().width }.max() ?? 0) + 16
        let h = CGFloat(lines.count) * lineH + 12
        let gap: CGFloat = 12, margin: CGFloat = 4
        var x = p.x + gap, y = p.y + gap
        if x + w > bounds.maxX - margin { x = p.x - gap - w }
        if y + h > bounds.maxY - margin { y = p.y - gap - h }
        x = max(bounds.minX + margin, min(x, bounds.maxX - w - margin))
        y = max(bounds.minY + margin, min(y, bounds.maxY - h - margin))
        frame = CGRect(x: x.rounded(), y: y.rounded(), width: w, height: h)
        isHidden = false
        needsDisplay = true
    }

    func hide() { isHidden = true }

    override func draw(_ dirtyRect: NSRect) {
        for (i, l) in lines.enumerated() { l.draw(at: CGPoint(x: 8, y: 6 + CGFloat(i) * 17.4)) }
    }
}
