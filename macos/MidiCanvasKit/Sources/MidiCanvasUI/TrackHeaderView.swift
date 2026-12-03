import AppKit
import MidiCanvasCore

/// Volume fader range: the far left is silence (-∞ dB); position = ((dB - min) / (max - min)) ^ curve.
public struct FaderRange: Sendable {
    public var min: Double = -60
    public var max: Double = 6
    public var curve: Double = 2.2

    public init() {}

    func pos(_ db: Double) -> Double { db <= min ? 0 : Swift.min(1, pow((db - min) / (max - min), curve)) }

    func db(_ p: Double) -> Double {
        if p <= 0.001 { return -.infinity }
        let db = ((min + pow(p, 1 / curve) * (max - min)) * 2).rounded() / 2
        return db <= min ? -.infinity : db
    }
}

/// A track header: color strip, name, instrument, M / S, volume fader and pan (`buildTrackHeader` + its CSS).
/// Drawn by hand and hit-tested, so it matches the web geometry exactly.
final class TrackHeaderView: NSView {
    let track: MidiTrackData
    unowned let player: Player
    var theme: Theme { didSet { needsDisplay = true } }
    var selected = false { didSet { if selected != oldValue { needsDisplay = true } } }
    var showMixer = true
    var showMuteSolo = true
    var faderRange = FaderRange()
    var onSelect: (() -> Void)?
    var onPickColor: ((NSView, NSPoint) -> Void)?
    /// Called on mouse enter / exit of the whole header (piano roll sidebar emphasis).
    var onHover: ((Bool) -> Void)?

    private enum Part: Equatable { case strip, mute, solo, fader, pan }
    private var rects: [Part: CGRect] = [:]
    private var nameRect = CGRect.zero
    private var subRect = CGRect.zero
    private var hover: Part?
    private var tracking: NSTrackingArea?

    override var isFlipped: Bool { true }

    init(track: MidiTrackData, player: Player, theme: Theme) {
        self.track = track
        self.player = player
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
    }

    required init?(coder: NSCoder) { fatalError() }

    private var compact: Bool { bounds.height < 47 }
    private var narrow: Bool { bounds.width < 210 }

    override func layout() {
        super.layout()
        computeRects()
        updateToolTips()
    }

    /// Geometry of `.mc-header` (padding 6 10 6 8, gap 8) with `.mc-h-main` rows (gap 6, space-around).
    private func computeRects() {
        rects = [:]
        let w = bounds.width - 1 // border-right
        let h = bounds.height
        let top: CGFloat = 6, bottom = h - 6
        rects[.strip] = CGRect(x: 8, y: top + 2, width: 4, height: max(0, bottom - top - 4))
        let left: CGFloat = 20, right = w - 10
        let tog = CGSize(width: 24, height: 22)
        let nameH: CGFloat = 18
        if compact {
            // only the first row, centred
            let cy = h / 2
            var x = right
            if showMuteSolo {
                rects[.solo] = CGRect(x: x - tog.width, y: cy - tog.height / 2, width: tog.width, height: tog.height)
                x -= tog.width + 6
                rects[.mute] = CGRect(x: x - tog.width, y: cy - tog.height / 2, width: tog.width, height: tog.height)
                x -= tog.width + 6
            }
            nameRect = CGRect(x: left, y: cy - nameH / 2, width: max(0, x - left), height: nameH)
            subRect = .zero
            return
        }
        if narrow {
            // name on the first line; instrument + M / S on the second
            let row2 = tog.height
            let free = (bottom - top) - nameH - row2 - 2
            let y1 = top + max(0, free / 4)
            nameRect = CGRect(x: left, y: y1, width: max(0, right - left), height: nameH)
            let y2 = y1 + nameH + 2 + max(0, free / 2)
            var x = right
            if showMuteSolo {
                rects[.solo] = CGRect(x: x - tog.width, y: y2, width: tog.width, height: tog.height)
                x -= tog.width + 4
                rects[.mute] = CGRect(x: x - tog.width, y: y2, width: tog.width, height: tog.height)
                x -= tog.width + 4
            }
            subRect = CGRect(x: left, y: y2, width: max(0, x - left), height: row2)
            return
        }
        let row1: CGFloat = showMuteSolo ? tog.height : nameH
        let row2: CGFloat = 24
        let free = max(0, (bottom - top) - row1 - row2 - 4)
        let y1 = top + free / 4
        let y2 = y1 + row1 + free / 2 + 4
        var x = right
        if showMuteSolo {
            rects[.solo] = CGRect(x: x - tog.width, y: y1, width: tog.width, height: tog.height)
            x -= tog.width + 6
            rects[.mute] = CGRect(x: x - tog.width, y: y1, width: tog.width, height: tog.height)
            x -= tog.width + 6
        }
        nameRect = CGRect(x: left, y: y1 + (row1 - nameH) / 2, width: max(0, x - left), height: nameH)
        x = right
        if showMixer {
            rects[.pan] = CGRect(x: x - 42, y: y2, width: 42, height: row2)
            x -= 42 + 6
            rects[.fader] = CGRect(x: x - 82, y: y2, width: 82, height: row2)
            x -= 82 + 6
        }
        subRect = CGRect(x: left, y: y2, width: max(0, x - left), height: row2)
    }

    private func updateToolTips() {
        removeAllToolTips()
        let tips: [Part: String] = [
            .strip: "Change color", .mute: "Mute", .solo: "Solo (⌥-click: exclusive)",
            .fader: "Volume (drag, double-click to reset)", .pan: "Pan (drag, double-click to center)",
        ]
        for (part, r) in rects { if let t = tips[part] { addToolTip(r, owner: t as NSString, userData: nil) } }
        if Text.width(track.name, theme.font(1.08, weight: .semibold)) > nameRect.width {
            addToolTip(nameRect, owner: track.name as NSString, userData: nil)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let w = bounds.width, h = bounds.height
        ctx.fill(bounds, selected ? theme.selected : theme.panel)
        ctx.fill(CGRect(x: w - 1, y: 0, width: 1, height: h), theme.border)
        let audible = player.isAudible(track.id)
        ctx.saveGState()
        if !audible { ctx.setAlpha(0.7) }
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)
        let color = theme.colorOf(track)
        if let s = rects[.strip] {
            ctx.fillRoundRect(s.minX, s.minY, s.width, s.height, 2, color.base)
            if hover == .strip {
                ctx.beginPath()
                ctx.addRoundRect(s.minX - 1, s.minY - 1, s.width + 2, s.height + 2, 3)
                ctx.setStroke(RGBA(1, 1, 1, 0.25))
                ctx.setLineWidth(2)
                ctx.strokePath()
            }
        }
        let nameFont = theme.font(1.08, weight: .semibold)
        Text.draw(Text.fit(track.name, nameFont, nameRect.width), x: nameRect.minX, cy: nameRect.midY, font: nameFont, color: theme.text)
        if subRect.width > 0 {
            let f = theme.font()
            Text.draw(Text.fit(track.instrumentName, f, subRect.width), x: subRect.minX, cy: subRect.midY, font: f, color: theme.textDim)
        }
        let m = player.mixerState(track.id)
        drawToggle(ctx, .mute, "M", on: m.muted, onColor: theme.mute)
        drawToggle(ctx, .solo, "S", on: m.solo, onColor: theme.solo)
        if let r = rects[.fader] {
            ctx.saveGState()
            ctx.beginPath()
            ctx.addRoundRect(r.minX, r.minY, r.width, r.height, 5)
            ctx.clip()
            ctx.fill(r, neutral(0.12))
            ctx.fill(CGRect(x: r.minX, y: r.minY, width: r.width * CGFloat(faderRange.pos(m.gainDb)), height: r.height), color.base.alpha(0.55))
            ctx.restoreGState()
            let value = m.gainDb <= faderRange.min ? "-∞" : (m.gainDb > 0 ? "+" : "") + String(format: "%.1f", m.gainDb)
            let f = theme.digitsFont(0.92)
            let unit = "dB"
            let total = Text.width(value, f) + 3 + Text.width(unit, f)
            let x0 = r.midX - total / 2
            Text.draw(value, x: x0, cy: r.midY, font: f, color: theme.text)
            Text.draw(unit, x: x0 + Text.width(value, f) + 3, cy: r.midY, font: f, color: theme.textDim)
        }
        if let r = rects[.pan] {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, 5, neutral(0.12))
            let pv = Int((m.pan * 64).rounded())
            if pv != 0 {
                let x = r.minX + r.width * CGFloat((m.pan + 1) / 2) - 1
                ctx.fillRoundRect(x, r.minY + 4, 2, r.height - 8, 1, theme.textDim.alpha(0.6))
            }
            let label = pv == 0 ? "C" : "\(abs(pv))\(pv < 0 ? "L" : "R")"
            Text.draw(label, x: r.midX, cy: r.midY, font: theme.digitsFont(0.92), color: theme.text, align: .center)
        }
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }

    private func drawToggle(_ ctx: CGContext, _ part: Part, _ label: String, on: Bool, onColor: RGBA) {
        guard let r = rects[part] else { return }
        if on {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, 4, onColor)
        } else if hover == part {
            ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, 4, neutral(0.18))
        }
        let color = on ? RGBA(hex: "#1a1a1a") : hover == part ? theme.text : theme.textDim
        Text.draw(label, x: r.midX, cy: r.midY, font: theme.font(0.95, weight: .semibold), color: color, align: .center)
    }

    // MARK: interaction

    private func part(at p: CGPoint) -> Part? {
        for (part, r) in rects {
            let hit = part == .strip ? r.insetBy(dx: -5, dy: 0) : r
            if hit.contains(p) { return part }
        }
        return nil
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect, .cursorUpdate], owner: self)
        addTrackingArea(t)
        tracking = t
    }

    override func mouseMoved(with event: NSEvent) {
        let p = part(at: convert(event.locationInWindow, from: nil))
        if p != hover {
            hover = p
            needsDisplay = true
        }
        cursor(for: p).set()
    }

    override func cursorUpdate(with event: NSEvent) {
        cursor(for: part(at: convert(event.locationInWindow, from: nil))).set()
    }

    private func cursor(for p: Part?) -> NSCursor {
        switch p {
        case .fader, .pan: return .resizeLeftRight
        case .strip, .mute, .solo: return .pointingHand
        default: return .arrow
        }
    }

    override func mouseEntered(with event: NSEvent) { onHover?(true) }

    override func mouseExited(with event: NSEvent) {
        if hover != nil {
            hover = nil
            needsDisplay = true
        }
        NSCursor.arrow.set()
        onHover?(false)
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with e: NSEvent) {
        let p = convert(e.locationInWindow, from: nil)
        let id = track.id
        switch part(at: p) {
        case .strip:
            onPickColor?(self, p)
        case .mute:
            player.setMuted(id, !player.mixerState(id).muted)
        case .solo:
            let on = !player.mixerState(id).solo
            if e.modifierFlags.contains(.option) { player.soloOnly(on ? id : nil) } else { player.setSolo(id, on) }
        case .fader:
            if e.clickCount == 2 { player.setGainDb(id, 0); return }
            drag(e, start: faderRange.pos(player.mixerState(id).gainDb)) { v in self.player.setGainDb(id, self.faderRange.db(v)) }
        case .pan:
            if e.clickCount == 2 { player.setPan(id, 0); return }
            drag(e, start: (player.mixerState(id).pan + 1) / 2) { v in self.player.setPan(id, v * 2 - 1) }
        case nil:
            onSelect?()
        }
    }

    /// Horizontal drag mapped to 0…1 (120 px for the full range; ⇧ = 5× finer).
    private func drag(_ e: NSEvent, start: Double, _ set: @escaping (Double) -> Void) {
        let x0 = e.locationInWindow.x
        window?.trackEvents(matching: [.leftMouseDragged, .leftMouseUp], timeout: .infinity, mode: .eventTracking) { ev, stop in
            guard let ev else { return }
            if ev.type == .leftMouseUp { stop.pointee = true; return }
            let range: CGFloat = ev.modifierFlags.contains(.shift) ? 600 : 120
            set(max(0, min(1, start + Double((ev.locationInWindow.x - x0) / range))))
        }
    }
}
