import AppKit
import MidiLaneCore

/// Layouts. `tracks` is the VS Code extension's interface: the track rows, with the selected track's piano roll opening
/// below them (the web's "tracks+pianoroll" with `detailOpen: "onSelect"`).
public enum CanvasLayout: String, CaseIterable, Sendable {
    case tracks
    case pianoRoll = "pianoroll"
    case falling

    /// Picture in the transport's layout switch.
    var icon: Icon {
        switch self {
        case .tracks: .layoutTracks
        case .pianoRoll: .layoutRoll
        case .falling: .layoutFalling
        }
    }

    public var label: String {
        switch self {
        case .tracks: "Tracks"
        case .pianoRoll: "Piano Roll"
        case .falling: "Falling Notes"
        }
    }

    /// The layout a new window opens in when this is the preferred one: a list of one track says little, so a song
    /// with a single track opens in the piano roll instead of `tracks`. `falling` stays, it shows the notes anyway.
    public func opening(trackCount: Int) -> CanvasLayout {
        self == .tracks && trackCount == 1 ? .pianoRoll : self
    }
}

public enum ThemeMode: String, CaseIterable, Sendable {
    case auto, dark, light
}

/// The whole player UI (port of `MidiLane`, set up like the VS Code extension): transport + the views of one layout, sharing one viewport.
/// Drives `player.tick()` every display frame while it is in a window, and handles the keyboard shortcuts
/// (space, ↩ / Home, ← / →, + / - / 0 / 1, Z, F, L, E / Esc, M / S with ⌥ for exclusive solo).
public final class MidiLaneView: NSView {
    public let player: Player
    public let viewport = Viewport()
    public let transport: TransportBar
    /// Show the transport inside this view (top row). False when the host places `transport` itself (titlebar).
    public var embedTransport = true { didSet { if embedTransport != oldValue { placeTransport() } } }
    public var themeMode = ThemeMode.auto { didSet { applyTheme() } }
    public private(set) var theme: Theme
    public var layoutMode: CanvasLayout = .tracks { didSet { if layoutMode != oldValue { buildLayout() } } }
    /// Bottom roll of "tracks": all tracks instead of the selected one. Default false.
    public var detailAll = false { didSet { syncDetail() } }
    public var clipMode = ClipMode.none { didSet { arrangement?.clipMode = clipMode } }
    /// Note opacity by velocity in the piano roll and falling notes (the track rows are always solid). Default true.
    public var velocityOpacity = true {
        didSet {
            pianoRoll?.velocityOpacity = velocityOpacity
            falling?.velocityOpacity = velocityOpacity
        }
    }
    public var showPedals = false { didSet { pianoRoll?.showPedals = showPedals } }
    /// Track headers / piano-roll sidebar shown.
    public private(set) var sidebarShown = true
    /// Width of the track headers / piano-roll sidebar; nil (default): 260 / 220. Dragging the edge changes it.
    public var sidebarWidth: CGFloat? { didSet { if sidebarWidth != oldValue { applySidebarWidth() } } }
    /// Your own view in the cell above the track list, in every layout that has one; it fills the cell. Default nil (empty).
    public var sidebarCorner: NSView? { didSet { applySidebarCorner() } }
    /// The user changed `sidebarWidth` (nil: reset with a double click).
    public var onSidebarResize: ((CGFloat?) -> Void)?
    /// Height of the transport row. Default 44.
    public var transportHeight: CGFloat = 44 { didSet { if transportHeight != oldValue { needsLayout = true } } }
    /// Space left free between the transport and the views, for the window's tab bar (default 0). Only with `embedTransport`.
    public var tabBarHeight: CGFloat = 0 { didSet { if tabBarHeight != oldValue { needsLayout = true } } }
    /// For very small views (Finder's Get Info, preview column): a slim transport with play and time, and a piano roll
    /// with only the notes. Default false.
    public var compact = false { didSet { if compact != oldValue { applyCompact() } } }
    public static let compactTransportHeight: CGFloat = 36
    /// Transport items of the normal size, put back when `compact` ends.
    private var fullItems: [TransportItem] = []
    /// The layout changed from the transport's switch.
    public var onLayoutChange: ((CanvasLayout) -> Void)?

    public private(set) var arrangement: ArrangementView?
    public private(set) var pianoRoll: PianoRollView?
    public private(set) var falling: FallingNotesView?

    private let content = CanvasView() // flipped: y grows down
    private let transportLine = LineView()
    private var frameSub: Subscription?
    private var subs: [Subscription] = []
    private var colorTarget: String?

    override public var isFlipped: Bool { true }

    public init(player: Player, layout: CanvasLayout = .tracks) {
        self.player = player
        theme = .editorDark
        transport = TransportBar(player: player, viewport: viewport, theme: .editorDark)
        layoutMode = layout
        super.init(frame: CGRect(x: 0, y: 0, width: 900, height: 560))
        wantsLayer = true
        content.wantsLayer = true
        content.layer?.masksToBounds = true // the bottom roll slides in from below the edge
        addSubview(content)
        addSubview(transportLine)
        detailResizer.vertical = true
        detailResizer.toolTip = "Drag to resize (double-click to reset)"
        detailResizer.onDrag = { [weak self] phase, dy in self?.resizeDetail(phase, dy) }
        detailResizer.onDoubleClick = { [weak self] in self?.setDetailHeight(Self.defaultDetailHeight) }
        transport.layouts = CanvasLayout.allCases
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
        endDetailAnimation()
        arrangement?.detach()
        pianoRoll?.detach()
        falling?.detach()
        content.subviews.forEach { $0.removeFromSuperview() }
        arrangement = nil
        pianoRoll = nil
        falling = nil
        detail = nil
        detailProgress = 0
        let wasOpen = detailOpen
        detailOpen = false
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
            pr.notesOnly = compact
            pr.onSidebarToggle = { [weak self] v in self?.sidebarToggled(v) }
            pr.onSidebarResize = { [weak self] w in self?.sidebarResized(w) }
            content.addSubview(pr)
        case .tracks:
            let a = ArrangementView(player: player, viewport: viewport, theme: theme)
            a.focusTarget = self
            a.clipMode = clipMode
            a.cornerTitle = ""
            a.collapsibleHeader = false
            a.showHeaders = sidebarShown
            a.onHeaderResize = { [weak self] w in self?.sidebarResized(w) }
            a.onTrackClick = { [weak self] t in
                // a click on the selected track toggles the roll (a new selection opens it in onTrackSelect)
                guard let self, self.arrangement?.selectedId == t.id else { return }
                self.setDetailOpen(!self.detailOpen)
            }
            a.onTrackSelect = { [weak self] t in
                self?.syncDetail()
                if t != nil { self?.setDetailOpen(true) }
            }
            a.onPickColor = { [weak self] t, v, p in self?.pickColor(t, v, p) }
            arrangement = a
            content.addSubview(a)
        }
        applySidebarWidth()
        applySidebarCorner()
        // the song may have been loaded before this view was made (a document reads its file first)
        if viewport.duration == 0, !player.tracks.isEmpty { viewport.setDuration((arrangement ?? pianoRoll)?.contentEnd() ?? player.duration) }
        applyTransportItems()
        transport.selectedLayout = CanvasLayout.allCases.firstIndex(of: layoutMode) ?? 0
        transport.onZoom = falling == nil ? nil : { [weak self] f in
            guard let fv = self?.falling else { return }
            if f > 0 { fv.zoom(f, animate: true) } else { fv.resetZoom(animate: true) }
        }
        applyThemeToViews()
        needsLayout = true
        layoutSubtreeIfNeeded()
        if player.song != nil { loaded() }
        if wasOpen { onDetailToggle?(false) }
        window?.makeFirstResponder(self)
    }

    // MARK: bottom roll ("tracks")

    /// Whether the piano roll below the tracks is on screen (or opening).
    public private(set) var detailOpen = false
    /// Height of its note area (dragging the top edge changes it).
    public var detailHeight: CGFloat = 280 { didSet { if detailHeight != oldValue { needsLayout = true } } }
    public static let defaultDetailHeight: CGFloat = 280
    /// Duration of the open / close animation in seconds. 0 = at once.
    public var detailAnimation = 0.22
    public var onDetailToggle: ((Bool) -> Void)?
    /// The user dragged the roll's top edge (its new height).
    public var onDetailResize: ((CGFloat) -> Void)?

    private static let minDetailHeight: CGFloat = 80
    /// Height kept for the tracks (ruler + about two rows) while the roll is dragged up.
    private static let minTracksHeight: CGFloat = 180
    private var detail: DetailPanel?
    private let detailResizer = ResizerView()
    /// 0 = closed, 1 = open.
    private var detailProgress: CGFloat = 0
    private var detailAnim: Subscription?

    /// Border line + the roll's ruler.
    private static let detailChrome: CGFloat = 1 + 34

    /// The tallest note area that leaves some track rows visible.
    private var maxDetailHeight: CGFloat {
        max(Self.minDetailHeight, content.bounds.height - Self.minTracksHeight - Self.detailChrome)
    }

    /// Show / hide the piano roll below the tracks (E key).
    public func setDetailOpen(_ open: Bool) {
        guard let a = arrangement, open != detailOpen else { return }
        detailOpen = open
        if open, detail == nil {
            let panel = DetailPanel(roll: makePianoRoll(), theme: theme)
            panel.close.onClick = { [weak self] in self?.setDetailOpen(false) }
            detail = panel
            content.addSubview(panel, positioned: .above, relativeTo: a)
            content.addSubview(detailResizer, positioned: .above, relativeTo: panel)
            applyThemeToViews()
            syncDetail()
        }
        animateDetail(to: open ? 1 : 0)
        onDetailToggle?(open)
    }

    private func endDetailAnimation() {
        detailAnim?.cancel()
        detailAnim = nil
    }

    private func animateDetail(to target: CGFloat) {
        endDetailAnimation()
        let from = detailProgress
        let finish = { [weak self] in
            guard let self else { return }
            self.endDetailAnimation()
            self.detailProgress = target
            if target == 0 {
                self.pianoRoll?.detach()
                self.pianoRoll = nil
                self.detail?.removeFromSuperview()
                self.detail = nil
                self.detailResizer.removeFromSuperview()
            }
            self.layoutContent()
        }
        let still = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        guard detailAnimation > 0, !still, window?.isVisible == true else { return finish() }
        layoutContent()
        let t0 = now()
        detailAnim = FrameClock.shared.add { [weak self] in
            guard let self else { return }
            let k = min(1, (now() - t0) / self.detailAnimation)
            if k >= 1 { return finish() }
            self.detailProgress = from + (target - from) * CGFloat(easeOut(k))
            self.placeDetail()
        }
    }

    /// The panel keeps its size and slides over the tracks, which shrink to the remaining room once it is open.
    private func placeDetail() {
        guard let detail else { return }
        let b = content.bounds
        let h = Self.detailChrome + min(detailHeight, maxDetailHeight)
        let y = (b.height - h * detailProgress).rounded()
        detail.frame = CGRect(x: 0, y: y, width: b.width, height: h)
        detailResizer.isHidden = detailProgress < 1 // not while it slides past the pointer
        detailResizer.frame = CGRect(x: 0, y: y - 4, width: b.width, height: 7)
    }

    private func layoutContent() {
        let b = content.bounds
        pianoRoll.map { if layoutMode == .pianoRoll { $0.frame = b } }
        falling?.frame = b
        guard let a = arrangement else { return }
        placeDetail()
        // closing: the tracks fill the room at once, so the sliding panel uncovers them, not an empty background
        let covered = detail != nil && detailOpen && detailProgress == 1 ? Self.detailChrome + min(detailHeight, maxDetailHeight) : 0
        a.frame = CGRect(x: 0, y: 0, width: b.width, height: max(0, b.height - covered))
    }

    private var resizeStart: CGFloat = 0

    private func resizeDetail(_ phase: ResizerView.Phase, _ dy: CGFloat) {
        if phase == .began { resizeStart = min(detailHeight, maxDetailHeight); return }
        setDetailHeight(resizeStart + dy)
    }

    private func setDetailHeight(_ h: CGFloat) {
        let v = max(Self.minDetailHeight, min(maxDetailHeight, h)).rounded()
        guard v != detailHeight else { return }
        detailHeight = v
        onDetailResize?(v)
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

    /// Transport items put together by the user (`TopBarEditor`); a kind that is missing has its default ones.
    public var topBars: [TopBarKind: [TransportItem]] = [:] {
        didSet { if topBars != oldValue { applyTransportItems() } }
    }

    private func applyTransportItems() {
        fullItems = TopBarKind(layoutMode).transportItems(topBars[TopBarKind(layoutMode)])
        transport.items = compact ? Self.compactItems : fullItems
    }

    /// The status is kept for errors (it drops out first when there is no room).
    private static let compactItems: [TransportItem] = [.play, .time, .status, .spacer, .zoomToggle]

    private func applyCompact() {
        if compact { fullItems = transport.items }
        transport.items = compact ? Self.compactItems : fullItems
        if layoutMode == .pianoRoll { pianoRoll?.notesOnly = compact }
        needsLayout = true
    }

    override public func layout() {
        super.layout()
        var top: CGFloat = 0
        if embedTransport {
            let transportHeight = compact ? Self.compactTransportHeight : self.transportHeight
            transport.frame = CGRect(x: 0, y: 0, width: bounds.width, height: transportHeight)
            transportLine.frame = CGRect(x: 0, y: transportHeight + tabBarHeight, width: bounds.width, height: 1)
            top = transportHeight + tabBarHeight + 1
        }
        transportLine.isHidden = !embedTransport
        content.frame = CGRect(x: 0, y: top, width: bounds.width, height: max(0, bounds.height - top))
        layoutContent()
    }

    private func loaded() {
        syncDetail()
        updateNowPlaying()
    }

    private func syncDetail() {
        guard let pr = pianoRoll, let a = arrangement else { return }
        let sel = a.selectedTrack
        let all = detailAll || sel == nil
        pr.trackFilter = all ? nil : [sel!.id]
        pr.setFocusTrack(sel?.id)
    }

    // MARK: sidebar

    public func toggleSidebar() { setSidebar(!sidebarShown) }

    public func setSidebar(_ on: Bool) {
        sidebarShown = on
        arrangement?.showHeaders = on
        pianoRoll.map { if layoutMode == .pianoRoll { $0.sidebar = on } }
        transport.needsDisplay = true
    }

    private func applySidebarCorner() {
        arrangement?.cornerView = sidebarCorner
        if layoutMode == .pianoRoll { pianoRoll?.sidebarCorner = sidebarCorner }
    }

    private func applySidebarWidth() {
        guard let w = sidebarWidth else { return }
        arrangement?.headerWidthPreferred = w
        if layoutMode == .pianoRoll { pianoRoll?.sidebarWidthPreferred = w }
    }

    private func sidebarResized(_ w: CGFloat?) {
        sidebarWidth = w
        onSidebarResize?(w)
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
        case .dark: .editorDark
        case .light: .editorLight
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
        detail?.theme = theme
        detailResizer.accent = theme.accent
        transportLine.color = theme.border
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
            switch Self.shortcutKey(e) {
            case "+", "=": zoom(1.5)
            case "-": zoom(1 / 1.5)
            case "0": zoomFit()
            case "1": zoomComfort()
            case "z" where falling == nil && !e.modifierFlags.contains(.option):
                // whole song ⇄ readable zoom around the playhead; holding Z doesn't flip back and forth
                if !e.isARepeat { viewport.toggleZoom(p.currentTime, animate: true) }
            case "f" where falling == nil && !e.modifierFlags.contains(.option):
                if !e.isARepeat { viewport.toggleFollow() }
            case "l" where !e.modifierFlags.contains(.option):
                if !e.isARepeat { p.markLoop() }
            case "e" where arrangement != nil && !e.modifierFlags.contains(.option):
                if !e.isARepeat { setDetailOpen(!detailOpen) }
            case "\u{1B}" where detailOpen: setDetailOpen(false)
            default: super.keyDown(with: e)
            }
        }
    }

    /// The key a shortcut should match, lowercase: the typed character when it is ASCII (AZERTY, Dvorak, … keep their
    /// letters), otherwise the physical key: with a Chinese / Japanese input source or a Cyrillic layout, shortcuts
    /// still work by position (port of `src/ui/keys.ts`).
    static func shortcutKey(_ e: NSEvent) -> String {
        if let c = e.charactersIgnoringModifiers, c.count == 1, c.unicodeScalars.allSatisfy(\.isASCII) { return c.lowercased() }
        let codes: [UInt16: String] = [6: "z", 3: "f", 14: "e", 37: "l", 29: "0", 82: "0", 18: "1", 83: "1", 24: "=", 69: "+", 27: "-", 78: "-", 53: "\u{1B}"]
        return codes[e.keyCode] ?? ""
    }

    public func zoom(_ f: Double) {
        if let falling { falling.zoom(f, animate: true) } else { viewport.zoom(f, animate: true) }
    }

    public func zoomFit() { if falling == nil { viewport.fit(animate: true) } }
    public func zoomComfort() { if falling == nil { viewport.zoomComfort(player.currentTime, animate: true) } }

    // MARK: Now Playing hook

    /// Called when the song or play state changes (the app updates MPNowPlayingInfoCenter).
    public var onNowPlaying: (() -> Void)?
    private func updateNowPlaying() { onNowPlaying?() }

}

/// The bottom panel of the "tracks" layout: border line + piano roll of a fixed height, with a close button at the right
/// end of the roll's ruler. Slides up from the bottom edge.
final class DetailPanel: NSView {
    let roll: PianoRollView
    let close = CloseButton()
    var theme: Theme {
        didSet {
            close.theme = theme
            layer?.backgroundColor = theme.border.cg
        }
    }

    override var isFlipped: Bool { true }

    init(roll: PianoRollView, theme: Theme) {
        self.roll = roll
        self.theme = theme
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = theme.border.cg // shows as the 1 px line on top
        close.theme = theme
        addSubview(roll)
        addSubview(close)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        roll.frame = CGRect(x: 0, y: 1, width: bounds.width, height: max(0, bounds.height - 1))
        close.frame = CGRect(x: bounds.width - 4 - 32, y: 1 + 2, width: 32, height: 30)
    }
}

final class CloseButton: NSView {
    var theme = Theme.dark { didSet { needsDisplay = true } }
    var onClick: (() -> Void)?
    private var hover = false { didSet { if hover != oldValue { needsDisplay = true } } }
    private var tracking: NSTrackingArea?

    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.fillRoundRect(0, 0, bounds.width, bounds.height, theme.radius, theme.panel)
        if hover { ctx.fillRoundRect(0, 0, bounds.width, bounds.height, theme.radius, theme.hover) }
        Icon.close.draw(in: ctx, center: CGPoint(x: bounds.midX, y: bounds.midY), color: hover ? theme.text : theme.textDim)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let t = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect], owner: self)
        addTrackingArea(t)
        tracking = t
    }

    override func mouseEntered(with event: NSEvent) {
        hover = true
        ButtonTip.shared.hover("Close (Esc / E)", bounds, of: self, theme: theme)
    }

    override func mouseExited(with event: NSEvent) {
        hover = false
        ButtonTip.shared.hover(nil, .null, of: self, theme: theme)
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with e: NSEvent) {
        ButtonTip.shared.press()
        onClick?()
    }

    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .button }
    override func accessibilityLabel() -> String? { "Close piano roll" }
    override func accessibilityPerformPress() -> Bool {
        onClick?()
        return onClick != nil
    }
}

/// A 1 px line (section borders).
final class LineView: NSView {
    var color = RGBA.black { didSet { layer?.backgroundColor = color.cg } }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }
}
