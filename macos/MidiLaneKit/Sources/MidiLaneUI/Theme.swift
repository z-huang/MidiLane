import AppKit
import MidiLaneCore

/// An sRGB color with alpha (components 0–1). Mirrors the CSS colors of the web theme.
public struct RGBA: Equatable, Sendable {
    public var r: CGFloat, g: CGFloat, b: CGFloat, a: CGFloat

    public init(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) {
        self.r = r; self.g = g; self.b = b; self.a = a
    }

    /// From 0–255 components (like CSS `rgba(…)`).
    public static func rgb(_ r: Int, _ g: Int, _ b: Int, _ a: CGFloat = 1) -> RGBA {
        RGBA(CGFloat(r) / 255, CGFloat(g) / 255, CGFloat(b) / 255, a)
    }

    /// "#rgb", "#rrggbb" or "#rrggbbaa"; gray on bad input.
    public init(hex: String) {
        var h = hex.trimmingCharacters(in: .whitespaces)
        if h.hasPrefix("#") { h.removeFirst() }
        if h.count == 3 || h.count == 4 { h = h.map { "\($0)\($0)" }.joined() }
        guard h.count == 6 || h.count == 8, let v = UInt64(h, radix: 16) else {
            self.init(0.5, 0.5, 0.5)
            return
        }
        if h.count == 8 {
            self.init(CGFloat((v >> 24) & 0xFF) / 255, CGFloat((v >> 16) & 0xFF) / 255, CGFloat((v >> 8) & 0xFF) / 255, CGFloat(v & 0xFF) / 255)
        } else {
            self.init(CGFloat((v >> 16) & 0xFF) / 255, CGFloat((v >> 8) & 0xFF) / 255, CGFloat(v & 0xFF) / 255)
        }
    }

    public init(_ color: NSColor) {
        let c = color.usingColorSpace(.sRGB) ?? .gray
        self.init(c.redComponent, c.greenComponent, c.blueComponent, c.alphaComponent)
    }

    public var hex: String {
        String(format: "#%02x%02x%02x", Int((r * 255).rounded()), Int((g * 255).rounded()), Int((b * 255).rounded()))
    }

    public var cg: CGColor { CGColor(srgbRed: r, green: g, blue: b, alpha: a) }
    public var ns: NSColor { NSColor(srgbRed: r, green: g, blue: b, alpha: a) }

    /// Mix toward `o` by `t` (like the web `mix()`: the result is opaque).
    public func mix(_ o: RGBA, _ t: CGFloat) -> RGBA {
        RGBA(r + (o.r - r) * t, g + (o.g - g) * t, b + (o.b - b) * t, 1)
    }

    public func alpha(_ a: CGFloat) -> RGBA { RGBA(r, g, b, a) }

    public static let white = RGBA(1, 1, 1)
    public static let black = RGBA(0, 0, 0)
    public static let clear = RGBA(0, 0, 0, 0)
}

/// A track color: `base` = clip header / strip, `light` = notes & waveform inside the clip.
public struct TrackColor: Equatable, Sendable {
    public var base: RGBA
    public var light: RGBA

    public init(base: RGBA, light: RGBA) {
        self.base = base
        self.light = light
    }

    init(_ base: String, _ light: String) {
        self.init(base: RGBA(hex: base), light: RGBA(hex: light))
    }
}

/// Every visual token of the web theme (`src/ui/theme.ts`).
public struct Theme: Equatable, Sendable {
    public var background: RGBA
    public var panel: RGBA
    public var lane: RGBA
    public var laneAlt: RGBA
    /// Selected header, active segment.
    public var selected: RGBA
    /// Hover overlay of buttons and toggles.
    public var hover: RGBA
    /// Resting overlay of filled controls: play button, M / S, fader, pan, legend chips.
    public var control: RGBA
    public var border: RGBA
    public var text: RGBA
    public var textDim: RGBA
    public var accent: RGBA
    public var gridBar: RGBA
    public var gridBeat: RGBA
    public var gridSub: RGBA
    public var playhead: RGBA
    public var rulerText: RGBA
    public var keyWhite: RGBA
    public var keyBlack: RGBA
    /// Volume fader knob.
    public var knob: RGBA
    /// Level meter below -12 dB, from -12 to 0 dB, and over 0 dB (also the clip mark).
    public var meterLow = RGBA(hex: "#4cc97a"), meterMid = RGBA(hex: "#e6c34f"), meterHigh = RGBA(hex: "#ef5a50")
    /// A clicked piano key when no track is shown (otherwise it takes the track's color).
    public var keyActive: RGBA
    public var mute: RGBA
    public var solo: RGBA
    /// Error text (transport status).
    public var danger: RGBA
    public var tooltip: RGBA
    public var tooltipText: RGBA
    public var fontSize: CGFloat
    public var radius: CGFloat
    public var clipTint: CGFloat
    public var mutedOpacity: CGFloat
    public var palette: [TrackColor]
    public var isDark: Bool

    public static let defaultPalette: [TrackColor] = [
        TrackColor("#6f8fd0", "#a9c1f5"), // blue
        TrackColor("#a8735a", "#f2b892"), // orange
        TrackColor("#76619f", "#c7a9f2"), // purple
        TrackColor("#5e8c5a", "#a6dc92"), // green
        TrackColor("#8a7a58", "#eedba8"), // sand
        TrackColor("#9a4b5f", "#f0a3b6"), // rose
        TrackColor("#4f8d93", "#94dde3"), // teal
        TrackColor("#9a8a3c", "#ebe08a"), // olive
        TrackColor("#7d5b8e", "#e2a8f0"), // magenta
        TrackColor("#5a7398", "#a3c4ee"), // steel
    ]

    /// Light theme palette: one color per track for strip and notes, same hue order as `defaultPalette`, at least 3:1
    /// contrast against the light lane.
    public static let lightPalette: [TrackColor] = [
        "#3f74d6", "#d2622a", "#8457c9", "#3d8f41", "#b07a08", "#cc3d66", "#15909a", "#83831a", "#ad4cbf", "#4d6d9d",
    ].map { TrackColor($0, $0) }

    public static let dark = Theme(
        background: RGBA(hex: "#141414"), panel: RGBA(hex: "#1c1c1c"), lane: RGBA(hex: "#181818"), laneAlt: RGBA(hex: "#1d1d1d"),
        selected: RGBA(hex: "#2e2e2e"), hover: .rgb(255, 255, 255, 0.09), control: .rgb(255, 255, 255, 0.06), border: RGBA(hex: "#2a2a2a"), text: RGBA(hex: "#e8e8e8"), textDim: RGBA(hex: "#8a8a8a"),
        accent: RGBA(hex: "#8fb0ff"), gridBar: .rgb(255, 255, 255, 0.13), gridBeat: .rgb(255, 255, 255, 0.06),
        gridSub: .rgb(255, 255, 255, 0.025), playhead: RGBA(hex: "#f5f5f5"), rulerText: RGBA(hex: "#cfcfcf"),
        keyWhite: RGBA(hex: "#e4e2dc"), keyBlack: RGBA(hex: "#1a1a1a"), knob: RGBA(hex: "#9a9a9a"), keyActive: RGBA(hex: "#8fb0ff"),
        mute: RGBA(hex: "#e0a74a"), solo: RGBA(hex: "#6cc3ff"), danger: RGBA(hex: "#ff8a80"),
        tooltip: .rgb(10, 10, 10, 0.92), tooltipText: RGBA(hex: "#eeeeee"), fontSize: 13, radius: 6, clipTint: 0.22, mutedOpacity: 0.35,
        palette: defaultPalette, isDark: true)

    public static let light: Theme = {
        var t = dark
        t.background = RGBA(hex: "#f4f4f2")
        t.panel = RGBA(hex: "#ececea")
        t.lane = RGBA(hex: "#fafaf9")
        t.laneAlt = RGBA(hex: "#f1f1ef")
        t.selected = RGBA(hex: "#d9d9d8")
        t.hover = .rgb(0, 0, 0, 0.07)
        t.control = .rgb(0, 0, 0, 0.05)
        t.border = RGBA(hex: "#dcdcd8")
        t.text = RGBA(hex: "#1d1d1d")
        t.textDim = RGBA(hex: "#6e6e6e")
        t.accent = RGBA(hex: "#3d6be0")
        t.gridBar = .rgb(0, 0, 0, 0.14)
        t.gridBeat = .rgb(0, 0, 0, 0.06)
        t.gridSub = .rgb(0, 0, 0, 0.025)
        t.playhead = RGBA(hex: "#1d1d1d")
        t.rulerText = RGBA(hex: "#444444")
        t.keyWhite = RGBA(hex: "#ffffff")
        t.keyBlack = RGBA(hex: "#2b2b2b")
        t.knob = RGBA(hex: "#ffffff")
        t.meterLow = RGBA(hex: "#2e9e57")
        t.meterMid = RGBA(hex: "#c99a12")
        t.meterHigh = RGBA(hex: "#d93a30")
        t.keyActive = RGBA(hex: "#3d6be0")
        t.danger = RGBA(hex: "#c62828")
        t.tooltip = .rgb(255, 255, 255, 0.97)
        t.tooltipText = RGBA(hex: "#1d1d1d")
        t.clipTint = 0.16
        t.palette = lightPalette
        t.isDark = false
        return t
    }()

    /// The look of the VS Code extension (`themeOf` in vscode-extension/webview/main.ts) with VS Code's default dark /
    /// light colors: one background for every surface.
    public static let editorDark = dark.flat(background: RGBA(hex: "#1f1f1f"), foreground: RGBA(hex: "#cccccc"), border: RGBA(hex: "#2b2b2b"))
    public static let editorLight = light.flat(background: .white, foreground: RGBA(hex: "#3b3b3b"), border: RGBA(hex: "#e5e5e5"))

    func flat(background bg: RGBA, foreground fg: RGBA, border: RGBA) -> Theme {
        var t = self
        t.background = bg
        t.panel = bg
        t.lane = bg
        t.laneAlt = bg.mix(fg, 0.035)
        t.selected = bg.mix(fg, 0.08)
        t.border = border
        return t
    }

    /// Theme matching an appearance (dark aqua → dark).
    public static func matching(_ appearance: NSAppearance?) -> Theme {
        let dark = appearance?.bestMatch(from: [.darkAqua, .aqua, .vibrantDark, .vibrantLight]).map { $0 == .darkAqua || $0 == .vibrantDark } ?? true
        return dark ? .editorDark : .editorLight
    }

    // MARK: fonts (the web theme uses the system font at `fontSize`)

    public func font(_ scale: CGFloat = 1, weight: NSFont.Weight = .regular) -> NSFont {
        NSFont.systemFont(ofSize: (fontSize * scale).rounded(), weight: weight)
    }

    public func digitsFont(_ scale: CGFloat = 1, weight: NSFont.Weight = .regular) -> NSFont {
        NSFont.monospacedDigitSystemFont(ofSize: (fontSize * scale).rounded(), weight: weight)
    }

    /// A single color as a track color: a lighter variant for notes on dark lanes.
    public func trackColor(_ spec: TrackColorSpec) -> TrackColor {
        let base = RGBA(hex: spec.base)
        if let l = spec.light { return TrackColor(base: base, light: RGBA(hex: l)) }
        let darkLane = lane.r + lane.g + lane.b < 1.5
        return TrackColor(base: base, light: darkLane ? base.mix(.white, 0.45) : base)
    }

    /// Track color: the track's own color (set in the UI) → palette by index.
    public func colorOf(_ track: MidiTrackData) -> TrackColor {
        if let c = track.color { return trackColor(c) }
        return palette[track.index % palette.count]
    }
}
