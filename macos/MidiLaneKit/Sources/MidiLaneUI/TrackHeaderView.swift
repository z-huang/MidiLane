import AppKit
import MidiLaneCore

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

/// How a drag moves a 0…1 value (port of `dragValue` in trackheader.ts): `d` px of travel over `range` px.
struct DragMap {
    /// Fader drags rest at the detent for this many px of travel each way, then carry on without a jump.
    static let detentPx = 8.0
    /// Pan drags within this many px of the center land on it.
    static let snapPx = 6.0

    var start: Double
    var detent: Double?
    var snapTo: Double?

    /// The value and whether it is held at the detent / snap point. `free` (⌥): no detent, no snapping.
    func value(_ d: Double, range: Double, free: Bool) -> (v: Double, held: Bool) {
        func clamp(_ v: Double) -> Double { max(0, min(1, v)) }
        if let detent, !free {
            // in px along a track where the detent spans 2 × detentPx; starting on it starts mid-detent
            let w = Self.detentPx, at = detent * range
            let side = start == detent ? 0.0 : start > detent ? 1 : -1
            let x = start * range + side * w + d
            if abs(x - at) <= w { return (detent, true) }
            return (clamp((x - (x > at ? w : -w)) / range), false)
        }
        let v = clamp(start + d / range)
        if let snapTo, !free, abs(v - snapTo) * range < Self.snapPx { return (snapTo, true) }
        return (v, false)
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
    /// The fader / pan being dragged, and whether it is held at 0 dB / the center.
    private var dragging: (part: Part, held: Bool)? { didSet { needsDisplay = true } }
    /// Width of the last drawn picture (tests).
    private(set) var drawnWidth: CGFloat = 0
    private var tracking: NSTrackingArea?
    private let fader = FaderView()
    private var subs: [Subscription] = []
    private var meterFrames: Subscription?
    private var lastFrame = 0.0

    override var isFlipped: Bool { true }
    override var needsDisplay: Bool { didSet { if needsDisplay { updateFader() } } }

    init(track: MidiTrackData, player: Player, theme: Theme) {
        self.track = track
        self.player = player
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        addSubview(fader)
        subs.append(player.onPlayState.on { [weak self] _ in self?.runMeter() })
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        runMeter()
    }

    private func updateFader() {
        fader.isHidden = rects[.fader] == nil
        fader.alphaValue = player.isAudible(track.id) ? 1 : 0.7
        fader.look = .init(theme: theme, range: faderRange, gainDb: player.mixerState(track.id).gainDb,
                           held: dragging.map { $0.part == .fader && $0.held } ?? false)
    }

    /// The meter runs while playing and until its bars have fallen.
    private func runMeter() {
        guard window != nil else { meterFrames = nil; return }
        guard player.isPlaying, meterFrames == nil else { return }
        lastFrame = now()
        meterFrames = FrameClock.shared.add { [weak self] in
            guard let self else { return }
            let t = now(), dt = t - self.lastFrame
            self.lastFrame = t
            let moving = self.fader.update(self.player.level(self.track.id), now: t, dt: dt)
            if !moving, !self.player.isPlaying { self.meterFrames = nil }
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    private var compact: Bool { bounds.height < 47 }
    private var narrow: Bool { bounds.width < 210 }

    override func layout() {
        super.layout()
        computeRects()
        updateToolTips()
        if let r = rects[.fader] { fader.frame = r }
        updateFader()
    }

    /// Geometry of `.ml-header` (padding 6 10 6 8, gap 8) with `.ml-h-main` rows (gap 6, space-around).
    private func computeRects() {
        rects = [:]
        let w = bounds.width - 1 // border-right
        let h = bounds.height
        let top: CGFloat = 6, bottom = h - 6
        rects[.strip] = CGRect(x: 8, y: top + 2, width: 4, height: max(0, bottom - top - 4))
        let left: CGFloat = 20, right = w - 10
        let tog = CGSize(width: 24, height: 24)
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
            rects[.pan] = CGRect(x: x - 24, y: y2, width: 24, height: row2)
            x -= 24 + 6
            rects[.fader] = CGRect(x: x - 82, y: y2, width: 82, height: row2)
            x -= 82 + 6
        }
        subRect = CGRect(x: left, y: y2, width: max(0, x - left), height: row2)
    }

    private func updateToolTips() {
        removeAllToolTips()
        let tips: [Part: String] = [
            .strip: "Change color", .fader: "Volume (drag, double-click to reset)", .pan: "Pan (drag, double-click to center)",
        ]
        for (part, r) in rects { if let t = tips[part] { addToolTip(r, owner: t as NSString, userData: nil) } }
        if Text.width(track.name, theme.font(1.08, weight: .semibold)) > nameRect.width {
            addToolTip(nameRect, owner: track.name as NSString, userData: nil)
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
        drawnWidth = bounds.width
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
                ctx.setStroke(theme.text.alpha(0.3))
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
        if let r = rects[.pan] { drawPan(ctx, r, m.pan, color.base) }
        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }

    /// A pan knob: the arc grows from 12 o'clock toward L or R (±135°), the pointer shows the position.
    private func drawPan(_ ctx: CGContext, _ r: CGRect, _ pan: Double, _ tint: RGBA) {
        let c = CGPoint(x: r.midX, y: r.midY)
        func pt(_ deg: Double, _ rad: CGFloat) -> CGPoint {
            CGPoint(x: c.x + rad * CGFloat(sin(deg * .pi / 180)), y: c.y - rad * CGFloat(cos(deg * .pi / 180)))
        }
        func arc(_ a: Double, _ b: Double, _ color: RGBA) {
            let n = max(1, Int((b - a) / 5))
            ctx.beginPath()
            ctx.addLines(between: (0...n).map { pt(a + (b - a) * Double($0) / Double(n), 8.5) })
            ctx.setStroke(color)
            ctx.setLineWidth(2.5)
            ctx.strokePath()
        }
        let drag = dragging?.part == .pan ? dragging : nil
        let value = Int((pan * 64).rounded())
        let deg = pan * 135
        ctx.saveGState()
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.setFill(hover == .pan ? theme.hover : theme.control)
        ctx.fillEllipse(in: CGRect(x: c.x - 11, y: c.y - 11, width: 22, height: 22))
        arc(-135, 135, theme.text.alpha(0.16))
        if value != 0 { arc(min(0, deg), max(0, deg), tint) }
        ctx.beginPath()
        ctx.move(to: c)
        ctx.addLine(to: pt(deg, 7))
        ctx.setStroke(drag?.held == true ? theme.accent : value == 0 ? theme.textDim : theme.text)
        ctx.setLineWidth(2)
        ctx.strokePath()
        if drag?.held == true {
            ctx.setStroke(theme.accent)
            ctx.setLineWidth(1)
            ctx.strokeEllipse(in: r.insetBy(dx: -0.5, dy: -0.5))
        }
        ctx.restoreGState()
        guard drag != nil else { return }
        // value bubble while dragging
        let label = Self.panText(pan)
        let f = theme.digitsFont(0.9)
        let w = ceil(Text.width(label, f)) + 12
        let b = CGRect(x: r.minX - 6 - w, y: c.y - 10, width: w, height: 20)
        ctx.fillRoundRect(b.minX, b.minY, b.width, b.height, 4, theme.tooltip.alpha(1))
        Text.draw(label, x: b.midX, cy: b.midY, font: f, color: theme.tooltipText, align: .center)
    }

    private func drawToggle(_ ctx: CGContext, _ part: Part, _ label: String, on: Bool, onColor: RGBA) {
        guard let r = rects[part] else { return }
        ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, 4, on ? onColor : hover == part ? theme.hover : theme.control)
        let color = on ? RGBA(hex: "#1a1a1a") : hover == part ? theme.text : theme.textDim
        Text.draw(label, x: r.midX, cy: r.midY, font: theme.font(0.9, weight: .semibold), color: color, align: .center)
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
        let tip = p == .mute ? "Mute" : p == .solo ? "Solo (⌥-click: exclusive)" : nil
        ButtonTip.shared.hover(tip, p.flatMap { rects[$0] } ?? .null, of: self, theme: theme)
        cursor(for: p).set()
    }

    override func cursorUpdate(with event: NSEvent) {
        cursor(for: part(at: convert(event.locationInWindow, from: nil))).set()
    }

    private func cursor(for p: Part?) -> NSCursor {
        switch p {
        case .fader: return .resizeLeftRight
        case .pan: return .resizeUpDown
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
        ButtonTip.shared.hover(nil, .null, of: self, theme: theme)
        NSCursor.arrow.set()
        onHover?(false)
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with e: NSEvent) {
        let p = convert(e.locationInWindow, from: nil)
        let id = track.id
        ButtonTip.shared.press()
        switch part(at: p) {
        case .strip:
            onPickColor?(self, p)
        case .mute:
            player.setMuted(id, !player.mixerState(id).muted)
        case .solo:
            let on = !player.mixerState(id).solo
            if e.modifierFlags.contains(.option) { player.soloOnly(on ? id : nil) } else { player.setSolo(id, on) }
        case .fader:
            if fader.clearClip(at: convert(p, to: fader)) { return }
            if e.clickCount == 2 { player.setGainDb(id, 0); return }
            let zero = faderRange.pos(0)
            drag(e, .fader, DragMap(start: faderRange.pos(player.mixerState(id).gainDb), detent: zero)) { v in
                self.player.setGainDb(id, v == zero ? 0 : self.faderRange.db(v))
            }
        case .pan:
            if e.clickCount == 2 { player.setPan(id, 0); return }
            drag(e, .pan, DragMap(start: (player.mixerState(id).pan + 1) / 2, snapTo: 0.5)) { v in self.player.setPan(id, v * 2 - 1) }
        case nil:
            onSelect?()
        }
    }

    // MARK: accessibility

    private var controls = AccessibleControls()

    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .group }
    override func accessibilityLabel() -> String? { track.name }

    override func accessibilityChildren() -> [Any]? {
        let id = track.id, m = player.mixerState(id), name = track.name
        var out: [(String, AccessibleControl.Spec)] = []
        if let onSelect {
            let label = name == track.instrumentName ? name : "\(name), \(track.instrumentName)"
            out.append(("select", .toggle(label, subRect.isEmpty ? nameRect : nameRect.union(subRect), on: selected, help: "Select the track", onSelect)))
        }
        if let r = rects[.strip], let onPickColor {
            out.append(("color", .button("Color of \(name)", r) { [weak self] in
                if let self { onPickColor(self, CGPoint(x: r.midX, y: r.midY)) }
            }))
        }
        if let r = rects[.mute] { out.append(("mute", .toggle("Mute \(name)", r, on: m.muted) { [player] in player.setMuted(id, !m.muted) })) }
        if let r = rects[.solo] { out.append(("solo", .toggle("Solo \(name)", r, on: m.solo) { [player] in player.setSolo(id, !m.solo) })) }
        if let r = rects[.fader] {
            let range = faderRange, db = max(range.min, m.gainDb)
            out.append(("volume", .init(role: .slider, label: "Volume of \(name)", rect: r, value: db,
                                        valueText: db <= range.min ? "silent" : String(format: "%.1f dB", db), range: range.min...range.max,
                                        step: { [player] d in
                let to = min(range.max, db + d)
                player.setGainDb(id, to <= range.min ? -.infinity : to)
            })))
        }
        if let r = rects[.pan] {
            out.append(("pan", .init(role: .slider, label: "Pan of \(name)", rect: r, value: m.pan, valueText: Self.panText(m.pan), range: -1...1,
                                     step: { [player] d in player.setPan(id, ((m.pan * 8).rounded() + d) / 8) })))
        }
        return controls.update(out, in: self)
    }

    private static func panText(_ pan: Double) -> String {
        let value = Int((pan * 64).rounded())
        return value == 0 ? "Center" : "\(abs(value))\(value < 0 ? "L" : "R")"
    }

    /// Drag mapped to 0…1 (120 px for the full range; ⇧ = 5× finer; ⌥ = no detent / snapping). The pan knob also
    /// follows vertical drags: up and right increase.
    private func drag(_ e: NSEvent, _ part: Part, _ map: DragMap, _ set: @escaping (Double) -> Void) {
        let p0 = e.locationInWindow
        dragging = (part, false)
        window?.trackEvents(matching: [.leftMouseDragged, .leftMouseUp], timeout: .infinity, mode: .eventTracking) { ev, stop in
            guard let ev else { return }
            if ev.type == .leftMouseUp { stop.pointee = true; return }
            let p = ev.locationInWindow
            let d = p.x - p0.x + (part == .pan ? p.y - p0.y : 0)
            let (v, held) = map.value(Double(d), range: ev.modifierFlags.contains(.shift) ? 600 : 120, free: ev.modifierFlags.contains(.option))
            self.dragging = (part, held)
            set(v)
        }
        dragging = nil
    }
}

/// The volume fader (`.ml-fader-metered`, GarageBand style): a stereo level meter fills it, on the fader's own scale, and
/// a neutral knob marks the gain, with an accent ring while held at 0 dB. The header handles the mouse.
///
/// On screen it is made of layers, so the meter only moves layers each frame; `draw(_:)` serves `cacheDisplay`.
final class FaderView: NSView {
    struct Look: Equatable {
        var theme = Theme.editorDark
        var range = FaderRange()
        var gainDb = 0.0
        var held = false

        static func == (a: Look, b: Look) -> Bool {
            a.theme == b.theme && a.gainDb == b.gainDb && a.held == b.held && a.range.min == b.range.min && a.range.max == b.range.max && a.range.curve == b.range.curve
        }
    }

    var look = Look() { didSet { if look != oldValue { needsDisplay = true } } }
    private(set) var meter = LevelMeter()
    private static let clipWidth: CGFloat = 3

    /// One side of the meter: `window` shows the colors up to the level.
    private struct BarLayers {
        let window = CALayer(), low = CALayer(), mid = CALayer(), high = CALayer(), hold = CALayer()
    }

    private let meterLayer = CALayer(), clipLayer = CALayer(), knobEdge = CALayer(), knobLayer = CALayer()
    private let bars = [BarLayers(), BarLayers()]

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        meterLayer.cornerRadius = 4
        meterLayer.masksToBounds = true
        meterLayer.opacity = 0.85
        for b in bars {
            b.window.masksToBounds = true
            [b.low, b.mid, b.high].forEach(b.window.addSublayer)
            [b.window, b.hold].forEach(meterLayer.addSublayer)
        }
        meterLayer.addSublayer(clipLayer)
        knobEdge.cornerRadius = 5
        knobEdge.shadowOffset = CGSize(width: 0, height: 1)
        knobEdge.shadowRadius = 1
        knobEdge.shadowOpacity = 1
        knobLayer.cornerRadius = 4
    }

    required init?(coder: NSCoder) { fatalError() }

    override var wantsUpdateLayer: Bool { true }

    /// Everything but the meter's movement.
    override func updateLayer() {
        guard let layer else { return }
        let theme = look.theme, w = bounds.width, h = bounds.height
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if meterLayer.superlayer == nil { [meterLayer, knobEdge, knobLayer].forEach(layer.addSublayer) }
        layer.backgroundColor = theme.control.cg
        layer.cornerRadius = 4
        meterLayer.frame = bounds
        let barHeight = (h - 1) / 2, yellow = x(-12), red = x(0)
        for b in bars {
            b.low.backgroundColor = theme.meterLow.cg
            b.mid.backgroundColor = theme.meterMid.cg
            b.high.backgroundColor = theme.meterHigh.cg
            b.hold.backgroundColor = theme.textDim.cg
            b.low.frame = CGRect(x: 0, y: 0, width: yellow, height: barHeight)
            b.mid.frame = CGRect(x: yellow, y: 0, width: red - yellow, height: barHeight)
            b.high.frame = CGRect(x: red, y: 0, width: w - red, height: barHeight)
        }
        clipLayer.backgroundColor = theme.meterHigh.cg
        clipLayer.frame = CGRect(x: w - Self.clipWidth, y: 0, width: Self.clipWidth, height: h)
        let k = knobRect
        knobEdge.frame = k.insetBy(dx: -1, dy: -1)
        knobEdge.backgroundColor = (look.held ? theme.accent : theme.border).cg
        knobEdge.shadowColor = theme.border.cg
        knobLayer.frame = k
        knobLayer.backgroundColor = theme.knob.cg
        moveMeter()
        CATransaction.commit()
    }

    private func moveMeter() {
        let barHeight = (bounds.height - 1) / 2
        // the layer's y axis may point either way: left goes on top
        let flipped = layer?.contentsAreFlipped() ?? true
        for (i, bar) in [meter.left, meter.right].enumerated() {
            let y = (i == 0) == flipped ? 0 : barHeight + 1
            bars[i].window.frame = CGRect(x: 0, y: y, width: x(bar.level), height: barHeight)
            let hold = x(bar.hold)
            bars[i].hold.isHidden = hold <= 0
            bars[i].hold.frame = CGRect(x: hold - 1, y: y, width: 1, height: barHeight)
        }
        clipLayer.isHidden = !meter.clipped
    }

    private func x(_ db: Double) -> CGFloat { CGFloat(look.range.pos(db)) * bounds.width }

    private var knobRect: CGRect {
        CGRect(x: 3 + CGFloat(look.range.pos(look.gainDb)) * (bounds.width - 6 - 12), y: 3, width: 12, height: bounds.height - 6)
    }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        needsDisplay = true
    }

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// Returns true while the meter is moving.
    func update(_ peaks: (left: Double, right: Double), now: Double, dt: Double) -> Bool {
        let before = drawn
        let moving = meter.update(peaks, now: now, dt: dt, silence: look.range.min)
        if drawn != before {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            moveMeter()
            CATransaction.commit()
        }
        return moving
    }

    /// What the meter looks like, in half points.
    private var drawn: [Int] {
        [meter.left.level, meter.left.hold, meter.right.level, meter.right.hold].map { Int(look.range.pos($0) * Double(bounds.width) * 2) } + [meter.clipped ? 1 : 0]
    }

    /// A click on the lit clip mark turns it off.
    func clearClip(at p: NSPoint) -> Bool {
        guard meter.clipped, p.x >= bounds.width - Self.clipWidth else { return false }
        meter.resetClip()
        needsDisplay = true
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let theme = look.theme, w = bounds.width, h = bounds.height
        ctx.fillRoundRect(0, 0, w, h, 4, theme.control)
        drawMeter(ctx, w, h)
        let k = knobRect
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -1), blur: 2, color: theme.border.cg)
        ctx.fillRoundRect(k.minX - 1, k.minY - 1, k.width + 2, k.height + 2, 5, look.held ? theme.accent : theme.border)
        ctx.restoreGState()
        ctx.fillRoundRect(k.minX, k.minY, k.width, k.height, 4, theme.knob)
    }

    /// Left over right; a color always sits at the same level: yellow from -12 dB, red from 0 dB.
    private func drawMeter(_ ctx: CGContext, _ w: CGFloat, _ h: CGFloat) {
        let theme = look.theme
        ctx.saveGState()
        ctx.beginPath()
        ctx.addRoundRect(0, 0, w, h, 4)
        ctx.clip()
        ctx.setAlpha(0.85)
        let barHeight = (h - 1) / 2
        for (i, bar) in [meter.left, meter.right].enumerated() {
            let y = CGFloat(i) * (barHeight + 1), end = x(bar.level)
            var from: CGFloat = 0
            for (to, color) in [(x(-12), theme.meterLow), (x(0), theme.meterMid), (w, theme.meterHigh)] where end > from {
                ctx.fill(CGRect(x: from, y: y, width: min(end, to) - from, height: barHeight), color)
                from = to
            }
            let hold = x(bar.hold)
            if hold > 0 { ctx.fill(CGRect(x: hold - 1, y: y, width: 1, height: barHeight), theme.textDim) }
        }
        if meter.clipped { ctx.fill(CGRect(x: w - Self.clipWidth, y: 0, width: Self.clipWidth, height: h), theme.meterHigh) }
        ctx.restoreGState()
    }
}
