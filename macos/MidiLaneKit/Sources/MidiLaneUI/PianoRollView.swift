import AppKit
import MidiLaneCore

private let autoPadMin = 2
/// Packed drum rows: row height cap, and the note height inside taller rows.
private let packedRowMax: CGFloat = 48, packedNoteMax: CGFloat = 20
/// Text insets of the drum name list.
private let drumPadL: CGFloat = 10, drumPadR: CGFloat = 6
private let pedalLabels: [PedalType: String] = [.sustain: "Ped.", .sostenuto: "Sost.", .soft: "Soft"]
private let pedalNames: [PedalType: String] = [.sustain: "Sustain pedal", .sostenuto: "Sostenuto pedal", .soft: "Soft pedal"]

/// Piano roll: all MIDI tracks on one pitch grid, colored per track, keyboard on the left, legend or a track
/// sidebar, pedal strip. Port of `src/ui/pianoroll.ts` (fills its bounds vertically).
public final class PianoRollView: TimelineView {
    // options (web defaults)
    public var velocityOpacity = false { didSet { invalidate() } }
    /// Keyboard width; while only drum tracks are shown, the drum name list is fitted to its longest name (72–180).
    public var keyboardWidth: CGFloat = 64
    public var minNoteHeight: CGFloat = 5
    public var maxNoteHeight: CGFloat = 18
    /// Fixed row height (⌥ + wheel sets it); nil = fit.
    public var noteHeight: CGFloat?
    public var middleCOctave = 4
    public var highlightActive = true
    public var tooltips = true
    public var legendHoverDim: CGFloat = 0.2
    public var legendHoverDuration = 0.2
    public var noteRadius: CGFloat = 2
    /// Only the notes, for very small views: no ruler, keyboard or legend, and rows as thin as needed to show the
    /// whole pitch range. Default false.
    public var notesOnly = false { didSet { if notesOnly != oldValue { rebuild(); relayout() } } }
    /// Pedal strip below the notes (sustain / sostenuto / soft). Default false.
    public var showPedals = false { didSet { rebuild(); relayout() } }
    public var pedalHeight: CGFloat = 14
    /// Track sidebar left of the keyboard (headers with M / S / fader / pan). Default false.
    public var sidebar = false { didSet { rebuild(); relayout() } }
    public var sidebarWidthPreferred: CGFloat = 220 { didSet { relayout() } }
    public var minSidebarWidth: CGFloat = 120
    public var maxSidebarWidth: CGFloat = 480
    public var sidebarRowHeight: CGFloat = 72
    /// Your own view in the cell above the sidebar's track list; it fills the cell. Default nil (empty).
    public var sidebarCorner: NSView? { didSet { sbCorner.fill(with: sidebarCorner, replacing: oldValue) } }
    public var onSidebarToggle: ((Bool) -> Void)?
    /// The user dragged the sidebar to a width, or reset it (nil).
    public var onSidebarResize: ((CGFloat?) -> Void)?
    public var onPickColor: ((MidiTrackData, NSView, NSPoint) -> Void)?
    /// Show only these track ids (nil = all).
    public var trackFilter: [String]? { didSet { rebuild(); relayout() } }
    /// Track drawn on top (sidebar click); the others dim.
    public private(set) var focusTrackId: String?

    private var shown: [MidiTrackData] = []
    private var lo = 21, hi = 108
    private var rowH: CGFloat = 10
    /// Only drum tracks shown: the pitches in use, top to bottom, packed (a drum kit is a set of instruments, not a
    /// scale) and listed by name. nil = every pitch in lo…hi, with a piano keyboard.
    private(set) var packedRows: [Int]?
    private var packedIndex: [Int: Int] = [:]
    private var scrollY: CGFloat = 0
    private var bodyH: CGFloat = 0
    private var autoSpan: (Int, Int)?
    private var pedalTypes: [PedalType] = []
    private var hoveredId: String?
    private var topId: String?
    private var emph: [String: CGFloat] = [:]
    private var emphLast = 0.0
    /// A key just clicked, lit for a moment in the color of the track it sounds as.
    private var flashKey: (pitch: Int, until: Double, track: MidiTrackData?)?
    private var initialSidebarWidth: CGFloat = 220

    private let sbCorner = CanvasView()
    private let corner = CanvasView()
    private var ruler: TimelineSurface!
    private let sbScroll = NSScrollView()
    private let sbList = FlippedView()
    private var sbHeaders: [TrackHeaderView] = []
    private let keys = CanvasView()
    private let keysOverlay = CanvasView()
    private var notesView: TimelineSurface!
    /// Sounding notes (highlighted), moved with the viewport.
    let overlay = ChipLayer()
    private let legend: LegendView
    private let playhead = PlayheadLayer()
    private let resizer = ResizerView()
    private let tooltip = TooltipView()

    override public init(player: Player, viewport: Viewport, theme: Theme) {
        legend = LegendView(player: player, theme: theme)
        super.init(player: player, viewport: viewport, theme: theme)
        sbCorner.drawer = { [weak self] ctx, r in
            guard let self else { return }
            ctx.fill(r, self.theme.panel)
            ctx.fill(CGRect(x: r.width - 1, y: 0, width: 1, height: r.height), self.theme.border)
            ctx.fill(CGRect(x: 0, y: r.height - 1, width: r.width, height: 1), self.theme.border)
        }
        corner.drawer = { [weak self] ctx, r in
            guard let self else { return }
            ctx.fill(r, self.theme.panel)
            ctx.fill(CGRect(x: r.width - 1, y: 0, width: 1, height: r.height), self.theme.border)
            ctx.fill(CGRect(x: 0, y: r.height - 1, width: r.width, height: 1), self.theme.border)
        }
        ruler = TimelineSurface(host: self)
        ruler.useTiles { [weak self] ctx, frame, size in self?.drawRulerTile(ctx, frame, size) }
        setUpRuler(ruler)
        keys.drawer = { [weak self] ctx, _ in self?.drawKeys(ctx, active: nil, pedals: nil) }
        keysOverlay.drawer = { [weak self] ctx, _ in
            guard let self else { return }
            self.drawKeys(ctx, active: self.activeKeys, pedals: self.activePedalMap)
        }
        keysOverlay.passThrough = true
        notesView = TimelineSurface(host: self)
        notesView.useTiles { [weak self] ctx, frame, size in self?.drawNotesLayer(ctx, frame, size) }
        notesView.panY = { [weak self] dy in self?.scrollRows(dy) ?? false }
        notesView.onHover = { [weak self] p, _ in self?.hover(p) }
        sbScroll.drawsBackground = false
        sbScroll.hasVerticalScroller = true
        sbScroll.autohidesScrollers = true
        sbScroll.scrollerStyle = .overlay
        sbScroll.documentView = sbList
        legend.onHover = { [weak self] id in self?.highlightTrack(id) }
        legend.onPickColor = { [weak self] t, v, p in self?.onPickColor?(t, v, p) }
        resizer.onDrag = { [weak self] phase, dx in self?.resizeDrag(phase, dx) }
        resizer.onDoubleClick = { [weak self] in
            guard let self else { return }
            if self.sidebar {
                self.sidebarWidthPreferred = self.initialSidebarWidth
                self.onSidebarResize?(nil)
            } else {
                self.sidebar = true
                self.onSidebarToggle?(true)
            }
        }
        for v in [sbCorner, corner, ruler!, sbScroll, keys, keysOverlay, notesView!, overlay, legend, loopBand, playhead, resizer, tooltip] as [NSView] {
            addSubview(v)
        }
        let keyClick = KeyClickView()
        keyClick.onPress = { [weak self] y in self?.pressKey(y) }
        keys.addSubview(keyClick)
        keyClick.autoresizingMask = [.width, .height]
        rebuild()
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Effective sidebar width (0 = hidden).
    public var sidebarWidth: CGFloat {
        guard sidebar else { return 0 }
        let rw = bounds.width
        return rw > 0 ? min(sidebarWidthPreferred, max(80, rw * 0.4)).rounded() : sidebarWidthPreferred
    }

    private var kw: CGFloat {
        if notesOnly { return 0 }
        guard let rows = packedRows else { return keyboardWidth }
        let f = theme.font(0.9)
        let w = rows.map { Text.width(rowLabel($0), f) }.max() ?? 0
        return min(180, max(72, ceil(w) + drumPadL + drumPadR))
    }
    private var rowCount: Int { packedRows?.count ?? hi - lo + 1 }
    private func rowLabel(_ p: Int) -> String { gmDrumNames[p] ?? noteName(p, middleCOctave: middleCOctave) }
    private var pedalH: CGFloat { CGFloat(pedalTypes.count) * pedalHeight }

    private func rowOf(_ p: Int) -> Int {
        if packedRows != nil { return packedIndex[p] ?? -1 }
        return p < lo || p > hi ? -1 : hi - p
    }

    private func pitchToY(_ p: Int) -> CGFloat { CGFloat(packedRows != nil ? rowOf(p) : hi - p) * rowH - scrollY }

    private func yToPitch(_ y: CGFloat) -> Int {
        if y >= bodyH { return -1 }
        let r = Int(floor((y + scrollY) / rowH))
        if let rows = packedRows { return rows.indices.contains(r) ? rows[r] : -1 }
        return hi - r
    }

    // MARK: structure

    public func setFocusTrack(_ id: String?) {
        focusTrackId = id
        rebuild()
        invalidate()
    }

    override func rebuild() {
        let midi = trackFilter.map { ids in player.tracks.filter { ids.contains($0.id) } } ?? player.tracks
        let f = focusTrackId
        shown = f == nil ? midi : midi.filter { $0.id != f } + midi.filter { $0.id == f }
        computeRange()
        computePedals()
        legend.theme = theme
        legend.tracks = shown.sorted { $0.index < $1.index }
        legend.hotId = hoveredId
        renderSidebar()
        needsLayout = true
    }

    private var legendVisible: Bool { shown.count > 1 && !sidebar && !notesOnly }

    private func renderSidebar() {
        sbHeaders.forEach { $0.removeFromSuperview() }
        sbHeaders = []
        guard sidebar else { return }
        for t in shown.sorted(by: { $0.index < $1.index }) {
            let h = TrackHeaderView(track: t, player: player, theme: theme)
            h.selected = t.id == focusTrackId
            h.onSelect = { [weak self] in
                guard let self else { return }
                self.setFocusTrack(self.focusTrackId == t.id ? nil : t.id)
            }
            h.onPickColor = { [weak self] v, p in self?.onPickColor?(t, v, p) }
            h.onHover = { [weak self] inside in self?.highlightTrack(inside ? t.id : nil) }
            sbList.addSubview(h)
            sbHeaders.append(h)
        }
    }

    private func computePedals() {
        guard showPedals else { pedalTypes = []; return }
        var has = Set<PedalType>()
        for t in shown { for p in t.pedals { has.insert(p.type) } }
        pedalTypes = PedalType.allCases.filter { has.contains($0) }
    }

    private func computeRange() {
        autoSpan = nil
        packedRows = nil
        packedIndex = [:]
        if !shown.isEmpty, shown.allSatisfy(\.isDrum) {
            let rows = Set(shown.flatMap { $0.notes.map(\.pitch) }).sorted(by: >)
            if let top = rows.first, let bottom = rows.last {
                packedRows = rows
                packedIndex = Dictionary(uniqueKeysWithValues: rows.enumerated().map { ($1, $0) })
                (lo, hi) = (bottom, top)
                scrollY = 0
                return
            }
        }
        var l = 127, h = 0
        for t in shown where !t.notes.isEmpty {
            l = min(l, t.pitchRange.lo)
            h = max(h, t.pitchRange.hi)
        }
        if l > h { (l, h) = (48, 72) }
        autoSpan = (l, h)
        l -= autoPadMin
        h += autoPadMin
        if h - l < 24 {
            let mid = Int((Double(l + h) / 2).rounded())
            l = mid - 12
            h = mid + 12
        }
        lo = max(0, l)
        hi = min(127, h)
        scrollY = 0
    }

    /// keyPadding "auto": pad the note range until rows reach `maxNoteHeight`, filling the area.
    private func applyAutoPadding() {
        guard let (nlo, nhi) = autoSpan else { return }
        let rows = Int(ceil(bodyH / maxNoteHeight))
        let span = nhi - nlo + 1
        let extra = max(2 * autoPadMin, rows - span)
        var l = nlo - extra / 2
        var h = nhi + (extra + 1) / 2
        if l < 0 { (h, l) = (min(127, h - l), 0) }
        if h > 127 { (l, h) = (max(0, l - (h - 127)), 127) }
        lo = l
        hi = h
    }

    override func mixerChanged() {
        legend.needsDisplay = true
        sbHeaders.forEach { $0.needsDisplay = true }
        invalidate()
    }

    override func colorsChanged() {
        legend.needsDisplay = true
        sbHeaders.forEach { $0.needsDisplay = true }
        invalidate()
    }

    override func themeChanged() {
        legend.theme = theme
        tooltip.theme = theme
        sbHeaders.forEach { $0.theme = theme }
        playhead.line.color = theme.playhead
        resizer.accent = theme.accent
        [sbCorner, corner, keys].forEach { $0.needsDisplay = true }
        needsLayout = true
        invalidate()
    }

    override public func layout() {
        super.layout()
        let W = bounds.width, H = bounds.height
        let sw = sidebarWidth
        let rh = notesOnly ? 0 : rulerHeight
        let minNoteHeight = notesOnly ? 1 : self.minNoteHeight
        let kw = self.kw
        let w = max(0, W - sw - kw)
        viewport.reportWidth(self, Double(w))
        let legendH = legendVisible ? legend.height(for: W) : 0
        let ph = pedalH
        bodyH = max(0, H - rh - legendH - ph)
        applyAutoPadding()
        let fit = bodyH / CGFloat(max(1, rowCount))
        rowH = noteHeight ?? max(minNoteHeight, min(packedRows != nil ? packedRowMax : maxNoteHeight, fit))
        if noteHeight == nil, rowH > fit, fit >= minNoteHeight { rowH = fit }
        scrollY = min(scrollY, max(0, CGFloat(rowCount) * rowH - bodyH))
        sbCorner.isHidden = sw == 0
        sbScroll.isHidden = sw == 0
        sbCorner.frame = CGRect(x: 0, y: 0, width: sw, height: rh)
        corner.frame = CGRect(x: sw, y: 0, width: kw, height: rh)
        ruler.frame = CGRect(x: sw + kw, y: 0, width: w, height: rh)
        sbScroll.frame = CGRect(x: 0, y: rh, width: sw, height: bodyH + ph)
        var y: CGFloat = 0
        for h in sbHeaders {
            h.showMixer = sw >= 210
            h.frame = CGRect(x: 0, y: y, width: sw, height: sidebarRowHeight - 1)
            h.needsLayout = true
            y += sidebarRowHeight
        }
        sbList.frame = CGRect(x: 0, y: 0, width: sw, height: max(y, bodyH + ph))
        sbList.drawer = { [weak self] ctx, r in
            guard let self else { return }
            ctx.fill(r, self.theme.panel)
            for i in self.sbHeaders.indices {
                ctx.fill(CGRect(x: 0, y: CGFloat(i + 1) * self.sidebarRowHeight - 1, width: r.width, height: 1), self.theme.border)
            }
            ctx.fill(CGRect(x: r.width - 1, y: 0, width: 1, height: r.height), self.theme.border)
        }
        sbList.needsDisplay = true
        keys.frame = CGRect(x: sw, y: rh, width: kw, height: bodyH + ph)
        keysOverlay.frame = keys.frame
        notesView.frame = CGRect(x: sw + kw, y: rh, width: w, height: bodyH + ph)
        overlay.frame = CGRect(x: notesView.frame.minX, y: notesView.frame.minY, width: w, height: bodyH)
        legend.isHidden = !legendVisible
        legend.frame = CGRect(x: 0, y: H - legendH, width: W, height: legendH)
        legend.needsLayout = true
        playhead.frame = CGRect(x: sw + kw, y: 0, width: w, height: rh + bodyH + ph)
        playhead.line.color = theme.playhead
        loopBand.frame = playhead.frame
        loopBand.rulerHeight = rh
        resizer.accent = theme.accent
        resizer.edge = sw == 0
        resizer.isHidden = notesOnly
        resizer.frame = sw == 0 ? CGRect(x: 0, y: 0, width: 8, height: rh + bodyH + ph) : CGRect(x: sw - 4, y: 0, width: 7, height: rh + bodyH + ph)
        resizer.toolTip = sw == 0 ? "Drag to show the track sidebar" : "Drag to resize (double-click to reset)"
        keys.needsDisplay = true
        invalidate()
        drawFrame(lastTime)
    }

    override func invalidate() {
        place(ruler)
        place(notesView)
        ruler?.tiles?.invalidate()
        notesView?.tiles?.invalidate()
        keys.needsDisplay = true
        overlay.reset()
        keysOverlay.needsDisplay = true
        drawFrame(lastTime)
    }

    override func scrolled() {
        place(ruler)
        place(notesView)
        drawFrame(lastTime)
    }

    override func drawFrame(_ time: Double) {
        placeLoop()
        let x = viewport.timeToX(time)
        playhead.place(x, visible: x >= -1 && x <= Double(playhead.bounds.width) + 1 && !player.tracks.isEmpty)
        let keys = activeKeys, pedals = activePedalMap
        computeActive(time)
        if keys != activeKeys || pedals != activePedalMap { keysOverlay.needsDisplay = true }
        syncActiveNotes(time)
    }

    private func scrollRows(_ dy: CGFloat) -> Bool {
        let maxScroll = max(0, CGFloat(rowCount) * rowH - bodyH)
        guard maxScroll > 0 else { return false }
        let next = max(0, min(maxScroll, scrollY + dy))
        if next == scrollY { return false }
        scrollY = next
        invalidate()
        return true
    }

    override func zoomRows(_ dy: Double) {
        noteHeight = max(3, min(40, rowH * CGFloat(exp(dy * 0.003))))
        relayout()
    }

    /// Scroll so `pitch` is centred.
    public func centerPitch(_ pitch: Int) {
        let r = rowOf(pitch)
        guard r >= 0 else { return }
        let maxScroll = max(0, CGFloat(rowCount) * rowH - bodyH)
        scrollY = max(0, min(maxScroll, CGFloat(r) * rowH - bodyH / 2))
        invalidate()
    }

    // MARK: sidebar resizing

    private var dragStartWidth: CGFloat = 0
    private var dragRestore: CGFloat = 0
    private var dragCollapsed = false

    private func resizeDrag(_ phase: ResizerView.Phase, _ dx: CGFloat) {
        switch phase {
        case .began:
            dragStartWidth = sidebarWidth
            dragCollapsed = !sidebar
            dragRestore = sidebarWidthPreferred
        case .changed, .ended:
            let w = dragStartWidth + dx
            let under = w < minSidebarWidth / 2
            if under != dragCollapsed {
                dragCollapsed = under
                if under { sidebarWidthPreferred = dragRestore } // not the narrow width it passed on the way
                sidebar = !under
                onSidebarToggle?(!under)
            }
            if !under {
                sidebarWidthPreferred = max(minSidebarWidth, min(maxSidebarWidth, w)).rounded()
                if phase == .ended, dx != 0 { onSidebarResize?(sidebarWidthPreferred) }
            }
        }
    }

    // MARK: emphasis (legend / sidebar hover)

    /// Emphasize one track (others fade to `legendHoverDim`), or nil to clear.
    public func highlightTrack(_ id: String?) {
        guard hoveredId != id else { return }
        hoveredId = id
        if id != nil { topId = id }
        legend.hotId = id
        invalidate()
    }

    private var drawOrder: [MidiTrackData] {
        guard let h = topId, shown.contains(where: { $0.id == h }) else { return shown }
        return shown.filter { $0.id != h } + shown.filter { $0.id == h }
    }

    private func emphTarget(_ t: MidiTrackData) -> CGFloat {
        if let h = hoveredId { return h == t.id ? 1 : legendHoverDim }
        if shown.count < 2 { return 1 }
        if let f = focusTrackId, f != t.id { return 0.45 }
        return 1
    }

    private func stepEmphasis() {
        let t = now()
        let dt = emphLast > 0 ? t - emphLast : 1.0 / 60
        let k = legendHoverDuration > 0 ? CGFloat(1 - exp(-3 * dt / legendHoverDuration)) : 1
        var moving = false
        for tr in shown {
            let target = emphTarget(tr)
            var next = emph[tr.id].map { $0 + (target - $0) * k } ?? target
            if abs(target - next) < 0.004 { next = target } else { moving = true }
            emph[tr.id] = next
        }
        if moving {
            emphLast = t
            FrameClock.shared.once { [weak self] in self?.invalidate() }
        } else {
            emphLast = 0
            if hoveredId == nil { topId = nil }
        }
    }

    // MARK: drawing

    /// One tile of the note area: rows, grid, notes, pedals.
    private func drawNotesLayer(_ ctx: CGContext, _ frame: TimeFrame, _ size: CGSize) {
        let width = size.width
        let height = bodyH
        ctx.fill(CGRect(origin: .zero, size: size), theme.lane)
        for (i, p) in (packedRows ?? []).enumerated() {
            let y = pitchToY(p)
            if y > height || y + rowH < 0 { continue }
            ctx.fill(CGRect(x: 0, y: y, width: width, height: rowH), i % 2 == 1 ? theme.laneAlt : theme.lane)
            ctx.fill(CGRect(x: 0, y: (y + rowH).rounded() - 0.5, width: width, height: 1), theme.gridBeat)
        }
        for p in stride(from: hi, through: lo, by: -1) where packedRows == nil {
            let y = pitchToY(p)
            if y > height || y + rowH < 0 { continue }
            ctx.fill(CGRect(x: 0, y: y, width: width, height: rowH), isBlackKey(p) ? theme.laneAlt : theme.lane)
            if p % 12 == 0 || p % 12 == 5 {
                ctx.fill(CGRect(x: 0, y: (y + rowH).rounded() - 0.5, width: width, height: 1), p % 12 == 0 ? theme.gridBar : theme.gridBeat)
            }
        }
        let ph = pedalH
        if ph > 0 { ctx.fill(CGRect(x: 0, y: height, width: width, height: ph), theme.panel) }
        if showGrid { drawGrid(ctx, tileGrid(frame, width), theme, 0, height + ph, gridDetail) }
        stepEmphasis()
        ctx.saveGState()
        ctx.clip(to: CGRect(x: 0, y: 0, width: width, height: height))
        for t in drawOrder { drawTrackNotes(ctx, t, frame, width) }
        ctx.restoreGState()
        if ph > 0 { drawPedals(ctx, frame, width, height) }
    }

    private func drawTrackNotes(_ ctx: CGContext, _ t: MidiTrackData, _ vp: TimeFrame, _ width: CGFloat) {
        let c = theme.colorOf(t)
        let inaudible = !player.isAudible(t.id)
        let slop = 3 / vp.pps
        let t0 = vp.start - slop, t1 = vp.xToTime(Double(width)) + slop
        let notes = t.notes
        let nh = noteBarHeight
        let rad = min(noteRadius, nh / 2)
        let baseAlpha = inaudible ? theme.mutedOpacity : 1
        let e = emph[t.id] ?? emphTarget(t)
        var i = firstVisibleNote(notes, t0, t.maxNoteLength)
        while i < notes.count {
            let n = notes[i]
            i += 1
            if n.start > t1 { break }
            if n.end < t0 || rowOf(n.pitch) < 0 { continue }
            let y = pitchToY(n.pitch) + (rowH - nh) / 2
            if y > bodyH || y + nh < 0 { continue }
            let x = CGFloat(vp.timeToX(n.start))
            let w = max(2, CGFloat(vp.timeToX(n.end)) - x)
            let a = baseAlpha * (velocityOpacity ? 0.3 + 0.7 * CGFloat(n.velocity) / 127 : 1) * e
            if t.isDrum {
                let r = drumDotRadius(nh, vp.pps)
                ctx.setFill(c.light.alpha(a))
                ctx.fillEllipse(in: CGRect(x: x - r, y: y + nh / 2 - r, width: r * 2, height: r * 2))
                continue
            }
            let ww = w - 0.5
            ctx.fillRoundRect(x, y, ww, nh, rad, c.light.alpha(a))
        }
    }

    /// Notes fill their row, except in tall packed rows: there they stay note-sized, centered.
    private var noteBarHeight: CGFloat {
        min(packedRows != nil && noteHeight == nil ? packedNoteMax : .infinity, max(2, rowH - (rowH > 6 ? 2 : 1)))
    }

    /// A drum hit is a dot centered on its onset, at most 12 px across, shrinking as you zoom out so dense hi-hats stay apart.
    private func drumDotRadius(_ nh: CGFloat, _ pps: Double) -> CGFloat {
        max(1.5, min(max(1.5, min(6, CGFloat(pps) * 0.04)), nh / 2))
    }

    /// Sounding notes as chips over the tiles (glow + lighter fill); only moved while they sound.
    private func syncActiveNotes(_ time: Double) {
        guard highlightActive, player.isPlaying else { overlay.sync([]); return }
        let vp = viewport
        let nh = noteBarHeight
        let rad = min(noteRadius, nh / 2)
        let pad: CGFloat = 6
        var list: [ChipLayer.Chip] = []
        for (ti, t) in drawOrder.enumerated() where player.isAudible(t.id) {
            let c = theme.colorOf(t)
            let e = emph[t.id] ?? emphTarget(t)
            let notes = t.notes
            var i = firstVisibleNote(notes, time, t.maxNoteLength)
            while i < notes.count, notes[i].start <= time {
                let n = notes[i]
                i += 1
                guard n.end > time, rowOf(n.pitch) >= 0 else { continue }
                let y = pitchToY(n.pitch) + (rowH - nh) / 2
                if y > bodyH || y + nh < 0 { continue }
                let x = CGFloat(vp.timeToX(n.start))
                let w = max(2, CGFloat(vp.timeToX(n.end)) - x)
                let dot = t.isDrum ? drumDotRadius(nh, vp.pxPerSecond) : nil
                // a dot's box is its circle: centered on the onset
                let box = dot.map { CGRect(x: x - $0, y: y + nh / 2 - $0, width: $0 * 2, height: $0 * 2) } ?? CGRect(x: x, y: y, width: w - 0.5, height: nh)
                let rad = dot ?? rad
                var h = Hasher()
                h.combine(c.light.r); h.combine(c.light.g); h.combine(c.light.b); h.combine(e)
                list.append(.init(key: ti << 24 | (i - 1), rect: box.insetBy(dx: -pad, dy: -pad),
                                  style: h.finalize()) { ctx, _ in
                    ctx.setShadow(offset: .zero, blur: 4, color: c.light.alpha(0.6).cg)
                    ctx.setAlpha(e)
                    ctx.fillRoundRect(pad, pad, box.width, box.height, rad, c.light.mix(.white, 0.55))
                })
            }
        }
        overlay.sync(list)
    }

    private func visiblePedals(_ t: MidiTrackData, _ t0: Double, _ t1: Double) -> [(Pedal, Int)] {
        var out: [(Pedal, Int)] = []
        for p in t.pedals {
            if p.start > t1 { break }
            if p.end < t0 { continue }
            if let row = pedalTypes.firstIndex(of: p.type) { out.append((p, row)) }
        }
        return out
    }

    private func drawPedals(_ ctx: CGContext, _ vp: TimeFrame, _ width: CGFloat, _ top: CGFloat) {
        let rh = pedalHeight
        ctx.fill(CGRect(x: 0, y: top, width: width, height: 1), theme.border)
        let t0 = vp.start - 3 / vp.pps, t1 = vp.xToTime(Double(width)) + 3 / vp.pps
        let bh = max(2, rh - 5)
        for t in drawOrder {
            let c = theme.colorOf(t)
            let dim = player.isAudible(t.id) ? 1 : theme.mutedOpacity
            let e = emph[t.id] ?? emphTarget(t)
            for (p, row) in visiblePedals(t, t0, t1) {
                let x = CGFloat(vp.timeToX(p.start))
                let w = max(2, CGFloat(vp.timeToX(p.end)) - x)
                ctx.fillRoundRect(x, top + CGFloat(row) * rh + 3, w, bh, min(2, bh / 2), c.light.alpha(0.7 * dim * e))
            }
        }
    }

    private func activePedals(_ time: Double) -> [PedalType: RGBA] {
        var out: [PedalType: RGBA] = [:]
        for t in drawOrder where player.isAudible(t.id) {
            for (p, _) in visiblePedals(t, time, time) where p.start <= time && p.end > time { out[p.type] = theme.colorOf(t).light }
        }
        return out
    }

    /// Per-frame: sounding notes highlighted (computed with the keys overlay).
    private var activeKeys: [Int: RGBA] = [:]
    private var activePedalMap: [PedalType: RGBA] = [:]

    private func computeActive(_ time: Double) {
        activeKeys = [:]
        activePedalMap = [:]
        let running = player.isPlaying
        if highlightActive && running {
            if pedalH > 0 { activePedalMap = activePedals(time) }
            for t in drawOrder where player.isAudible(t.id) {
                let c = theme.colorOf(t).light
                let notes = t.notes
                var i = firstVisibleNote(notes, time, t.maxNoteLength)
                while i < notes.count, notes[i].start <= time {
                    if notes[i].end > time { activeKeys[notes[i].pitch] = c }
                    i += 1
                }
            }
        }
        if let f = flashKey, now() < f.until { activeKeys[f.pitch] = f.track.map { theme.colorOf($0).light } ?? theme.keyActive }
    }

    private func drawKeys(_ ctx: CGContext, active: [Int: RGBA]?, pedals: [PedalType: RGBA]?) {
        let width = kw
        let height = bodyH
        if pedalH > 0 { drawPedalLabels(ctx, width, height, active: active == nil ? nil : (pedals ?? [:])) }
        if let active, active.isEmpty { return }
        ctx.saveGState()
        ctx.clip(to: CGRect(x: 0, y: 0, width: width, height: height))
        if let rows = packedRows { drawDrumList(ctx, rows, width, height, active) } else {
            drawKeyPiano(ctx, width, height, active)
            if active == nil { drawKeyLabels(ctx, width, height) }
        }
        ctx.restoreGState()
        if active == nil { ctx.fill(CGRect(x: width - 1, y: 0, width: 1, height: height + pedalH), theme.border) }
    }

    private func drawPedalLabels(_ ctx: CGContext, _ width: CGFloat, _ top: CGFloat, active: [PedalType: RGBA]?) {
        let rh = pedalHeight
        if active == nil {
            ctx.fill(CGRect(x: 0, y: top, width: width, height: pedalH), theme.panel)
            ctx.fill(CGRect(x: 0, y: top, width: width, height: 1), theme.border)
        }
        let f = theme.font(max(8, min(11, rh * 0.75)) / theme.fontSize)
        for (i, ty) in pedalTypes.enumerated() {
            let y = top + CGFloat(i) * rh
            let on = active?[ty]
            if active != nil && on == nil { continue }
            if let on { ctx.fill(CGRect(x: 0, y: y + 1, width: width - 1, height: rh - 1), on.alpha(0.85)) }
            if rh < 8 { continue }
            Text.draw(Text.fit(pedalLabels[ty]!, f, width - 10), x: width - 5, cy: y + rh / 2 + 0.5, font: f,
                      color: on != nil ? RGBA(hex: "#111111") : theme.textDim, align: .right)
        }
    }

    private func blackKeyWidth(_ width: CGFloat) -> CGFloat { min(width * 0.62, 40).rounded() }

    /// C–E share the 5 rows from C to E (3 keys), F–B the 7 rows from F to B (4 keys).
    private func whiteKeySpan(_ p: Int) -> (CGFloat, CGFloat) {
        let pc = p % 12
        let octBottom = pitchToY(p - pc) + rowH
        let (start, rows, n, idx): (CGFloat, CGFloat, CGFloat, CGFloat) = pc < 5
            ? (0, 5, 3, CGFloat([0, 2, 4].firstIndex(of: pc) ?? 0))
            : (5, 7, 4, CGFloat([5, 7, 9, 11].firstIndex(of: pc) ?? 0))
        let kh = rows / n * rowH
        let bottom = octBottom - start * rowH - idx * kh
        return (bottom - kh, bottom)
    }

    private func drawKeyPiano(_ ctx: CGContext, _ width: CGFloat, _ height: CGFloat, _ active: [Int: RGBA]?) {
        let blackW = blackKeyWidth(width)
        func visible(_ top: CGFloat, _ bottom: CGFloat) -> Bool { bottom >= 0 && top <= height }
        if active == nil { ctx.fill(CGRect(x: 0, y: 0, width: width, height: height), theme.keyWhite) }
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let shade = CGGradient(colorsSpace: space, colors: [RGBA(0, 0, 0, 0.10).cg, RGBA(0, 0, 0, 0).cg] as CFArray, locations: [0, 0.25])!
        for p in (lo - 1)...(hi + 1) where p >= 0 && p <= 127 && !isBlackKey(p) {
            let (top, bottom) = whiteKeySpan(p)
            if !visible(top, bottom) { continue }
            if let active {
                guard let act = active[p] else { continue }
                ctx.fill(CGRect(x: 0, y: top, width: width, height: bottom - top), act.alpha(0.85))
            } else {
                ctx.saveGState()
                ctx.clip(to: CGRect(x: 0, y: top, width: width, height: bottom - top))
                ctx.drawLinearGradient(shade, start: .zero, end: CGPoint(x: width, y: 0), options: [])
                ctx.restoreGState()
                ctx.fill(CGRect(x: 0, y: bottom.rounded() - 0.5, width: width, height: 1), RGBA(0, 0, 0, 0.28))
            }
        }
        for p in lo...hi where isBlackKey(p) {
            let y = pitchToY(p)
            if !visible(y, y + rowH) { continue }
            let act = active?[p]
            if let active, act == nil, active[p - 1] == nil, active[p + 1] == nil { continue }
            ctx.beginPath()
            ctx.addRoundRect(0, y, blackW, rowH, (0, 3, 3, 0))
            ctx.setFill(theme.keyBlack)
            ctx.fillPath()
            if let act {
                ctx.beginPath()
                ctx.addRoundRect(0, y, blackW, rowH, (0, 3, 3, 0))
                ctx.setFill(act.alpha(0.85))
                ctx.fillPath()
            } else if rowH >= 6 {
                ctx.fill(CGRect(x: 1, y: y + 1, width: blackW - 4, height: max(1, rowH * 0.18)), RGBA(1, 1, 1, 0.12))
            }
        }
    }

    /// Drum names on zebra rows matching the note grid, no keys. A hit tints its row and lights a bar at the grid edge.
    private func drawDrumList(_ ctx: CGContext, _ rows: [Int], _ width: CGFloat, _ height: CGFloat, _ active: [Int: RGBA]?) {
        if active == nil { ctx.fill(CGRect(x: 0, y: 0, width: width, height: height), theme.panel) }
        let small = theme.font(0.9)
        let f = rowH * 0.8 < small.pointSize ? NSFont.systemFont(ofSize: max(9, floor(rowH * 0.8))) : small
        for (i, p) in rows.enumerated() {
            let y = pitchToY(p)
            if y > height || y + rowH < 0 { continue }
            if let active {
                guard let act = active[p] else { continue }
                ctx.fill(CGRect(x: 0, y: y, width: width - 1, height: rowH), act.alpha(0.22))
                ctx.fill(CGRect(x: width - 4, y: y + 1, width: 3, height: max(1, rowH - 2)), act)
                continue
            }
            if i % 2 == 1 { ctx.fill(CGRect(x: 0, y: y, width: width, height: rowH), theme.text.alpha(0.035)) }
            ctx.fill(CGRect(x: 0, y: (y + rowH).rounded() - 0.5, width: width, height: 1), theme.border)
            if rowH >= 7 {
                Text.draw(Text.fit(rowLabel(p), f, width - drumPadL - drumPadR), x: drumPadL, cy: y + rowH / 2 + 0.5, font: f, color: theme.text)
            }
        }
    }

    private func drawKeyLabels(_ ctx: CGContext, _ width: CGFloat, _ height: CGFloat) {
        guard rowH >= 7 else { return }
        let f = NSFont.systemFont(ofSize: max(9, min(13, rowH * 0.9)))
        for p in stride(from: hi, through: lo, by: -1) where p % 12 == 0 {
            let y = pitchToY(p)
            if y > height || y + rowH < 0 { continue }
            Text.draw(Text.fit(noteName(p, middleCOctave: middleCOctave), f, width - 10), x: width - 5, cy: y + rowH / 2 + 0.5, font: f,
                      color: theme.keyWhite.mix(theme.keyBlack, 0.85), align: .right)
        }
    }

    // MARK: interaction

    private func pressKey(_ y: CGFloat) {
        let pitch = yToPitch(y)
        guard pitch >= 0, pitch <= 127 else { return }
        // the focused track's instrument (when it is shown, else the first shown one)
        let track = shown.first { $0.id == focusTrackId } ?? shown.first
        player.previewNote(pitch, trackId: track?.id)
        flashKey = (pitch, now() + 0.25, track)
        drawFrame(player.currentTime)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.26) { [weak self] in
            guard let self else { return }
            self.drawFrame(self.player.currentTime)
        }
    }

    private func hover(_ p: CGPoint?) {
        guard tooltips, let p else { tooltip.hide(); return }
        let time = viewport.xToTime(Double(p.x))
        let slop = 3 / viewport.pxPerSecond
        let at = convert(p, from: notesView)
        if p.y >= bodyH {
            let row = Int((p.y - bodyH) / pedalHeight)
            guard row < pedalTypes.count else { tooltip.hide(); return }
            let type = pedalTypes[row]
            for t in shown.reversed() {
                for pd in t.pedals {
                    if pd.start > time + slop { break }
                    if pd.type == type && pd.end + slop >= time {
                        tooltip.show([[(pedalNames[pd.type]!, true, false), ("  " + t.name, false, true)],
                                      [(timeAndBar(pd.start) + " · \(Int(((pd.end - pd.start) * 1000).rounded())) ms", false, false)]],
                                     near: at, in: bounds)
                        return
                    }
                }
            }
            tooltip.hide()
            return
        }
        let pitch = yToPitch(p.y)
        for t in shown.reversed() {
            let notes = t.notes
            var i = firstVisibleNote(notes, time - slop, t.maxNoteLength)
            while i < notes.count, notes[i].start <= time + slop {
                let n = notes[i]
                i += 1
                guard n.pitch == pitch, n.end + slop >= time else { continue }
                let name = t.isDrum ? (gmDrumNames[n.pitch] ?? noteName(n.pitch, middleCOctave: middleCOctave)) : noteName(n.pitch, middleCOctave: middleCOctave)
                tooltip.show([[(name, true, false), (" · \(n.pitch)  ", false, false), (t.name, false, true)],
                              [("vel \(n.velocity) · " + timeAndBar(n.start) + " · \(Int(((n.end - n.start) * 1000).rounded())) ms", false, false)]],
                             near: at, in: bounds)
                return
            }
        }
        tooltip.hide()
    }

    private func timeAndBar(_ t: Double) -> String {
        let pos = player.positionAt(t)
        return formatTime(t) + (player.hasBars && pos.bar > 0 ? " (bar \(pos.bar).\(pos.beat))" : "")
    }
}

/// Click target on the keyboard (key audition).
final class KeyClickView: NSView {
    var onPress: ((CGFloat) -> Void)?
    override var isFlipped: Bool { true }
    override func mouseDown(with e: NSEvent) { onPress?(convert(e.locationInWindow, from: nil).y) }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}
