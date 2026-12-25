import AppKit
import MidiLaneCore

/// A flipped, layer-backed view that draws with a closure: the AppKit counterpart of a web `<canvas>`.
class CanvasView: NSView {
    var drawer: ((CGContext, CGRect) -> Void)?
    /// Let mouse events fall through (overlays).
    var passThrough = false

    override var isFlipped: Bool { true }

    init(_ drawer: ((CGContext, CGRect) -> Void)? = nil) {
        self.drawer = drawer
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
    }

    required init?(coder: NSCoder) { fatalError() }

    /// The layer keeps its old picture on a resize (`.onSetNeedsDisplay`): draw it again.
    override func setFrameSize(_ newSize: NSSize) {
        let changed = newSize != frame.size
        super.setFrameSize(newSize)
        if changed { needsDisplay = true }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        drawer?(ctx, bounds)
    }

    override func hitTest(_ point: NSPoint) -> NSView? { passThrough ? nil : super.hitTest(point) }

    /// Host a view over the drawing, as large as this one.
    func fill(with view: NSView?, replacing old: NSView?) {
        guard view !== old else { return }
        if old?.superview === self { old?.removeFromSuperview() }
        guard let view else { return }
        view.frame = bounds
        view.autoresizingMask = [.width, .height]
        addSubview(view)
    }
}

/// A canvas on the timeline: wheel / trackpad zoom and scroll, pinch, click-to-seek and ruler scrubbing.
final class TimelineSurface: CanvasView {
    unowned let host: TimelineView
    /// Seek on click.
    var seeks = true
    /// Called on mouse down with the time; return true to suppress seeking.
    var onClick: ((Double, NSEvent) -> Bool)?
    /// Vertical scroll inside the surface (piano roll rows); return true when it scrolled.
    var panY: ((CGFloat) -> Bool)?
    /// Called on mouse moves (nil point = exited).
    var onHover: ((CGPoint?, NSEvent) -> Void)?
    /// The ruler: shift + drag sets the A–B loop, its edges can be dragged, shift + click clears it.
    var setsLoop = false
    /// A press that sets the loop: the edge that stays, and whether it is a new loop.
    private var loopPress: (fixed: Double, x: CGFloat, new: Bool)?
    private var scrubbing = false
    /// Where the seeking press started (nil = not one); a drag from there scrubs.
    private var pressX: CGFloat?
    private var tracking: NSTrackingArea?

    init(host: TimelineView, _ drawer: ((CGContext, CGRect) -> Void)? = nil) {
        self.host = host
        super.init(drawer)
    }

    /// Cached tiles that hold this surface's time-axis content (nil = drawn with `drawer`).
    private(set) var tiles: TileStrip?

    /// Draw the content in tiles that move with the viewport instead of redrawing on every scroll.
    func useTiles(_ draw: @escaping (CGContext, TimeFrame, CGSize) -> Void) {
        let t = TileStrip(axis: .horizontal)
        t.drawTile = draw
        t.frame = bounds
        t.autoresizingMask = [.width, .height]
        addSubview(t, positioned: .below, relativeTo: nil)
        tiles = t
        drawer = nil
    }

    required init?(coder: NSCoder) { fatalError() }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        guard onHover != nil else { return }
        let t = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
        addTrackingArea(t)
        tracking = t
    }

    override func mouseMoved(with event: NSEvent) { onHover?(convert(event.locationInWindow, from: nil), event) }
    override func mouseExited(with event: NSEvent) { onHover?(nil, event) }

    /// Whether a scroll event moves the time axis. Both axes scroll at once, but while the view follows the playhead a
    /// mostly vertical swipe leaves the time alone: its sideways drift would turn following off.
    static func scrollsTime(dx: CGFloat, dy: CGFloat, following: Bool) -> Bool {
        dx != 0 && (!following || abs(dx) > abs(dy) * 0.5)
    }

    override func scrollWheel(with e: NSEvent) {
        let vp = host.viewport
        let k: CGFloat = e.hasPreciseScrollingDeltas ? 1 : 16
        let dx = e.scrollingDeltaX * k, dy = e.scrollingDeltaY * k
        let x = convert(e.locationInWindow, from: nil).x
        if e.modifierFlags.contains(.command) || e.modifierFlags.contains(.control) {
            // ⌘ / ctrl + wheel zooms around the cursor (wheel up = in)
            vp.zoom(exp(Double(dy) * 0.0025), anchor: vp.xToTime(Double(x)))
            return
        }
        if e.modifierFlags.contains(.option), let panY, abs(dy) > 0 {
            host.zoomRows(Double(dy))
            _ = panY
            return
        }
        if Self.scrollsTime(dx: dx, dy: dy, following: host.player.isPlaying && vp.follow != .off) {
            vp.scrollByHand(-Double(dx), playing: host.player.isPlaying)
        }
        if let panY, dy == 0 || panY(-dy) { return }
        super.scrollWheel(with: e)
    }

    override func magnify(with e: NSEvent) {
        let x = convert(e.locationInWindow, from: nil).x
        host.viewport.zoom(1 + Double(e.magnification), anchor: host.viewport.xToTime(Double(x)))
    }

    /// Two-finger double tap: readable zoom around the cursor, or back to fit.
    override func smartMagnify(with e: NSEvent) {
        let vp = host.viewport
        let t = vp.xToTime(Double(convert(e.locationInWindow, from: nil).x))
        if vp.pxPerSecond <= vp.minPxPerSecond + 1e-6 { vp.zoomComfort(t, animate: true) } else { vp.fit(animate: true) }
    }

    override func mouseDown(with e: NSEvent) {
        window?.makeFirstResponder(host.firstResponderTarget)
        pressX = nil
        let x = convert(e.locationInWindow, from: nil).x
        if pressLoop(x, e) { return }
        let t = host.viewport.xToTime(Double(x))
        if onClick?(t, e) == true { return }
        guard seeks, host.clickToSeek else { return }
        pressX = x
        host.player.seek(t)
    }

    /// Which edge of the A–B loop is under `x`: 0 = start, 1 = end.
    func loopEdge(at x: CGFloat) -> Int? {
        guard setsLoop, let r = host.player.loopRange else { return nil }
        let d = [r.start, r.end].map { abs(CGFloat(host.viewport.timeToX($0)) - x) }
        let i = d[1] <= d[0] ? 1 : 0
        return d[i] <= 6 ? i : nil
    }

    private func pressLoop(_ x: CGFloat, _ e: NSEvent) -> Bool {
        guard setsLoop, !host.player.tracks.isEmpty else { return false }
        if e.modifierFlags.contains(.shift) {
            loopPress = (host.loopTime(at: x, snap: !e.modifierFlags.contains(.option)), x, true)
        } else if let i = loopEdge(at: x), let r = host.player.loopRange {
            loopPress = (i == 0 ? r.end : r.start, x, false)
        } else {
            return false
        }
        host.viewport.interacting = true // the timeline stays put under the pointer while playing
        return true
    }

    private func dragLoop(_ e: NSEvent) {
        guard let p = loopPress else { return }
        let x = convert(e.locationInWindow, from: nil).x
        guard host.loopPreview != nil || abs(x - p.x) >= 3 else { return }
        let t = host.loopTime(at: x, snap: !e.modifierFlags.contains(.option))
        host.loopPreview = LoopRange(start: min(p.fixed, t), end: max(p.fixed, t))
    }

    private func dropLoop() {
        guard let p = loopPress else { return }
        loopPress = nil
        host.viewport.interacting = false
        let range = host.loopPreview
        host.loopPreview = nil
        if range != nil || p.new { host.player.setLoopRange(range) } // shift + click clears
    }

    override func mouseDragged(with e: NSEvent) {
        if loopPress != nil { return dragLoop(e) }
        guard let pressX else { return }
        let x = convert(e.locationInWindow, from: nil).x
        if !scrubbing {
            // the scrub starts at the first real move, so a plain click only seeks
            guard abs(x - pressX) >= 3 else { return }
            scrubbing = true
            onHover?(nil, e) // no note tooltip following the pointer
            host.viewport.interacting = true
            host.player.beginScrub()
        }
        host.player.seek(host.viewport.xToTime(Double(convert(e.locationInWindow, from: nil).x)))
    }

    override func mouseUp(with e: NSEvent) {
        if loopPress != nil { return dropLoop() }
        pressX = nil
        guard scrubbing else { return }
        scrubbing = false
        host.viewport.interacting = false
        host.player.endScrub()
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// The playhead line with its triangle (`.ml-playhead`).
final class PlayheadView: NSView {
    var color = RGBA.white { didSet { needsDisplay = true } }
    static let width: CGFloat = 11

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let cx = Self.width / 2
        ctx.fill(CGRect(x: cx - 1, y: 0, width: 2, height: bounds.height), RGBA(0, 0, 0, 0.25))
        ctx.fill(CGRect(x: cx - 0.5, y: 0, width: 1, height: bounds.height), color)
        ctx.beginPath()
        ctx.move(to: CGPoint(x: 0, y: 0))
        ctx.addLine(to: CGPoint(x: Self.width, y: 0))
        ctx.addLine(to: CGPoint(x: cx, y: 7))
        ctx.closePath()
        ctx.setFill(color)
        ctx.fillPath()
    }
}

/// The A–B loop over a timeline: a band on the ruler and a lighter one on the lanes below (or on falling notes).
/// Only moves its parts, so it costs nothing while the view scrolls.
final class LoopBand: NSView {
    var rulerHeight: CGFloat = 0
    var accent = RGBA.white {
        didSet {
            guard accent != oldValue else { return }
            rulerFill.color = accent.alpha(0.2)
            fill.color = accent.alpha(0.09)
            rulerEdges.forEach { $0.color = accent }
            edges.forEach { $0.color = accent.alpha(0.5) }
        }
    }
    private let rulerFill = LineView(), fill = LineView()
    private let rulerEdges = [LineView(), LineView()], edges = [LineView(), LineView()]

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.masksToBounds = true
        isHidden = true
        for v in [rulerFill, fill] + rulerEdges + edges { addSubview(v) }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// `b` nil: only the start is marked.
    private func parts(_ b: Double?) {
        isHidden = false
        for v in [rulerFill, fill, rulerEdges[1], edges[1]] { v.isHidden = b == nil }
    }

    /// Time runs to the right: from x = `a` to `b`.
    func place(x a: Double, _ b: Double?) {
        parts(b)
        let h = bounds.height, rh = rulerHeight
        let x0 = max(-4, min(CGFloat(a), bounds.width + 4)).rounded(), x1 = max(-4, min(CGFloat(b ?? a), bounds.width + 4)).rounded()
        rulerFill.frame = CGRect(x: x0, y: 0, width: x1 - x0, height: rh)
        rulerEdges[0].frame = CGRect(x: x0, y: 0, width: 2, height: rh)
        rulerEdges[1].frame = CGRect(x: x1 - 2, y: 0, width: 2, height: rh)
        fill.frame = CGRect(x: x0, y: rh, width: x1 - x0, height: max(0, h - rh))
        edges[0].frame = CGRect(x: x0, y: rh, width: 1, height: max(0, h - rh))
        edges[1].frame = CGRect(x: x1, y: rh, width: 1, height: max(0, h - rh))
    }

    /// Time runs up (falling notes): from y = `a` up to `b`.
    func place(y a: Double, _ b: Double?) {
        parts(b)
        let w = bounds.width, h = bounds.height
        let y0 = max(-4, min(CGFloat(a), h + 4)).rounded(), y1 = max(-4, min(CGFloat(b ?? a), h + 4)).rounded()
        fill.frame = CGRect(x: 0, y: y1, width: w, height: y0 - y1)
        edges[0].frame = CGRect(x: 0, y: y0 - 1, width: w, height: 2)
        edges[1].frame = CGRect(x: 0, y: y1 - 1, width: w, height: 2)
    }
}

/// Clips the playhead to the timeline area and moves it.
final class PlayheadLayer: NSView {
    let line = PlayheadView()

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.masksToBounds = true
        addSubview(line)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    func place(_ x: Double, visible: Bool) {
        line.isHidden = !visible
        let f = CGRect(x: CGFloat(x).rounded() - PlayheadView.width / 2, y: 0, width: PlayheadView.width, height: bounds.height)
        if line.frame != f { line.frame = f }
    }
}

/// The draggable edge of a header column / sidebar (`.ml-hresize`), or of the bottom roll (`.ml-vresize`).
final class ResizerView: NSView {
    var accent = RGBA.white
    var edge = false { didSet { needsDisplay = true } }
    /// Drags up / down (the top edge of the bottom roll) instead of left / right.
    var vertical = false
    /// `d`: px to the right, or up when `vertical`.
    var onDrag: ((_ phase: Phase, _ d: CGFloat) -> Void)?
    var onDoubleClick: (() -> Void)?
    private var hover = false
    private var dragging = false
    private var tracking: NSTrackingArea?

    enum Phase { case began, changed, ended }

    override var isFlipped: Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect, .cursorUpdate], owner: self)
        addTrackingArea(t)
        tracking = t
        // a view that moves away from under the pointer gets no mouseExited: the line would stay lit
        if hover, let window, !bounds.contains(convert(window.mouseLocationOutsideOfEventStream, from: nil)) {
            hover = false
            needsDisplay = true
        }
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        hover = false
        needsDisplay = true
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func cursorUpdate(with event: NSEvent) { cursor.set() }
    private var cursor: NSCursor { vertical ? .resizeUpDown : .resizeLeftRight }
    override func resetCursorRects() { addCursorRect(bounds, cursor: cursor) }
    override func mouseEntered(with event: NSEvent) { hover = true; needsDisplay = true }
    override func mouseExited(with event: NSEvent) { hover = false; needsDisplay = true }

    override func draw(_ dirtyRect: NSRect) {
        guard hover || dragging, let ctx = NSGraphicsContext.current?.cgContext else { return }
        if vertical { return ctx.fill(CGRect(x: 0, y: 3, width: bounds.width, height: 1), accent.alpha(0.8)) }
        let x: CGFloat = edge ? 0 : 3
        ctx.fill(CGRect(x: x, y: 0, width: edge ? 2 : 1, height: bounds.height), accent.alpha(0.8))
    }

    override func mouseDown(with e: NSEvent) {
        if e.clickCount == 2 { onDoubleClick?(); return }
        let pos = { (ev: NSEvent) in self.vertical ? ev.locationInWindow.y : ev.locationInWindow.x }
        let x0 = pos(e)
        dragging = true
        onDrag?(.began, 0)
        window?.trackEvents(matching: [.leftMouseDragged, .leftMouseUp], timeout: .infinity, mode: .eventTracking) { ev, stop in
            guard let ev else { return }
            if ev.type == .leftMouseUp {
                self.dragging = false
                self.needsDisplay = true
                self.onDrag?(.ended, pos(ev) - x0)
                stop.pointee = true
            } else {
                self.onDrag?(.changed, pos(ev) - x0)
            }
        }
    }
}

/// Base of the timeline views (port of `BaseView`): theme, viewport, player subscriptions, grid, per-frame overlay.
public class TimelineView: NSView {
    public let player: Player
    public let viewport: Viewport
    public var theme: Theme {
        didSet { if theme != oldValue { themeChanged() } }
    }
    /// Click / drag on the ruler or lanes seeks. Default true.
    public var clickToSeek = true
    /// Draw the time grid. Default true.
    public var showGrid = true { didSet { invalidate() } }
    public var gridDetail = GridDetail.sub { didSet { invalidate() } }
    public var gridSubdivision = 4 { didSet { invalidate() } }
    public var rulerHeight: CGFloat = 34
    /// Who should get keyboard focus when the timeline is clicked (the MidiLaneView).
    weak var focusTarget: NSResponder?
    var firstResponderTarget: NSResponder? { focusTarget ?? self }

    var subs: [Subscription] = []
    var lastTime: Double = 0
    private var gridCache: GridSpec?
    private var gridKey: (Double, Double, Double) = (.nan, .nan, .nan)

    override public var isFlipped: Bool { true }

    init(player: Player, viewport: Viewport, theme: Theme) {
        self.player = player
        self.viewport = viewport
        self.theme = theme
        lastTime = player.currentTime
        super.init(frame: .zero)
        wantsLayer = true
        subs.append(viewport.onChange.on { [weak self] in self?.viewportChanged() })
        subs.append(player.onLoad.on { [weak self] in self?.handleLoad() })
        subs.append(player.onMixer.on { [weak self] in self?.mixerChanged() })
        subs.append(player.onLoop.on { [weak self] in self?.placeLoop() })
        subs.append(player.onTrackColor.on { [weak self] _ in self?.colorsChanged() })
        subs.append(player.onTime.on { [weak self] t in self?.handleTime(t) })
        subs.append(player.onPlayState.on { [weak self] _ in
            guard let self else { return }
            self.drawFrame(self.player.currentTime)
        })
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Detach from the viewport (the view is being replaced).
    public func detach() {
        subs = []
        viewport.detach(self)
    }

    // MARK: A–B loop

    let loopBand = LoopBand()
    /// The loop being dragged out, shown instead of the player's until it is dropped.
    var loopPreview: LoopRange? { didSet { if loopPreview != oldValue { placeLoop() } } }

    /// What to show of the loop: `end` is nil while only its start is marked.
    var shownLoop: (start: Double, end: Double?)? {
        if let r = loopPreview ?? player.loopRange { return (r.start, r.end) }
        return player.loopMark.map { ($0, nil) }
    }

    /// Move the band to where the loop is now.
    func placeLoop() {
        guard let l = shownLoop else { return loopBand.isHidden = true }
        loopBand.accent = theme.accent
        loopBand.place(x: viewport.timeToX(l.start), l.end.map(viewport.timeToX))
    }

    /// Time at `x` for a loop's edge, on a grid line if one is near.
    func loopTime(at x: CGFloat, snap: Bool) -> Double {
        var x = Double(x)
        if snap, let l = grid(width: viewport.width).lines.min(by: { abs($0.x - x) < abs($1.x - x) }), abs(l.x - x) < 7 { x = l.x }
        return max(0, min(viewport.xToTime(x), player.duration))
    }

    /// Let `ruler` set the loop.
    func setUpRuler(_ ruler: TimelineSurface) {
        ruler.setsLoop = true
        ruler.onHover = { [weak ruler] p, _ in
            (p.flatMap { ruler?.loopEdge(at: $0.x) } == nil ? NSCursor.arrow : .resizeLeftRight).set()
        }
    }

    var unit: TimeUnit { player.hasBars ? .bars : .seconds }

    /// Grid for the current viewport (cached until the viewport changes).
    func grid(width: Double) -> GridSpec {
        let key = (viewport.scrollTime, viewport.pxPerSecond, width)
        if let g = gridCache, key == gridKey { return g }
        let g = computeGrid(viewport, player.tempoMap, unit, subdivision: gridSubdivision, width: width)
        gridCache = g
        gridKey = key
        return g
    }

    func handleLoad() {
        rebuild()
        viewport.setDuration(contentEnd(), keepView: player.isReloading)
        needsLayout = true
        invalidate()
    }

    private var lastPps = Double.nan

    private func viewportChanged() {
        if viewport.pxPerSecond == lastPps {
            scrolled()
        } else {
            lastPps = viewport.pxPerSecond
            if viewport.glideAhead != nil { scrolled() } else { invalidate() }
        }
    }

    /// The viewport scrolled at the same zoom: move cached content (default: redraw everything).
    func scrolled() { invalidate() }

    /// Grid for one tile.
    func tileGrid(_ frame: TimeFrame, _ width: CGFloat) -> GridSpec {
        computeGrid(start: frame.start, pxPerSecond: frame.pps, width: Double(width), player.tempoMap, unit, subdivision: gridSubdivision)
    }

    /// One ruler tile (labels of lines just left of the tile reach into it).
    func drawRulerTile(_ ctx: CGContext, _ frame: TimeFrame, _ size: CGSize) {
        let margin: CGFloat = 60
        let g = tileGrid(TimeFrame(start: frame.start - Double(margin) / frame.pps, pps: frame.pps), size.width + margin)
        ctx.saveGState()
        ctx.translateBy(x: -margin, y: 0)
        drawRuler(ctx, g, theme, size.width + margin, size.height)
        ctx.restoreGState()
    }

    /// Move `surface`'s tiles to the viewport.
    func place(_ surface: TimelineSurface?) {
        surface?.tiles?.place(start: viewport.scrollTime, pps: viewport.pxPerSecond, ahead: viewport.glideAhead)
    }

    func handleTime(_ t: Double) {
        lastTime = t
        if player.isPlaying { viewport.followTime(t) }
        drawFrame(t)
    }

    /// How far the drawn content reaches (seconds).
    func contentEnd() -> Double { player.duration }

    // overridable hooks
    func rebuild() {}
    func invalidate() {}
    func drawFrame(_ time: Double) {}
    func mixerChanged() { invalidate() }
    func colorsChanged() { rebuild(); invalidate() }
    func themeChanged() { rebuild(); needsLayout = true; invalidate() }
    /// ⌥ + wheel on a piano roll: row height zoom.
    func zoomRows(_ dy: Double) {}

    /// Re-measure after the window or options changed.
    public func relayout() {
        needsLayout = true
        invalidate()
    }
}
