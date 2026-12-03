import AppKit
import MidiCanvasCore

/// Layout presets (as in the web `LayoutName`).
public enum CanvasLayout: String, CaseIterable, Sendable {
    case tracks
    case tracksPianoRoll = "tracks+pianoroll"
    case pianoRoll = "pianoroll"
    case falling

    /// Label for narrow transport bars.
    public var shortLabel: String {
        switch self {
        case .tracks: "Tracks"
        case .tracksPianoRoll: "Both"
        case .pianoRoll: "Roll"
        case .falling: "Fall"
        }
    }

    public var label: String {
        switch self {
        case .tracks: "Tracks"
        case .tracksPianoRoll: "Tracks + Roll"
        case .pianoRoll: "Piano roll"
        case .falling: "Falling"
        }
    }
}

public enum ThemeMode: String, CaseIterable, Sendable {
    case auto, dark, light
}

/// The whole player UI (port of `MidiCanvas`): transport + the views of one layout, sharing one viewport.
/// Drives `player.tick()` every display frame while it is in a window, and handles the keyboard shortcuts
/// (space, ↩ / Home, ← / →, + / - / 0 / 1, M / S with ⌥ for exclusive solo).
public final class MidiCanvasView: NSView, NSSplitViewDelegate {
    public let player: Player
    public let viewport = Viewport()
    public let transport: TransportBar
    /// Show the transport inside this view (top row). False when the host places `transport` itself (titlebar).
    public var embedTransport = true { didSet { if embedTransport != oldValue { placeTransport() } } }
    public var themeMode = ThemeMode.auto { didSet { applyTheme() } }
    public private(set) var theme: Theme
    public var layoutMode: CanvasLayout = .tracks { didSet { if layoutMode != oldValue { buildLayout() } } }
    /// Detail roll of "tracks+pianoroll": selected track or all tracks.
    public var detailAll = false { didSet { syncDetail() } }
    public var clipMode = ClipMode.segments { didSet { arrangement?.clipMode = clipMode } }
    public var velocityOpacity = false {
        didSet {
            arrangement?.velocityOpacity = velocityOpacity
            pianoRoll?.velocityOpacity = velocityOpacity
            falling?.velocityOpacity = velocityOpacity
        }
    }
    public var showPedals = false { didSet { pianoRoll?.showPedals = showPedals } }
    /// Track headers / piano-roll sidebar shown.
    public private(set) var sidebarShown = true
    /// The layout changed from the transport's switch.
    public var onLayoutChange: ((CanvasLayout) -> Void)?

    public private(set) var arrangement: ArrangementView?
    public private(set) var pianoRoll: PianoRollView?
    public private(set) var falling: FallingNotesView?

    private let content = NSView()
    private var split: ThinSplitView?
    private var detailBar: DetailBar?
    private var frameSub: Subscription?
    private var subs: [Subscription] = []
    private var colorTarget: String?

    override public var isFlipped: Bool { true }

    public init(player: Player, layout: CanvasLayout = .tracks) {
        self.player = player
        theme = .dark
        transport = TransportBar(player: player, viewport: viewport, theme: .dark)
        layoutMode = layout
        super.init(frame: CGRect(x: 0, y: 0, width: 900, height: 560))
        wantsLayer = true
        addSubview(content)
        transport.layoutNames = CanvasLayout.allCases.map(\.label)
        transport.layoutShortNames = CanvasLayout.allCases.map(\.shortLabel)
        transport.onLayout = { [weak self] i in
            guard let self else { return }
            self.layoutMode = CanvasLayout.allCases[i]
            self.onLayoutChange?(self.layoutMode)
        }
        transport.sidebarVisible = { [weak self] in self?.sidebarShown ?? false }
        transport.onSidebar = { [weak self] in self?.toggleSidebar() }
        subs.append(player.onLoad.on { [weak self] in self?.loaded() })
        subs.append(player.onEnded.on { [weak self] in self?.updateNowPlaying() })
        subs.append(player.onPlayState.on { [weak self] _ in self?.updateFrameDriver() })
        applyTheme()
        buildLayout()
        placeTransport()
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: structure

    private func placeTransport() {
        if embedTransport {
            transport.removeFromSuperview()
            transport.leadingInset = 0
            transport.drawsBackground = true
            addSubview(transport)
        } else if transport.superview === self {
            transport.removeFromSuperview()
        }
        needsLayout = true
    }

    private func buildLayout() {
        arrangement?.detach()
        pianoRoll?.detach()
        falling?.detach()
        content.subviews.forEach { $0.removeFromSuperview() }
        arrangement = nil
        pianoRoll = nil
        falling = nil
        split = nil
        detailBar = nil
        switch layoutMode {
        case .falling:
            let f = FallingNotesView(player: player, viewport: viewport, theme: theme)
            f.velocityOpacity = velocityOpacity
            f.onPickColor = { [weak self] t, v, p in self?.pickColor(t, v, p) }
            falling = f
            content.addSubview(f)
        case .pianoRoll:
            let pr = makePianoRoll()
            pr.sidebar = sidebarShown
            pr.onSidebarToggle = { [weak self] v in self?.sidebarToggled(v) }
            content.addSubview(pr)
        case .tracks, .tracksPianoRoll:
            let a = ArrangementView(player: player, viewport: viewport, theme: theme)
            a.focusTarget = self
            a.clipMode = clipMode
            if layoutMode == .tracks { a.maxFillLaneHeight = 140 }
            a.velocityOpacity = velocityOpacity
            a.showHeaders = sidebarShown
            a.onHeaderToggle = { [weak self] v in self?.sidebarToggled(v) }
            a.onTrackSelect = { [weak self] _ in self?.syncDetail() }
            a.onPickColor = { [weak self] t, v, p in self?.pickColor(t, v, p) }
            arrangement = a
            if layoutMode == .tracksPianoRoll {
                let s = ThinSplitView()
                s.isVertical = false
                s.dividerStyle = .thin
                s.delegate = self
                let bottom = FlippedContainer()
                let bar = DetailBar(theme: theme)
                bar.onMode = { [weak self] all in self?.detailAll = all }
                detailBar = bar
                let pr = makePianoRoll()
                bottom.addSubview(bar)
                bottom.addSubview(pr)
                bottom.layoutHandler = { [weak bar, weak pr] b in
                    bar?.frame = CGRect(x: 0, y: 0, width: b.width, height: 44)
                    pr?.frame = CGRect(x: 0, y: 44, width: b.width, height: max(0, b.height - 44))
                }
                s.addArrangedSubview(a)
                s.addArrangedSubview(bottom)
                split = s
                content.addSubview(s)
            } else {
                content.addSubview(a)
            }
        }
        transport.items = transportItems
        transport.selectedLayout = CanvasLayout.allCases.firstIndex(of: layoutMode) ?? 0
        transport.onZoom = falling == nil ? nil : { [weak self] f in
            guard let fv = self?.falling else { return }
            if f > 0 { fv.zoom(f) } else { fv.lookahead = 3 }
        }
        applyThemeToViews()
        needsLayout = true
        layoutSubtreeIfNeeded()
        if let split { split.setPosition(max(160, split.bounds.height - 320 - split.dividerThickness), ofDividerAt: 0) }
        if player.song != nil { loaded() }
        window?.makeFirstResponder(self)
    }

    private func makePianoRoll() -> PianoRollView {
        let pr = PianoRollView(player: player, viewport: viewport, theme: theme)
        pr.focusTarget = self
        pr.velocityOpacity = velocityOpacity
        pr.showPedals = showPedals
        pr.onPickColor = { [weak self] t, v, p in self?.pickColor(t, v, p) }
        pianoRoll = pr
        return pr
    }

    private var transportItems: [TransportItem] {
        switch layoutMode {
        case .falling: [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .zoomOut, .zoomIn, .layout]
        default: [.play, .stop, .time, .position, .tempo, .title, .status, .metronome, .follow, .fit, .zoomComfort, .sidebar, .layout]
        }
    }

    override public func layout() {
        super.layout()
        var top: CGFloat = 0
        if embedTransport {
            transport.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 44)
            top = 44
        }
        content.frame = CGRect(x: 0, y: top, width: bounds.width, height: max(0, bounds.height - top))
        for v in content.subviews { v.frame = content.bounds }
    }

    private func loaded() {
        if let a = arrangement, a.selectedTrack == nil, layoutMode == .tracksPianoRoll, let first = player.tracks.first {
            a.select(first.id, notify: false)
        }
        syncDetail()
        updateNowPlaying()
    }

    private func syncDetail() {
        guard let pr = pianoRoll, let a = arrangement else { return }
        let sel = a.selectedTrack
        let all = detailAll || sel == nil
        pr.trackFilter = all ? nil : [sel!.id]
        pr.setFocusTrack(sel?.id)
        detailBar?.update(title: player.title, label: all ? "All tracks" : sel!.name, all: all)
    }

    // MARK: sidebar

    public func toggleSidebar() { setSidebar(!sidebarShown) }

    public func setSidebar(_ on: Bool) {
        sidebarShown = on
        arrangement?.showHeaders = on
        pianoRoll.map { if layoutMode == .pianoRoll { $0.sidebar = on } }
        transport.needsDisplay = true
    }

    private func sidebarToggled(_ on: Bool) {
        sidebarShown = on
        transport.needsDisplay = true
    }

    // MARK: theme

    override public func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyTheme()
    }

    private func applyTheme() {
        let t: Theme = switch themeMode {
        case .auto: .matching(effectiveAppearance)
        case .dark: .dark
        case .light: .light
        }
        guard t != theme || transport.theme != t else { return }
        theme = t
        applyThemeToViews()
    }

    private func applyThemeToViews() {
        transport.theme = theme
        arrangement?.theme = theme
        pianoRoll?.theme = theme
        falling?.theme = theme
        detailBar?.theme = theme
        split?.color = theme.border
        layer?.backgroundColor = theme.background.cg
    }

    // MARK: frames

    override public func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        updateFrameDriver()
        if window != nil { window?.makeFirstResponder(self) }
    }

    /// The display link runs only while playing (idle windows cost nothing).
    private func updateFrameDriver() {
        if window != nil, player.isPlaying {
            if frameSub == nil { frameSub = FrameClock.shared.add { [weak self] in self?.player.tick() } }
        } else {
            frameSub = nil
        }
    }

    // MARK: color picker

    private func pickColor(_ track: MidiTrackData, _ view: NSView, _ point: NSPoint) {
        colorTarget = track.id
        let panel = NSColorPanel.shared
        panel.showsAlpha = false
        panel.setTarget(self)
        panel.setAction(#selector(colorPicked(_:)))
        panel.color = theme.colorOf(track).base.ns
        panel.makeKeyAndOrderFront(nil)
    }

    @objc private func colorPicked(_ panel: NSColorPanel) {
        guard let id = colorTarget else { return }
        player.setTrackColor(id, TrackColorSpec(base: RGBA(panel.color).hex))
    }

    // MARK: keyboard

    override public var acceptsFirstResponder: Bool { true }

    /// The track M / S apply to: the selected one.
    public var selectedTrackId: String? { arrangement?.selectedTrack?.id ?? pianoRoll?.focusTrackId }

    override public func keyDown(with e: NSEvent) {
        let mods = e.modifierFlags.intersection([.command, .control])
        guard mods.isEmpty else { return super.keyDown(with: e) }
        let p = player
        switch e.keyCode {
        case 49: p.toggle() // space
        case 36, 76, 115: p.seek(0) // return, enter, home
        case 123: p.seek(p.currentTime - (e.modifierFlags.contains(.shift) ? 10 : 2))
        case 124: p.seek(p.currentTime + (e.modifierFlags.contains(.shift) ? 10 : 2))
        case 46, 1: // M, S (key codes: layout independent, ⌥S types ß)
            guard let id = selectedTrackId else { return }
            let m = p.mixerState(id)
            if e.keyCode == 46 { p.setMuted(id, !m.muted) } else if e.modifierFlags.contains(.option) { p.soloOnly(m.solo ? nil : id) } else { p.setSolo(id, !m.solo) }
        default:
            switch e.charactersIgnoringModifiers {
            case "+", "=": zoom(1.5)
            case "-": zoom(1 / 1.5)
            case "0": zoomFit()
            case "1": zoomComfort()
            default: super.keyDown(with: e)
            }
        }
    }

    public func zoom(_ f: Double) {
        if let falling { falling.zoom(f) } else { viewport.zoom(f, animate: true) }
    }

    public func zoomFit() { if falling == nil { viewport.fit(animate: true) } }
    public func zoomComfort() { if falling == nil { viewport.zoomComfort(player.currentTime, animate: true) } }

    // MARK: Now Playing hook

    /// Called when the song or play state changes (the app updates MPNowPlayingInfoCenter).
    public var onNowPlaying: (() -> Void)?
    private func updateNowPlaying() { onNowPlaying?() }

    // MARK: NSSplitViewDelegate

    public func splitView(_ splitView: NSSplitView, constrainMinCoordinate proposed: CGFloat, ofSubviewAt i: Int) -> CGFloat { 120 }

    public func splitView(_ splitView: NSSplitView, constrainMaxCoordinate proposed: CGFloat, ofSubviewAt i: Int) -> CGFloat {
        splitView.bounds.height - 160
    }

    public func splitView(_ splitView: NSSplitView, shouldAdjustSizeOfSubview view: NSView) -> Bool {
        view !== splitView.arrangedSubviews.last
    }
}

/// Split view with a 1 px themed divider.
final class ThinSplitView: NSSplitView {
    var color = RGBA.black { didSet { needsDisplay = true } }
    override var dividerColor: NSColor { color.ns }
    override var dividerThickness: CGFloat { 1 }
}

final class FlippedContainer: NSView {
    var layoutHandler: ((CGRect) -> Void)?
    override var isFlipped: Bool { true }
    override func layout() {
        super.layout()
        layoutHandler?(bounds)
    }
}

/// Bar above the detail roll ("tracks+pianoroll"): breadcrumb + Selected / All tracks (`.mc-pr-bar`).
final class DetailBar: NSView {
    var theme: Theme { didSet { needsDisplay = true } }
    var onMode: ((Bool) -> Void)?
    private var title = ""
    private var label = ""
    private var all = false
    private var segs: [CGRect] = []

    override var isFlipped: Bool { true }

    init(theme: Theme) {
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(title: String, label: String, all: Bool) {
        self.title = title
        self.label = label
        self.all = all
        needsDisplay = true
    }

    private let names = ["Selected", "All tracks"]

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        let w = bounds.width, h = bounds.height
        ctx.fill(bounds, theme.background)
        ctx.fill(CGRect(x: 0, y: h - 1, width: w, height: 1), theme.border)
        let sf = theme.font(1.02)
        let sw = names.map { ceil(Text.width($0, sf)) + 24 }
        let total = sw.reduce(0, +) + 2 + 6
        let sx = w - 12 - total
        let sy = (h - 1 - 32) / 2
        ctx.fillRoundRect(sx, sy, total, 32, theme.radius + 2, theme.panel)
        segs = []
        var x = sx + 3
        for (i, n) in names.enumerated() {
            let r = CGRect(x: x, y: sy + 3, width: sw[i], height: 26)
            segs.append(r)
            let on = (i == 1) == all
            if on { ctx.fillRoundRect(r.minX, r.minY, r.width, r.height, theme.radius, theme.selected) }
            Text.draw(n, x: r.midX, cy: r.midY, font: sf, color: on ? theme.text : theme.textDim, align: .center)
            x += sw[i] + 2
        }
        let f = theme.font(1.08)
        var cx: CGFloat = 12
        let maxX = sx - 10
        if !title.isEmpty {
            let t = Text.fit(title, f, max(0, (maxX - cx) * 0.6))
            Text.draw(t, x: cx, cy: (h - 1) / 2, font: f, color: theme.text)
            cx += Text.width(t, f) + 8
            Text.draw("/", x: cx, cy: (h - 1) / 2, font: f, color: theme.textDim)
            cx += Text.width("/", f) + 8
        }
        Text.draw(Text.fit(label, f, max(0, maxX - cx)), x: cx, cy: (h - 1) / 2, font: f, color: theme.text)
    }

    override func mouseDown(with e: NSEvent) {
        let p = convert(e.locationInWindow, from: nil)
        if let i = segs.firstIndex(where: { $0.contains(p) }) { onMode?(i == 1) }
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
