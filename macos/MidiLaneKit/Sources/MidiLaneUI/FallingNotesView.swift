import AppKit
import MidiLaneCore

/// Visible keys of the falling-notes keyboard.
public enum KeyRange: Equatable, Sendable {
    /// The notes' range widened to whole octaves (C to C, at least 3 octaves). Drums count only when there is nothing else.
    case auto
    /// The 88 piano keys (A0–C8).
    case full
    case range(Int, Int)
}

/// Falling-notes view (Synthesia style): keyboard at the bottom, notes fall onto it. Port of
/// `src/ui/fallingnotes.ts`. Time runs vertically and ignores the shared viewport's zoom: wheel scrubs,
/// ⌘ + wheel or pinch changes the fall speed (`lookahead`).
public final class FallingNotesView: TimelineView {
    /// Seconds visible above the keyboard. Default 3.
    public var lookahead = 3.0 {
        didSet {
            if gliding { return drawFrame(lastTime) }
            glide = nil
            invalidate()
        }
    }
    /// A running zoom animation: where it ends, and the lookahead a few frames from now.
    private var glide: (to: Double, ahead: Double, sub: Subscription)?
    /// `lookahead` is being set by the animation.
    private var gliding = false
    public var keyRange = KeyRange.auto { didSet { rebuild(); relayout() } }
    /// Keyboard height; nil = auto (from the white-key width, 56–130 px).
    public var keyboardHeight: CGFloat?
    public var middleCOctave = 4
    public var highlightActive = true
    public var hitGlow = true
    public var velocityOpacity = false { didSet { invalidate() } }
    public var noteRadius: CGFloat = 4
    public var noteOutline = true
    public var hideDrums = false { didSet { rebuild(); relayout() } }
    public var showRulerLabels = true
    public var onPickColor: ((MidiTrackData, NSView, NSPoint) -> Void)?

    private var shown: [MidiTrackData] = []
    private(set) var lo = 48, hi = 84
    private var whiteW: CGFloat = 10
    private var blackW: CGFloat = 6
    private var keyX = [CGFloat](repeating: 0, count: 128)
    private var keyW = [CGFloat](repeating: 0, count: 128)
    private var areaH: CGFloat = 0
    private var kbH: CGFloat = 0
    /// A key just clicked, lit for a moment in the color of the track it sounds as.
    private var flashKey: (pitch: Int, until: Double, track: MidiTrackData?)?
    private var active: [Int: RGBA] = [:]

    private let bg = CanvasView()
    private var notesView: FallSurface!
    /// Notes + grid, drawn once per tile and moved as time advances.
    let tiles = TileStrip(axis: .verticalUp)
    /// Sounding notes (lighter), moved with the tiles.
    let chips = ChipLayer()
    /// Hit glow above the keyboard + the line where notes land; redrawn when the sounding keys change.
    private let glow = CanvasView()
    private let keys = CanvasView()
    private let keysOverlay = CanvasView()
    private let legend: LegendView

    override public init(player: Player, viewport: Viewport, theme: Theme) {
        legend = LegendView(player: player, theme: theme)
        super.init(player: player, viewport: viewport, theme: theme)
        bg.drawer = { [weak self] ctx, r in self?.drawBackground(ctx, r) }
        notesView = FallSurface(host: self)
        tiles.drawTile = { [weak self] ctx, frame, size in self?.drawNotes(ctx, frame, size) }
        glow.drawer = { [weak self] ctx, r in self?.drawGlow(ctx, r) }
        glow.passThrough = true
        for v in [tiles, loopBand, chips, glow] as [NSView] { notesView.addSubview(v) }
        keys.drawer = { [weak self] ctx, r in self?.drawKeys(ctx, r, active: nil) }
        keysOverlay.drawer = { [weak self] ctx, r in
            guard let self else { return }
            self.drawKeys(ctx, r, active: self.shownKeys)
        }
        keysOverlay.passThrough = true
        legend.onPickColor = { [weak self] t, v, p in self?.onPickColor?(t, v, p) }
        let keyClick = KeyClickView()
        keyClick.onPress = { [weak self] _ in self?.pressKey() }
        keys.addSubview(keyClick)
        keyClick.autoresizingMask = [.width, .height]
        for v in [bg, notesView!, keys, keysOverlay, legend] as [NSView] { addSubview(v) }
        rebuild()
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Multiply the fall speed (> 1 = fewer seconds visible).
    public func zoom(_ factor: Double, animate: Bool = false) {
        setLookahead((animate ? glide?.to : nil) ?? lookahead, dividedBy: factor, animate: animate)
    }

    /// Back to the default fall speed.
    public func resetZoom(animate: Bool = false) { setLookahead(3, dividedBy: 1, animate: animate) }

    private func setLookahead(_ base: Double, dividedBy factor: Double, animate: Bool) {
        let to = max(0.5, min(30, base / factor)), length = viewport.zoomAnimation
        guard animate, length > 0, window != nil else { return lookahead = to }
        if to == glide?.to ?? lookahead { return }
        let from = lookahead, t0 = now()
        func value(at t: Double) -> Double {
            let k = min(1, (t - t0) / length)
            return k >= 1 ? to : from * pow(to / from, Viewport.ease(k))
        }
        let sub = FrameClock.shared.add { [weak self] in
            guard let self else { return }
            let t = now()
            self.glide?.ahead = value(at: t + Viewport.glideLead)
            self.gliding = true
            self.lookahead = value(at: t)
            self.gliding = false
            if t - t0 >= length { self.glide = nil }
        }
        glide = (to, from, sub)
    }

    override func rebuild() {
        shown = hideDrums ? player.tracks.filter { !$0.isDrum } : player.tracks
        computeRange()
        legend.theme = theme
        legend.tracks = shown
        needsLayout = true
    }

    private func computeRange() {
        var l: Int, h: Int
        switch keyRange {
        case .full: (l, h) = (21, 108)
        case let .range(a, b): (l, h) = (a, b)
        case .auto:
            l = 127
            h = 0
            let withNotes = shown.filter { !$0.notes.isEmpty }, melodic = withNotes.filter { !$0.isDrum }
            for t in melodic.isEmpty ? withNotes : melodic {
                l = min(l, t.pitchRange.lo)
                h = max(h, t.pitchRange.hi)
            }
            if l > h { (l, h) = (48, 84) }
            l = Int(floor(Double(l) / 12)) * 12
            h = Int(ceil(Double(h + 1) / 12)) * 12
            var up = true
            while h - l < 36 {
                if (up && h <= 115) || l < 12 { h += 12 } else { l -= 12 }
                up.toggle()
            }
        }
        l = max(0, min(127, l))
        h = max(l, min(127, h))
        if isBlackKey(l) { l -= 1 }
        if isBlackKey(h) { h += 1 }
        lo = l
        hi = h
    }

    override func mixerChanged() {
        legend.needsDisplay = true
        invalidate()
    }

    override func colorsChanged() {
        legend.needsDisplay = true
        invalidate()
    }

    override func themeChanged() {
        legend.theme = theme
        needsLayout = true
        invalidate()
    }

    private var legendVisible: Bool { shown.count > 1 }

    override public func layout() {
        super.layout()
        let w = bounds.width
        let legendH = legendVisible ? legend.height(for: w) : 0
        let total = max(0, bounds.height - legendH)
        var whites = 0
        for p in lo...hi where !isBlackKey(p) { whites += 1 }
        whiteW = w / CGFloat(max(1, whites))
        blackW = whiteW * 0.62
        kbH = min(total * 0.4, keyboardHeight ?? max(56, min(130, whiteW * 5))).rounded()
        areaH = max(0, total - kbH)
        var wi: CGFloat = 0
        for p in lo...hi {
            if isBlackKey(p) {
                keyX[p] = wi * whiteW - blackW / 2
                keyW[p] = blackW
            } else {
                keyX[p] = wi * whiteW
                keyW[p] = whiteW
                wi += 1
            }
        }
        bg.frame = CGRect(x: 0, y: 0, width: w, height: areaH)
        notesView.frame = bg.frame
        tiles.frame = notesView.bounds
        loopBand.frame = notesView.bounds
        chips.frame = notesView.bounds
        let gh = min(areaH, glowRadius + 2)
        glow.frame = CGRect(x: 0, y: areaH - gh, width: w, height: gh)
        keys.frame = CGRect(x: 0, y: areaH, width: w, height: kbH)
        keysOverlay.frame = keys.frame
        legend.isHidden = !legendVisible
        legend.frame = CGRect(x: 0, y: total, width: w, height: legendH)
        legend.needsLayout = true
        invalidate()
    }

    override func invalidate() {
        bg.needsDisplay = true
        keys.needsDisplay = true
        keysOverlay.needsDisplay = true
        glow.needsDisplay = true
        tiles.invalidate()
        chips.reset()
        drawFrame(lastTime)
    }

    override func handleTime(_ t: Double) {
        lastTime = t
        drawFrame(t)
    }

    override func placeLoop() {
        guard let l = shownLoop, areaH > 0, lookahead > 0 else { return loopBand.isHidden = true }
        loopBand.accent = theme.accent
        func y(_ t: Double) -> Double { Double(areaH) - (t - lastTime) * Double(areaH) / lookahead }
        loopBand.place(y: y(l.start), l.end.map(y))
    }

    private var glowRadius: CGFloat { max(whiteW * 1.6, 18) }

    /// Per frame: move the tiles, sync the sounding-note chips; redraw the keys / glow only when the sounding keys change.
    override func drawFrame(_ time: Double) {
        guard notesView != nil, areaH > 0, lookahead > 0 else { return }
        let height = areaH
        let pps = Double(height) / lookahead
        tiles.place(start: time, pps: pps, ahead: glide.map {
            ZoomGlide(start: time, pps: Double(height) / $0.ahead, endPps: Double(height) / $0.to)
        })
        placeLoop()
        func yOf(_ t: Double) -> CGFloat { height - CGFloat((t - time) * pps) }
        var next: [Int: RGBA] = [:]
        var list: [ChipLayer.Chip] = []
        let showActive = highlightActive && (player.isPlaying || time > 0)
        if showActive {
            for (ti, t) in shown.enumerated() where player.isAudible(t.id) {
                let color = noteColor(theme.colorOf(t))
                let notes = t.notes
                var i = firstVisibleNote(notes, time, t.maxNoteLength)
                while i < notes.count, notes[i].start <= time {
                    let n = notes[i]
                    i += 1
                    guard n.end > time, n.pitch >= lo, n.pitch <= hi else { continue }
                    next[n.pitch] = color
                    let black = isBlackKey(n.pitch)
                    let kx = keyX[n.pitch], kw = keyW[n.pitch]
                    let inset = black ? 0.5 : max(1, kw * 0.08)
                    let w = kw - inset * 2
                    let top = yOf(n.end), bottom = yOf(n.start)
                    let hgt = max(3, bottom - top)
                    let a = velocityOpacity ? 0.3 + 0.7 * CGFloat(n.velocity) / 127 : 1
                    let fill = color.mix(.white, 0.35)
                    let radius = min(noteRadius, w / 2, hgt / 2)
                    let outline = noteOutline && w >= 5
                    var hasher = Hasher()
                    hasher.combine(fill.r); hasher.combine(fill.g); hasher.combine(fill.b); hasher.combine(a); hasher.combine(black)
                    list.append(.init(key: ti << 24 | (i - 1), rect: CGRect(x: kx + inset, y: bottom - hgt, width: w, height: hgt),
                                      style: hasher.finalize()) { ctx, size in
                        ctx.beginPath()
                        ctx.addRoundRect(0, 0, size.width, size.height, radius)
                        ctx.setFill(fill.alpha(fill.a * a))
                        if outline {
                            ctx.setStroke(RGBA(0, 0, 0, 0.4 * a))
                            ctx.setLineWidth(1)
                            ctx.drawPath(using: .fillStroke)
                        } else {
                            ctx.fillPath()
                        }
                    })
                }
            }
        }
        chips.sync(list)
        var keysActive = next
        if let f = flashKey, now() < f.until { keysActive[f.pitch] = f.track.map { noteColor(theme.colorOf($0)) } ?? theme.keyActive }
        if next != active { glow.needsDisplay = true }
        if keysActive != shownKeys { keysOverlay.needsDisplay = true }
        active = next
        shownKeys = keysActive
    }

    /// Keys lit on the keyboard overlay (sounding notes + audition flash).
    private var shownKeys: [Int: RGBA] = [:]

    // MARK: interaction

    /// Wheel / trackpad scroll: seconds per px of vertical scroll.
    fileprivate var secondsPerPx: Double { lookahead / Double(max(1, areaH)) }

    private func hitKey(_ p: CGPoint) -> Int {
        if p.y < kbH * 0.62 {
            for k in lo...hi where isBlackKey(k) && p.x >= keyX[k] && p.x < keyX[k] + blackW { return k }
        }
        for k in lo...hi where !isBlackKey(k) && p.x >= keyX[k] && p.x < keyX[k] + whiteW { return k }
        return -1
    }

    private func pressKey() {
        guard let e = NSApp.currentEvent else { return }
        let pitch = hitKey(keys.convert(e.locationInWindow, from: nil))
        guard pitch >= 0 else { return }
        player.previewNote(pitch, trackId: shown.first?.id)
        flashKey = (pitch, now() + 0.25, shown.first)
        drawFrame(player.currentTime)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.26) { [weak self] in
            guard let self else { return }
            self.drawFrame(self.player.currentTime)
        }
    }

    // MARK: drawing

    private func drawBackground(_ ctx: CGContext, _ r: CGRect) {
        ctx.fill(r, theme.lane)
        for p in lo...hi {
            if isBlackKey(p) {
                ctx.fill(CGRect(x: keyX[p], y: 0, width: blackW, height: r.height), theme.laneAlt)
            } else if p % 12 == 0 || p % 12 == 5 {
                ctx.fill(CGRect(x: keyX[p].rounded() - 0.5, y: 0, width: 1, height: r.height), p % 12 == 0 ? theme.gridBar : theme.gridBeat)
            }
        }
    }

    private func noteColor(_ c: TrackColor) -> RGBA { c.light }

    /// One tile of falling notes: grid + notes (the sounding ones are chips on top). `frame` maps time to px up from
    /// the tile's bottom edge.
    private func drawNotes(_ ctx: CGContext, _ frame: TimeFrame, _ size: CGSize) {
        let width = size.width, height = size.height
        guard width > 0, height > 0 else { return }
        let pps = frame.pps
        func yOf(_ t: Double) -> CGFloat { height - CGFloat(frame.timeToX(t)) }
        if showGrid {
            let maxLevel = gridDetail == .bar ? 0 : gridDetail == .beat ? 1 : 2
            let colors = [theme.gridBar, theme.gridBeat, theme.gridSub]
            // from a little below the tile: labels sit above their line and may cross into this tile
            let margin = 24.0
            let g = computeGrid(start: frame.start - margin / pps, pxPerSecond: pps, width: Double(height) + margin, player.tempoMap, unit,
                                subdivision: gridSubdivision)
            let f = theme.font(0.9)
            for l in g.lines where l.level <= maxLevel {
                let y = (height - CGFloat(l.x - margin)).rounded() - 0.5
                ctx.fill(CGRect(x: 0, y: y, width: width, height: 1), colors[l.level])
                if let label = l.label, showRulerLabels {
                    Text.draw(label, x: 4, baseline: y - 2 - f.descender, font: f, color: theme.rulerText)
                }
            }
        }
        let slop = 4 / pps
        let t0 = frame.start - slop, t1 = frame.xToTime(Double(height)) + slop
        for pass in [false, true] {
            for t in shown {
                let c = theme.colorOf(t)
                let audible = player.isAudible(t.id)
                let base: CGFloat = audible ? 1 : theme.mutedOpacity
                let notes = t.notes
                let color = noteColor(c)
                var i = firstVisibleNote(notes, t0, t.maxNoteLength)
                while i < notes.count {
                    let n = notes[i]
                    i += 1
                    if n.start > t1 { break }
                    if n.end < t0 || n.pitch < lo || n.pitch > hi || isBlackKey(n.pitch) != pass { continue }
                    let kx = keyX[n.pitch], kw = keyW[n.pitch]
                    let inset = pass ? 0.5 : max(1, kw * 0.08)
                    let x = kx + inset, w = kw - inset * 2
                    let top = yOf(n.end), bottom = yOf(n.start)
                    let hgt = max(3, bottom - top)
                    let a = base * (velocityOpacity ? 0.3 + 0.7 * CGFloat(n.velocity) / 127 : 1)
                    ctx.beginPath()
                    ctx.addRoundRect(x, bottom - hgt, w, hgt, min(noteRadius, w / 2, hgt / 2))
                    ctx.setFill(color.alpha(color.a * a))
                    if noteOutline && w >= 5 {
                        ctx.setStroke(RGBA(0, 0, 0, 0.4 * a))
                        ctx.setLineWidth(1)
                        ctx.drawPath(using: .fillStroke)
                    } else {
                        ctx.fillPath()
                    }
                }
            }
        }
    }

    /// The strip above the keyboard: hit glow under sounding keys + the line notes land on.
    private func drawGlow(_ ctx: CGContext, _ r: CGRect) {
        let height = r.height
        if hitGlow && !active.isEmpty {
            let space = CGColorSpace(name: CGColorSpace.sRGB)!
            let rad = glowRadius
            for (p, color) in active {
                let cx = keyX[p] + keyW[p] / 2
                let g = CGGradient(colorsSpace: space, colors: [color.mix(.white, 0.4).alpha(0.75).cg, color.alpha(0).cg] as CFArray, locations: [0, 1])!
                ctx.saveGState()
                ctx.clip(to: CGRect(x: cx - rad, y: height - rad, width: rad * 2, height: rad))
                ctx.drawRadialGradient(g, startCenter: CGPoint(x: cx, y: height), startRadius: 0, endCenter: CGPoint(x: cx, y: height), endRadius: rad, options: [])
                ctx.restoreGState()
            }
        }
        ctx.fill(CGRect(x: 0, y: height - 2, width: r.width, height: 2), theme.playhead.alpha(0.55))
    }

    private func drawKeys(_ ctx: CGContext, _ r: CGRect, active: [Int: RGBA]?) {
        let width = r.width, height = r.height
        if let active, active.isEmpty { return }
        let blackH = (height * 0.62).rounded()
        if active == nil { ctx.fill(r, theme.keyWhite) }
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let shade = CGGradient(colorsSpace: space,
                               colors: [RGBA(0, 0, 0, 0.14).cg, RGBA(0, 0, 0, 0).cg, RGBA(0, 0, 0, 0).cg, RGBA(0, 0, 0, 0.12).cg] as CFArray,
                               locations: [0, 0.12, 0.92, 1])!
        for p in lo...hi where !isBlackKey(p) {
            let x = keyX[p]
            if let active {
                guard let act = active[p] else { continue }
                ctx.fill(CGRect(x: x, y: 0, width: whiteW, height: height), act.alpha(0.85))
                continue
            }
            ctx.saveGState()
            ctx.clip(to: CGRect(x: x, y: 0, width: whiteW, height: height))
            ctx.drawLinearGradient(shade, start: .zero, end: CGPoint(x: 0, y: height), options: [])
            ctx.restoreGState()
            ctx.fill(CGRect(x: (x + whiteW).rounded() - 0.5, y: 0, width: 1, height: height), RGBA(0, 0, 0, 0.3))
        }
        for p in lo...hi where isBlackKey(p) {
            let act = active?[p]
            if let active, act == nil, active[p - 1] == nil, active[p + 1] == nil { continue }
            let x = keyX[p]
            ctx.beginPath()
            ctx.addRoundRect(x, 0, blackW, blackH, (0, 0, 3, 3))
            ctx.setFill(theme.keyBlack)
            ctx.fillPath()
            if let act {
                ctx.beginPath()
                ctx.addRoundRect(x, 0, blackW, blackH, (0, 0, 3, 3))
                ctx.setFill(act.alpha(0.85))
                ctx.fillPath()
            } else if blackW >= 5 {
                ctx.fill(CGRect(x: x + 1, y: blackH - max(2, blackH * 0.1), width: blackW - 2, height: max(1, blackH * 0.06)), RGBA(1, 1, 1, 0.12))
            }
        }
        guard active == nil else { return }
        ctx.fill(CGRect(x: 0, y: 0, width: width, height: 1), theme.border)
        if whiteW >= 9 {
            let f = NSFont.systemFont(ofSize: max(8, min(12, whiteW * 0.55)))
            for p in lo...hi where p % 12 == 0 {
                Text.draw(noteName(p, middleCOctave: middleCOctave), x: keyX[p] + whiteW / 2, baseline: height - 4 + f.descender, font: f,
                          color: theme.keyWhite.mix(theme.keyBlack, 0.7), align: .center)
            }
        }
    }
}

/// The falling-notes area: wheel / two-finger scroll scrubs, ⌘ + wheel and pinch change the fall speed.
final class FallSurface: CanvasView {
    unowned let host: FallingNotesView
    private var scrubEnd: DispatchWorkItem?

    init(host: FallingNotesView) {
        self.host = host
        super.init(nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func scrollWheel(with e: NSEvent) {
        let k: CGFloat = e.hasPreciseScrollingDeltas ? 1 : 16
        let dy = e.scrollingDeltaY * k
        if e.modifierFlags.contains(.command) || e.modifierFlags.contains(.control) {
            host.zoom(exp(Double(dy) * 0.0025))
            return
        }
        let player = host.player
        guard abs(dy) > abs(e.scrollingDeltaX * k), player.duration > 0 else { return super.scrollWheel(with: e) }
        // hold playback while scrolling; resume shortly after it stops
        if scrubEnd == nil { player.beginScrub() }
        scrubEnd?.cancel()
        let end = DispatchWorkItem { [weak self] in
            self?.scrubEnd = nil
            player.endScrub()
        }
        scrubEnd = end
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: end)
        // content follows the fingers: scrolling down moves the notes down = time advances
        player.seek(max(0, min(player.duration, player.currentTime + Double(dy) * host.secondsPerPx)))
    }

    override func magnify(with e: NSEvent) { host.zoom(1 + Double(e.magnification)) }

    override func mouseDown(with e: NSEvent) { window?.makeFirstResponder(host.firstResponderTarget) }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

