import AppKit
import MidiLaneCore

/// How MIDI notes are grouped into clip boxes.
public enum ClipMode: String, CaseIterable, Sendable {
    /// Split where a track is silent for `clipGapBars` bars.
    case segments
    /// One clip from first to last note.
    case single
    /// One clip spanning the whole song.
    case full
    /// No clip boxes: notes drawn directly on the lane (default).
    case none
}

struct Clip {
    var start: Double
    var end: Double
    var label: String
}

/// Multi-track arrangement: one row per track with a header and a lane (clips with mini piano rolls).
/// Port of `src/ui/arrangement.ts`.
public final class ArrangementView: TimelineView {
    // options (defaults as in the web library)
    public var headerWidthPreferred: CGFloat = 260 { didSet { relayout() } }
    public var showHeaders = true { didSet { relayout() } }
    public var minHeaderWidth: CGFloat = 120
    public var maxHeaderWidth: CGFloat = 480
    public var maxHeaderFraction: CGFloat = 0.4
    public var narrowHeaderWidth: CGFloat = 210
    public var laneHeight: CGFloat = 72 { didSet { rebuild(); relayout() } }
    /// Grow rows (up to this height) so a few tracks fill the view instead of leaving empty space below. nil = off
    /// (the web behaviour: rows are always `laneHeight`). Default nil.
    public var maxFillLaneHeight: CGFloat? { didSet { relayout() } }
    /// Row height in use (`laneHeight`, or more with `maxFillLaneHeight`).
    private var rowH: CGFloat = 72
    public var clipMode = ClipMode.none { didSet { rebuild(); invalidate() } }
    public var clipGapBars = 2.0
    public var snapClipsToBars = true
    public var clipHeaderHeight: CGFloat = 22
    public var maxNoteHeight: CGFloat = 5
    public var minPitchSpan = 12
    public var velocityOpacity = false { didSet { invalidate() } }
    /// Title shown in the top-left corner.
    public var cornerTitle: String? { didSet { corner.needsDisplay = true } }
    /// Your own view in the top-left corner; it fills the cell. Default nil.
    public var cornerView: NSView? { didSet { corner.fill(with: cornerView, replacing: oldValue) } }
    /// Dragging the header edge far enough hides the headers, and a handle at the left edge brings them back. Default true.
    public var collapsibleHeader = true { didSet { relayout() } }
    /// A click that selects (header outside its controls, or a clip), also on the selected track; before the selection
    /// changes.
    public var onTrackClick: ((MidiTrackData) -> Void)?
    public var onTrackSelect: ((MidiTrackData?) -> Void)?
    /// A drag of the header edge hid / showed the headers.
    public var onHeaderToggle: ((Bool) -> Void)?
    /// The user dragged the header column to a width, or reset it (nil).
    public var onHeaderResize: ((CGFloat?) -> Void)?
    public var onPickColor: ((MidiTrackData, NSView, NSPoint) -> Void)?
    public var emptyText = "Nothing loaded"

    public private(set) var selectedId: String?

    private let corner = CanvasView()
    private var ruler: TimelineSurface!
    private let scroll = RowsScrollView()
    private let rowsView = FlippedView()
    private var rows: [Row] = []
    private let playhead = PlayheadLayer()
    private let resizer = ResizerView()
    private var initialHeaderWidth: CGFloat = 260

    private final class Row {
        let track: MidiTrackData
        let header: TrackHeaderView
        let lane: TimelineSurface
        var clips: [Clip] = []
        /// Label of a clip that starts left of the view, kept at the left edge (`position: sticky` on the web).
        let sticky = CanvasView()
        var stickyKey = ""

        init(track: MidiTrackData, header: TrackHeaderView, lane: TimelineSurface) {
            self.track = track
            self.header = header
            self.lane = lane
        }
    }

    override public init(player: Player, viewport: Viewport, theme: Theme) {
        super.init(player: player, viewport: viewport, theme: theme)
        corner.drawer = { [weak self] ctx, rect in self?.drawCorner(ctx, rect) }
        ruler = TimelineSurface(host: self)
        ruler.useTiles { [weak self] ctx, frame, size in self?.drawRulerTile(ctx, frame, size) }
        setUpRuler(ruler)
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = false
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.verticalScrollElasticity = .allowed
        scroll.horizontalScrollElasticity = .none
        scroll.usesPredominantAxisScrolling = false
        scroll.documentView = rowsView
        scroll.contentView.postsBoundsChangedNotifications = true
        resizer.onDrag = { [weak self] phase, dx in self?.resizeDrag(phase, dx) }
        resizer.onDoubleClick = { [weak self] in
            guard let self else { return }
            if self.showHeaders {
                self.headerWidthPreferred = self.initialHeaderWidth
                self.onHeaderResize?(nil)
            } else {
                self.showHeaders = true
                self.onHeaderToggle?(true)
            }
        }
        addSubview(corner)
        addSubview(ruler)
        addSubview(scroll)
        addSubview(loopBand)
        addSubview(playhead)
        addSubview(resizer)
        rebuild()
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Effective header width (0 = hidden).
    public var headerWidth: CGFloat {
        guard showHeaders else { return 0 }
        let w = headerWidthPreferred
        guard bounds.width > 0, maxHeaderFraction < 1 else { return w }
        return min(w, max(80, bounds.width * maxHeaderFraction)).rounded()
    }

    public var selectedTrack: MidiTrackData? { player.tracks.first { $0.id == selectedId } }

    public func select(_ id: String?, notify: Bool = true) {
        guard selectedId != id else { return }
        selectedId = id
        for r in rows { r.header.selected = r.track.id == id }
        invalidate()
        if notify { onTrackSelect?(selectedTrack) }
    }

    private func click(_ track: MidiTrackData) {
        onTrackClick?(track)
        select(track.id)
    }

    // MARK: structure

    override func rebuild() {
        let scrollY = scroll.contentView.bounds.origin.y
        rows.forEach { $0.header.removeFromSuperview(); $0.lane.removeFromSuperview() }
        rows = []
        for track in player.tracks {
            let header = TrackHeaderView(track: track, player: player, theme: theme)
            header.selected = track.id == selectedId
            header.onSelect = { [weak self] in self?.click(track) }
            header.onPickColor = { [weak self] view, p in self?.onPickColor?(track, view, p) }
            let lane = TimelineSurface(host: self)
            let row = Row(track: track, header: header, lane: lane)
            lane.useTiles { [weak self, unowned row] ctx, frame, size in self?.drawRow(row, ctx, frame, size) }
            row.sticky.passThrough = true
            row.sticky.isHidden = true
            lane.addSubview(row.sticky)
            lane.onClick = { [weak self, unowned row] time, _ in
                guard let self else { return false }
                if row.clips.contains(where: { time >= $0.start && time <= $0.end }) { self.click(row.track) }
                return false
            }
            lane.focusRingType = .none
            row.clips = computeClips(track)
            rowsView.addSubview(lane)
            rowsView.addSubview(header)
            rows.append(row)
        }
        needsLayout = true
        scroll.contentView.scroll(to: NSPoint(x: 0, y: scrollY))
        corner.needsDisplay = true
    }

    override func mixerChanged() {
        rows.forEach { $0.header.needsDisplay = true }
        invalidate()
    }

    override func colorsChanged() {
        rows.forEach { $0.header.needsDisplay = true }
        invalidate()
    }

    override func themeChanged() {
        rows.forEach { $0.header.theme = theme }
        playhead.line.color = theme.playhead
        resizer.accent = theme.accent
        needsLayout = true
        invalidate()
        corner.needsDisplay = true
    }

    override func contentEnd() -> Double {
        var end = player.duration
        for r in rows { for c in r.clips where c.end > end { end = c.end } }
        return end
    }

    override public func layout() {
        super.layout()
        let w = bounds.width, h = bounds.height
        let rh = rulerHeight
        let hw = headerWidth
        corner.isHidden = hw == 0
        corner.frame = CGRect(x: 0, y: 0, width: hw, height: rh)
        ruler.frame = CGRect(x: hw, y: 0, width: max(0, w - hw), height: rh)
        scroll.frame = CGRect(x: 0, y: rh, width: w, height: max(0, h - rh))
        let narrow = hw < narrowHeaderWidth
        rowH = laneHeight
        if let maxH = maxFillLaneHeight, !rows.isEmpty {
            rowH = max(laneHeight, min(maxH, ((h - rh) / CGFloat(rows.count)).rounded(.down)))
        }
        var y: CGFloat = 0
        for r in rows {
            r.header.isHidden = hw == 0
            r.header.showMixer = !narrow
            r.header.frame = CGRect(x: 0, y: y, width: hw, height: rowH - 1)
            r.header.needsLayout = true
            r.lane.frame = CGRect(x: hw, y: y, width: max(0, w - hw), height: rowH - 1)
            y += rowH
        }
        rowsView.frame = CGRect(x: 0, y: 0, width: w, height: max(y, scroll.contentSize.height))
        rowsView.drawer = { [weak self] ctx, _ in self?.drawRowsBackground(ctx) }
        rowsView.needsDisplay = true
        let contentW = Double(max(0, w - hw))
        viewport.reportWidth(self, contentW)
        playhead.frame = CGRect(x: hw, y: 0, width: max(0, w - hw), height: min(h, rh + y))
        playhead.line.color = theme.playhead
        loopBand.frame = playhead.frame
        loopBand.rulerHeight = rh
        resizer.accent = theme.accent
        resizer.edge = hw == 0
        resizer.frame = hw == 0 ? CGRect(x: 0, y: 0, width: 8, height: h) : CGRect(x: hw - 4, y: 0, width: 7, height: h)
        resizer.isHidden = hw == 0 && !collapsibleHeader
        resizer.toolTip = hw == 0 ? "Drag to show the track headers" : "Drag to resize (double-click to reset)"
        invalidate()
    }

    override func invalidate() {
        ruler?.tiles?.invalidate()
        rows.forEach { $0.lane.tiles?.invalidate(); $0.stickyKey = "" }
        rowsView.needsDisplay = true
        scrolled()
    }

    override func scrolled() {
        place(ruler)
        for r in rows {
            place(r.lane)
            updateSticky(r)
        }
        drawFrame(lastTime)
    }

    /// Show the label of the clip crossing the left edge at the edge; other labels are drawn in the tiles.
    private func updateSticky(_ row: Row) {
        let vp = viewport
        let height = row.lane.bounds.height
        let pad: CGFloat = 3, r = theme.radius
        let ch = height - pad * 2
        let hh: CGFloat = clipHeaderHeight > 0 && ch > clipHeaderHeight + 10 ? clipHeaderHeight : 0
        let f = theme.font(1.08, weight: .medium)
        guard hh > 0, hh >= f.pointSize + 2,
              let clip = row.clips.first(where: { vp.timeToX($0.start) < -1 && vp.timeToX($0.end) > 0 }), !clip.label.isEmpty else {
            row.sticky.isHidden = true
            return
        }
        let x1 = CGFloat(vp.timeToX(clip.end))
        let w = min(ceil(Text.width(clip.label, f)) + 16, x1 - 1 - r)
        guard w > 8 else { row.sticky.isHidden = true; return }
        let color = theme.colorOf(row.track)
        let alpha = player.isAudible(row.track.id) ? 1 : theme.mutedOpacity
        let key = "\(clip.label)|\(w)|\(color.base)|\(alpha)|\(theme.lane)"
        row.sticky.frame = CGRect(x: 0, y: pad, width: w, height: hh)
        row.sticky.isHidden = false
        guard key != row.stickyKey else { return }
        row.stickyKey = key
        let lane = theme.lane, textW = x1 - 5
        row.sticky.drawer = { ctx, rect in
            ctx.fill(rect, lane)
            ctx.setAlpha(alpha)
            ctx.fill(rect, color.base)
            ctx.clip(to: CGRect(x: 0, y: 0, width: min(rect.width, textW), height: rect.height))
            Text.draw(clip.label, x: 8, cy: hh / 2 + 0.5, font: f, color: RGBA(1, 1, 1, 0.95))
        }
        row.sticky.needsDisplay = true
    }

    override func drawFrame(_ time: Double) {
        placeLoop()
        let x = viewport.timeToX(time)
        playhead.place(x, visible: x >= -1 && x <= Double(playhead.bounds.width) + 1 && !player.tracks.isEmpty)
    }

    // MARK: header resizing

    private var dragStartWidth: CGFloat = 0
    private var dragRestore: CGFloat = 0
    private var dragCollapsed = false

    private func resizeDrag(_ phase: ResizerView.Phase, _ dx: CGFloat) {
        switch phase {
        case .began:
            dragStartWidth = headerWidth
            dragCollapsed = !showHeaders
            dragRestore = showHeaders ? headerWidthPreferred : headerWidthPreferred
        case .changed, .ended:
            let w = dragStartWidth + dx
            let under = collapsibleHeader && w < minHeaderWidth / 2
            if under != dragCollapsed {
                dragCollapsed = under
                if under { headerWidthPreferred = dragRestore }
                showHeaders = !under
                onHeaderToggle?(!under)
            }
            if !under {
                headerWidthPreferred = max(minHeaderWidth, min(maxHeaderWidth, w)).rounded()
                if phase == .ended, dx != 0 { onHeaderResize?(headerWidthPreferred) }
            }
        }
    }

    // MARK: clips

    func computeClips(_ track: MidiTrackData) -> [Clip] {
        guard clipMode != .none, !track.notes.isEmpty else { return [] }
        var spans: [(Double, Double)]
        if clipMode == .full {
            spans = [(0, player.duration)]
        } else {
            var first = Double.infinity, last = 0.0
            for n in track.notes {
                first = min(first, n.start)
                last = max(last, n.end)
            }
            if clipMode == .single {
                spans = [(first, last)]
            } else {
                spans = []
                var cur: (Double, Double)?
                for n in track.notes {
                    if var c = cur, n.start - c.1 < player.secondsPerBarAt(c.1) * clipGapBars {
                        c.1 = max(c.1, n.end)
                        cur = c
                    } else {
                        if let c = cur { spans.append(c) }
                        cur = (n.start, n.end)
                    }
                }
                if let c = cur { spans.append(c) }
            }
        }
        if snapClipsToBars && player.hasBars {
            spans = spans.map { (player.barStart($0.0), player.barEnd(max($0.0, $0.1 - 1e-4))) }
            var merged: [(Double, Double)] = []
            for sp in spans {
                if let prev = merged.last, sp.0 <= prev.1 + 1e-6 {
                    merged[merged.count - 1].1 = max(prev.1, sp.1)
                } else {
                    merged.append(sp)
                }
            }
            spans = merged
        }
        return spans.map { Clip(start: $0.0, end: $0.1, label: track.name) }
    }

    // MARK: drawing

    private func drawCorner(_ ctx: CGContext, _ rect: CGRect) {
        ctx.fill(rect, theme.panel)
        ctx.fill(CGRect(x: rect.width - 1, y: 0, width: 1, height: rect.height), theme.border)
        ctx.fill(CGRect(x: 0, y: rect.height - 1, width: rect.width, height: 1), theme.border)
        let title = cornerTitle ?? player.title
        let f = theme.font(weight: .semibold)
        Text.draw(Text.fit(title, f, rect.width - 24), x: 12, cy: rect.height / 2, font: f, color: theme.text)
    }

    /// Row separators and the area below the last row.
    private func drawRowsBackground(_ ctx: CGContext) {
        let w = rowsView.bounds.width
        ctx.fill(rowsView.bounds, theme.background)
        if rows.isEmpty {
            let hw = headerWidth
            let h: CGFloat = 96
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h), theme.lane)
            if hw > 0 {
                ctx.fill(CGRect(x: 0, y: 0, width: hw, height: h), theme.panel)
                ctx.fill(CGRect(x: hw - 1, y: 0, width: 1, height: h), theme.border)
                Text.draw("No tracks", x: hw / 2, cy: h / 2, font: theme.font(12 / 13), color: theme.textDim, align: .center)
            }
            Text.draw(emptyText, x: hw + (w - hw) / 2, cy: h / 2, font: theme.font(), color: theme.textDim, align: .center)
            ctx.fill(CGRect(x: 0, y: h, width: w, height: 1), theme.border)
            return
        }
        for i in rows.indices {
            ctx.fill(CGRect(x: 0, y: CGFloat(i + 1) * rowH - 1, width: w, height: 1), theme.border)
        }
    }

    /// One tile of a lane: grid, clips, notes. Clip labels sit at the clip start (`updateSticky` pins the rest).
    private func drawRow(_ row: Row, _ ctx: CGContext, _ vp: TimeFrame, _ size: CGSize) {
        let rect = CGRect(origin: .zero, size: size)
        let width = size.width, height = size.height
        let track = row.track
        let color = theme.colorOf(track)
        ctx.fill(rect, theme.lane)
        if showGrid { drawGrid(ctx, tileGrid(vp, width), theme, 0, height, gridDetail) }
        let inaudible = !player.isAudible(track.id)
        let selected = track.id == selectedId
        ctx.saveGState()
        if inaudible { ctx.setAlpha(theme.mutedOpacity) }
        let pad: CGFloat = 3
        let r = theme.radius
        if row.clips.isEmpty {
            drawNotes(ctx, vp, track, color, 0, width, pad, height - pad * 2)
        } else {
            for clip in row.clips {
                let x0 = CGFloat(vp.timeToX(clip.start)), x1 = CGFloat(vp.timeToX(clip.end))
                if x1 < -2 || x0 > width + 2 { continue }
                let cx = max(x0, -r - 2) + 1, cw = min(x1, width + r + 2) - cx - 1
                if cw <= 0 { continue }
                let y = pad, ch = height - pad * 2
                ctx.fillRoundRect(cx, y, cw, ch, r, theme.lane.mix(color.base, theme.clipTint))
                let hh: CGFloat = clipHeaderHeight > 0 && ch > clipHeaderHeight + 10 ? clipHeaderHeight : 0
                if hh > 0 {
                    ctx.beginPath()
                    ctx.addRoundRect(cx, y, cw, hh, (r, r, 0, 0))
                    ctx.setFill(color.base)
                    ctx.fillPath()
                    let f = theme.font(1.08, weight: .medium)
                    if cw > 24, !clip.label.isEmpty, hh >= f.pointSize + 2 {
                        ctx.saveGState()
                        ctx.clip(to: CGRect(x: cx, y: y, width: cw - 4, height: hh))
                        Text.draw(clip.label, x: x0 + 9, cy: y + hh / 2 + 0.5, font: f, color: RGBA(1, 1, 1, 0.95))
                        ctx.restoreGState()
                    }
                }
                ctx.saveGState()
                ctx.clip(to: CGRect(x: cx, y: y + hh, width: cw, height: ch - hh))
                drawNotes(ctx, vp, track, color, max(-4, x0), min(width + 4, x1), y + hh + 3, ch - hh - 6)
                ctx.restoreGState()
                if selected {
                    ctx.beginPath()
                    ctx.addRoundRect(cx + 0.75, y + 0.75, cw - 1.5, ch - 1.5, r)
                    ctx.setStroke(color.light)
                    ctx.setLineWidth(1.5)
                    ctx.strokePath()
                }
            }
        }
        ctx.restoreGState()
    }

    private func drawNotes(_ ctx: CGContext, _ vp: TimeFrame, _ track: MidiTrackData, _ color: TrackColor, _ x0: CGFloat, _ x1: CGFloat, _ y: CGFloat, _ h: CGFloat) {
        var (lo, hi) = track.pitchRange
        if hi - lo < minPitchSpan {
            let mid = Double(lo + hi) / 2
            lo = Int(floor(mid - Double(minPitchSpan) / 2))
            hi = lo + minPitchSpan
        }
        let rowsN = CGFloat(hi - lo + 1)
        let noteH = max(1.5, min(maxNoteHeight * rowH / laneHeight, (h / rowsN) * 0.8))
        let step = h / rowsN
        let t0 = vp.xToTime(Double(x0)), t1 = vp.xToTime(Double(x1))
        let notes = track.notes
        let dots = track.isDrum
        ctx.setFill(color.light)
        var i = firstVisibleNote(notes, t0, track.maxNoteLength)
        while i < notes.count {
            let n = notes[i]
            i += 1
            if n.start > t1 { break }
            if n.end < t0 { continue }
            let ny = y + CGFloat(hi - n.pitch) * step + (step - noteH) / 2
            if velocityOpacity { ctx.setFill(color.light.alpha(0.35 + 0.65 * CGFloat(n.velocity) / 127)) }
            let nx = CGFloat(vp.timeToX(n.start))
            if dots {
                let rad = max(1.4, min(2.6, noteH * 0.55, step * 0.5))
                ctx.fillEllipse(in: CGRect(x: nx, y: ny + noteH / 2 - rad, width: rad * 2, height: rad * 2))
            } else {
                let w = max(2, CGFloat(vp.timeToX(n.end)) - nx - 1)
                ctx.beginPath()
                ctx.addRoundRect(nx, ny, w, noteH, min(2, noteH / 2))
                ctx.fillPath()
            }
        }
    }
}

/// The track list's scroll view. With responsive scrolling, AppKit's default, it takes over a gesture at its first
/// vertical event, and the lanes, which scroll the time axis, don't get the rest of it.
final class RowsScrollView: NSScrollView {
    override class var isCompatibleWithResponsiveScrolling: Bool { false }
}

/// A flipped canvas used as a scroll view's document view.
final class FlippedView: CanvasView {}
