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
/// a resize. `draw(_:)` serves `cacheDisplay` (mcrender, tests).
final class BitmapView: NSView {
    /// Draws the content in flipped view coordinates.
    var drawer: ((CGContext, CGSize) -> Void)?
    /// Layer draws since launch (tests, profiling).
    static var renders = 0

    private final class DrawLayer: CALayer {
        weak var view: BitmapView?

        override func draw(in ctx: CGContext) {
            guard let view, let drawer = view.drawer else { return }
            BitmapView.renders += 1
            // top-left origin whatever the superlayers' geometry
            if ctx.ctm.d > 0 {
                ctx.translateBy(x: 0, y: bounds.height)
                ctx.scaleBy(x: 1, y: -1)
            }
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
            drawer(ctx, bounds.size)
            NSGraphicsContext.restoreGraphicsState()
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
        if changed { needsDisplay = true }
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window != nil { needsDisplay = true }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        drawer?(ctx, bounds.size)
    }
}

/// Time-axis content cached in tiles one view-length long. Each tile is drawn once; scrolling, following the
/// playhead and falling notes only move the tiles (a layer move on the GPU) instead of redrawing the view with
/// CoreGraphics every frame. A zoom (px per second) or size change redraws them; `invalidate()` too.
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
    private var pps = 0.0
    private var length: CGFloat = 0
    private var cross: CGFloat = 0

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

    /// Show the content with `start` at the leading edge at `pps` px per second.
    func place(start: Double, pps: Double) {
        guard pps > 0, pps.isFinite, start.isFinite else { return }
        let s = Double(window?.backingScaleFactor ?? 2)
        // whole device pixels, so neighbouring tiles meet without seams
        let len = CGFloat((Double(axis == .horizontal ? bounds.width : bounds.height) * s).rounded(.up) / s)
        let crs = axis == .horizontal ? bounds.height : bounds.width
        if pps != self.pps || len != length || crs != cross {
            purge()
            self.pps = pps
            length = len
            cross = crs
        }
        guard length >= 1, cross >= 1 else { return }
        let L = Double(length)
        let lead = start * pps
        let first = Int(floor(lead / L)), last = Int(floor((lead + L - 1e-6) / L))
        for (k, t) in tiles where k < first - 1 || k > last + 1 {
            t.removeFromSuperview()
            tiles[k] = nil
        }
        for k in first...last {
            let tile = tiles[k] ?? makeTile(k)
            let off = CGFloat(((Double(k) * L - lead) * s).rounded() / s)
            let f = axis == .horizontal
                ? CGRect(x: off, y: 0, width: length, height: cross)
                : CGRect(x: 0, y: -off, width: cross, height: length)
            if tile.frame != f { tile.frame = f }
        }
    }

    /// Redraw the cached tiles (content changed: mute, colors, selection, theme…).
    func invalidate() {
        for t in tiles.values { t.redraw() }
    }

    /// Drop all tiles.
    func purge() {
        for t in tiles.values { t.removeFromSuperview() }
        tiles = [:]
    }

    private func makeTile(_ k: Int) -> BitmapView {
        let frame = TimeFrame(start: Double(k) * Double(length) / pps, pps: pps)
        let tile = BitmapView()
        tile.drawer = { [weak self] ctx, size in self?.drawTile?(ctx, frame, size) }
        addSubview(tile)
        tiles[k] = tile
        return tile
    }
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
