import MidiLaneCore
import AppKit

/// Time ↔ px along the time axis for one drawing pass (a tile).
struct TimeFrame: Equatable {
    /// Time at the tile's leading edge (left, or bottom for falling notes).
    var start: Double
    var pps: Double
    func timeToX(_ t: Double) -> Double { (t - start) * pps }
    func xToTime(_ x: Double) -> Double { start + x / pps }
}

/// A view drawn once into its layer's own backing store and then only moved. A `draw(_:)` view that is partly
/// clipped draws only its visible part, so moving it redraws every frame; a CGImage set as contents gets copied
/// and converted by Core Animation on commits. Here the layer draws itself (`draw(in:)`) only after `redraw()` or
/// a resize. `draw(_:)` serves `cacheDisplay` (mlrender, tests).
final class BitmapView: NSView {
    /// Draws the content in flipped view coordinates.
    var drawer: ((CGContext, CGSize) -> Void)?
    /// Size the content is drawn for; at another size the drawn picture is stretched. nil = redraw on every resize.
    var naturalSize: CGSize?
    /// Seconds the last draw took.
    private(set) var drawTime = 0.0
    /// Layer draws since launch (tests, profiling).
    static var renders = 0

    private func drawContent(_ ctx: CGContext, _ size: CGSize) {
        guard let n = naturalSize, n != size, n.width > 0, n.height > 0 else { drawer?(ctx, size); return }
        ctx.scaleBy(x: size.width / n.width, y: size.height / n.height)
        drawer?(ctx, n)
    }

    private final class DrawLayer: CALayer {
        weak var view: BitmapView?

        override func draw(in ctx: CGContext) {
            guard let view, view.drawer != nil else { return }
            let t0 = now()
            BitmapView.renders += 1
            // top-left origin whatever the superlayers' geometry
            if ctx.ctm.d > 0 {
                ctx.translateBy(x: 0, y: bounds.height)
                ctx.scaleBy(x: 1, y: -1)
            }
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
            view.drawContent(ctx, bounds.size)
            NSGraphicsContext.restoreGraphicsState()
            view.drawTime = now() - t0
        }

        // never animate moves / resizes
        override func action(forKey event: String) -> CAAction? { nil }
    }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
    }

    required init?(coder: NSCoder) { fatalError() }

    override func makeBackingLayer() -> CALayer {
        let l = DrawLayer()
        l.view = self
        // redraw on real size changes only (setFrameSize): AppKit re-sets bounds on moves
        l.needsDisplayOnBoundsChange = false
        l.contentsGravity = .resize
        // Rasterizing is most of the cost: off the main thread, and in 8 bits rather than the 16 of a wide-gamut screen.
        l.contentsFormat = .RGBA8Uint
        l.drawsAsynchronously = true
        l.contentsScale = window?.backingScaleFactor ?? 2
        return l
    }

    override var isFlipped: Bool { true }
    override var wantsUpdateLayer: Bool { true }
    /// AppKit calls this after `needsDisplay = true` (redraw, resize, new window): only then does the layer draw.
    override func updateLayer() { layer?.setNeedsDisplay() }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        guard let layer, let s = window?.backingScaleFactor, layer.contentsScale != s else { return }
        layer.contentsScale = s
        needsDisplay = true
    }

    /// Draw the content again.
    func redraw() { needsDisplay = true }

    override func setFrameSize(_ newSize: NSSize) {
        let changed = newSize != frame.size
        super.setFrameSize(newSize)
        if changed, naturalSize == nil { needsDisplay = true }
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window != nil { needsDisplay = true }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        drawContent(ctx, bounds.size)
    }
}

/// Time-axis content cached in tiles one view-length long. Each tile is drawn once; scrolling, following the
/// playhead and falling notes only move the tiles (a layer move on the GPU) instead of redrawing the view with
/// CoreGraphics every frame. A zoom (px per second) or size change redraws them; `invalidate()` too. During a zoom
/// animation they are stretched, and `TileRefresher` redraws a few per frame.
final class TileStrip: NSView {
    enum Axis {
        /// Time grows to the right.
        case horizontal
        /// Time grows upward (falling notes: the leading edge is the bottom).
        case verticalUp
    }

    let axis: Axis
    /// Draws one tile in its own (flipped) coordinates; `frame.timeToX` is the distance from the leading edge.
    var drawTile: ((CGContext, TimeFrame, CGSize) -> Void)?

    private var tiles: [Int: BitmapView] = [:]
    /// Zoom the tiles are drawn at, and the px (at that zoom) from time 0 to the leading edge of tile 0.
    private var tilePps = 0.0, origin = 0.0
    /// Tiles a refresh can reuse: their pictures are already allocated.
    private var spare: [BitmapView] = []
    private var length: CGFloat = 0
    private var cross: CGFloat = 0
    /// The view shown, and where a running zoom animation will be shortly.
    private var start = 0.0, pps = 0.0
    private var ahead: ZoomGlide?
    /// Part of the view (0…1) without a tile.
    private(set) var uncovered = 0.0

    init(axis: Axis) {
        self.axis = axis
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// Tiles currently cached (tests).
    var tileCount: Int { tiles.count }

    private var backingScale: Double { Double(window?.backingScaleFactor ?? 2) }

    /// Show the content with `start` at the leading edge at `pps` px per second. `ahead` (during a zoom animation, see
    /// `Viewport.glideAhead`): stretch the tiles for now.
    func place(start: Double, pps: Double, ahead: ZoomGlide? = nil) {
        guard pps > 0, pps.isFinite, start.isFinite else { return }
        let s = backingScale
        // whole device pixels, so neighbouring tiles meet without seams
        let len = CGFloat((Double(axis == .horizontal ? bounds.width : bounds.height) * s).rounded(.up) / s)
        let crs = axis == .horizontal ? bounds.height : bounds.width
        if len != length || crs != cross || tiles.isEmpty || (pps != self.pps && ahead == nil) {
            purge()
            tilePps = pps
            origin = 0
            length = len
            cross = crs
        }
        self.start = start
        self.pps = pps
        self.ahead = ahead
        guard length >= 1, cross >= 1 else { return }
        layoutTiles()
        if isStale { TileRefresher.shared.add(self) }
    }

    /// The tiles are drawn for another zoom than the one shown.
    var isStale: Bool { tilePps != pps }

    /// How much a stale strip needs new tiles; 0 = fine for this frame.
    var urgency: Double {
        guard isStale else { return 0 }
        let stretch = abs(log2(pps / tilePps))
        if let ahead, ahead.pps < pps {
            // zooming out: the tiles were drawn for a wider view, good until the view outgrows them
            let gap = missing(ahead.start, ahead.pps)
            return gap > 0 ? gap + uncovered * 8 : 0
        }
        if let ahead, ahead.pps != pps, stretch < 0.05, uncovered == 0 { return 0 }
        return stretch + uncovered * 8 + 1e-6
    }

    /// Seconds a refresh takes: the last draws of the tiles in view, and what Core Animation adds per tile.
    var refreshCost: Double {
        let n = Double(min(tiles.count, 2))
        return n * ((tiles.values.map(\.drawTime).max() ?? 0) + 0.0004)
    }

    /// Part of a view (0…1) without a tile.
    private func missing(_ start: Double, _ pps: Double) -> Double {
        guard let lo = tiles.keys.min(), let hi = tiles.keys.max() else { return 1 }
        let L = Double(length), a = start * tilePps - origin, span = L * tilePps / pps
        let gap = max(0, Double(lo) * L - a) + max(0, a + span - Double(hi + 1) * L)
        return gap < 1 ? 0 : min(1, gap / span)
    }

    /// Draw new tiles for the current view. Zooming out, for the wider view that comes next, so the edges stay covered.
    func refresh() {
        var v = (start: start, pps: pps)
        if let a = ahead, a.pps < pps {
            // further along the glide, which keeps one point of time in place
            let p = max(a.endPps, min(a.pps, pps / 1.8))
            let still = (start * pps - a.start * a.pps) / (pps - a.pps)
            v = (still - (still - start) * pps / p, p)
        }
        spare = Array(tiles.values)
        tiles = [:]
        tilePps = v.pps
        origin = (v.start * v.pps * backingScale).rounded(.down) / backingScale
        layoutTiles(create: true)
        for t in spare { t.removeFromSuperview() }
        spare = []
    }

    /// Position the tiles; missing ones are made when they are drawn at the zoom shown (or with `create`).
    private func layoutTiles(create: Bool = false) {
        let s = backingScale, L = Double(length), scale = pps / tilePps
        // in px of the tiles
        let lead = start * tilePps - origin, span = L / scale
        let first = Int(floor(lead / L + 1e-9)), last = max(first, Int(floor((lead + span) / L - 1e-6)))
        for (k, t) in tiles where k < first - 1 || k > last + 1 {
            t.removeFromSuperview()
            tiles[k] = nil
        }
        func edge(_ k: Int) -> Double { ((Double(k) * L - lead) * scale * s).rounded() / s }
        uncovered = 0
        for k in first...last {
            let x0 = edge(k), x1 = edge(k + 1)
            guard let tile = tiles[k] ?? (create || !isStale ? makeTile(k) : nil) else {
                uncovered += (min(L, x1) - max(0, x0)) / L
                continue
            }
            let size = CGFloat(isStale ? x1 - x0 : L)
            let f = axis == .horizontal
                ? CGRect(x: CGFloat(x0), y: 0, width: size, height: cross)
                : CGRect(x: 0, y: length - CGFloat(x0) - size, width: cross, height: size)
            if tile.frame != f { tile.frame = f }
        }
    }

    /// Redraw the cached tiles (content changed: mute, colors, selection, theme…).
    func invalidate() {
        if isStale, !tiles.isEmpty { return refresh() }
        for t in tiles.values { t.redraw() }
    }

    /// Drop all tiles.
    func purge() {
        for t in tiles.values { t.removeFromSuperview() }
        tiles = [:]
    }

    private func makeTile(_ k: Int) -> BitmapView {
        let frame = TimeFrame(start: (origin + Double(k) * Double(length)) / tilePps, pps: tilePps)
        let reused = spare.popLast()
        let tile = reused ?? BitmapView()
        tile.naturalSize = axis == .horizontal ? CGSize(width: length, height: cross) : CGSize(width: cross, height: length)
        tile.drawer = { [weak self] ctx, size in self?.drawTile?(ctx, frame, size) }
        if reused == nil { addSubview(tile) } else { tile.redraw() }
        tiles[k] = tile
        return tile
    }
}

/// Redraws stretched tile strips during and right after a zoom animation: each frame the ones that need it most, within
/// a time budget that leaves room for the rest of a 120 Hz frame.
final class TileRefresher {
    static let shared = TileRefresher()
    /// Seconds of drawing per frame.
    private static let budget = 0.003

    private struct Weak { weak var strip: TileStrip? }
    private var strips: [ObjectIdentifier: Weak] = [:]
    private var frames: Subscription?

    /// Strips waiting for new tiles (tests).
    var pending: Int { strips.values.lazy.filter { $0.strip?.isStale == true }.count }

    func add(_ strip: TileStrip) {
        strips[ObjectIdentifier(strip)] = Weak(strip: strip)
        if frames == nil { frames = FrameClock.shared.add { [weak self] in self?.frame() } }
    }

    private func frame() {
        strips = strips.filter { $0.value.strip.map { $0.isStale && $0.window != nil } ?? false }
        var left = Self.budget
        for (strip, _) in strips.values.compactMap(\.strip).map({ ($0, $0.urgency) }).filter({ $0.1 > 0 }).sorted(by: { $0.1 > $1.1 }) {
            let cost = strip.refreshCost
            // a blank area is worse than a late frame: those are drawn before this frame shows
            if cost > left, left < Self.budget, strip.uncovered == 0 { continue }
            strip.refresh()
            left -= cost
        }
        if strips.isEmpty { frames = nil }
    }
}

/// A running zoom animation: the view a few frames from now, and the zoom it ends at.
struct ZoomGlide {
    var start: Double
    var pps: Double
    var endPps: Double
}

/// Small views for things that move every frame but rarely change (sounding-note highlights): each chip is
/// rendered once and then only moved.
final class ChipLayer: NSView {
    struct Chip {
        var key: Int
        var rect: CGRect
        /// Changes when the chip must be redrawn (color, alpha…).
        var style: Int
        var draw: (CGContext, CGSize) -> Void
    }

    private var chips: [Int: (view: BitmapView, style: Int)] = [:]
    private var pool: [BitmapView] = []

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.masksToBounds = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// Chips shown (tests).
    var count: Int { chips.count }

    func sync(_ list: [Chip]) {
        let s = CGFloat(window?.backingScaleFactor ?? 2)
        var seen = Set<Int>()
        for c in list {
            seen.insert(c.key)
            // whole device pixels: a fractional size gets re-aligned (and redrawn) on every move
            let r = CGRect(x: (c.rect.minX * s).rounded() / s, y: (c.rect.minY * s).rounded() / s,
                           width: (c.rect.width * s).rounded() / s, height: (c.rect.height * s).rounded() / s)
            if let e = chips[c.key] {
                if e.style != c.style {
                    e.view.drawer = c.draw
                    e.view.redraw()
                    chips[c.key] = (e.view, c.style)
                }
                if e.view.frame != r { e.view.frame = r }
            } else {
                let v = pool.popLast() ?? BitmapView()
                v.drawer = c.draw
                v.frame = r
                v.redraw()
                if v.superview == nil { addSubview(v) }
                v.isHidden = false
                chips[c.key] = (v, c.style)
            }
        }
        for (k, e) in chips where !seen.contains(k) {
            e.view.isHidden = true
            pool.append(e.view)
            chips[k] = nil
        }
    }

    /// Hide every chip (next `sync` redraws them).
    func reset() { sync([]) }
}
