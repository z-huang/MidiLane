import AppKit
import MidiCanvasCore

/// Ruler / grid unit.
public enum TimeUnit: Sendable { case bars, seconds }

/// Finest grid level drawn in lanes.
public enum GridDetail: Sendable { case bar, beat, sub }

struct GridSpec {
    struct Line {
        var x: Double
        var level: Int
        var label: String?
    }
    var lines: [Line] = []
}

private let secondSteps: [Double] = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

/// Grid lines for the visible range (port of `computeGrid`).
func computeGrid(_ vp: Viewport, _ tempo: TempoMap, _ unit: TimeUnit, subdivision: Int = 4, minLabelPx: Double = 44, width: Double? = nil) -> GridSpec {
    computeGrid(start: vp.scrollTime, pxPerSecond: vp.pxPerSecond, width: width ?? vp.width, tempo, unit, subdivision: subdivision, minLabelPx: minLabelPx)
}

/// Grid lines for `width` px starting at `start` (x = (t - start) · pxPerSecond).
func computeGrid(start: Double, pxPerSecond pps: Double, width w: Double, _ tempo: TempoMap, _ unit: TimeUnit, subdivision: Int = 4, minLabelPx: Double = 44) -> GridSpec {
    let t0 = start, t1 = start + w / max(1e-9, pps)
    func toX(_ t: Double) -> Double { (t - start) * pps }
    var spec = GridSpec()
    if unit == .seconds {
        let step = secondSteps.first { $0 * pps >= minLabelPx * 1.3 } ?? 600
        let minor = step / (step >= 1 && step.truncatingRemainder(dividingBy: 5) == 0 ? 5 : 4)
        var t = floor(t0 / minor) * minor
        while t <= t1 + minor {
            let isMajor = abs(t / step - (t / step).rounded()) < 1e-6
            spec.lines.append(.init(x: toX(t), level: isMajor ? 0 : minor * pps >= 10 ? 1 : 2,
                                    label: isMajor ? formatSec(t, step) : nil))
            t += minor
        }
        return spec
    }
    let secPerBar = tempo.secondsPerBarAt((t0 + t1) / 2)
    let pxPerBar = secPerBar * pps
    var barStep = 1
    while pxPerBar * Double(barStep) < 14 { barStep *= 2 }
    var labelStep = barStep
    while pxPerBar * Double(labelStep) < minLabelPx { labelStep *= 2 }
    let beatsPerBar = tempo.timeSignatureAtTick(tempo.timeToTick(t0)).numerator
    let pxPerBeat = pxPerBar / Double(beatsPerBar)
    let showBeats = barStep == 1 && pxPerBeat >= 8
    var sub = 1
    for s in [subdivision, 4, 2] where s > 1 && s <= subdivision && pxPerBeat / Double(s) >= 7 {
        sub = s
        break
    }
    for g in tempo.gridLines(t0, t1, subdivision: showBeats ? sub : 0, barStep: barStep, includeBeats: showBeats) {
        spec.lines.append(.init(x: toX(g.time), level: g.level,
                                label: g.level == 0 && (g.bar - 1) % labelStep == 0 ? String(g.bar) : nil))
    }
    return spec
}

private func formatSec(_ t: Double, _ step: Double) -> String {
    if step < 1 { return String(format: step < 0.1 ? "%.2fs" : "%.1fs", t) }
    if t < 60 && step < 60 { return "\(Int(t.rounded()))s" }
    return formatTime(t, ms: false)
}

/// Vertical grid lines between y0 and y1.
func drawGrid(_ ctx: CGContext, _ grid: GridSpec, _ theme: Theme, _ y0: CGFloat, _ y1: CGFloat, _ detail: GridDetail = .sub) {
    let colors = [theme.gridBar, theme.gridBeat, theme.gridSub]
    let maxLevel = detail == .bar ? 0 : detail == .beat ? 1 : 2
    for level in stride(from: maxLevel, through: 0, by: -1) {
        ctx.setFill(colors[level])
        for l in grid.lines where l.level == level {
            ctx.fill(CGRect(x: CGFloat(l.x).rounded(), y: y0, width: 1, height: y1 - y0))
        }
    }
}

/// Ruler: labels + ticks (port of `drawRuler`).
func drawRuler(_ ctx: CGContext, _ grid: GridSpec, _ theme: Theme, _ width: CGFloat, _ height: CGFloat) {
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height), theme.panel)
    let font = theme.font(1.05)
    for l in grid.lines {
        let x = CGFloat(l.x).rounded()
        if x < -40 || x > width + 1 { continue }
        if l.level == 0 {
            let top: CGFloat = l.label != nil ? 4 : height * 0.55
            ctx.fill(CGRect(x: x, y: top, width: 1, height: height - top), theme.gridBar)
            if let label = l.label {
                Text.draw(label, x: x + 6, cy: height / 2, font: font, color: theme.rulerText)
            }
        } else if l.level == 1 {
            ctx.fill(CGRect(x: x, y: height * 0.72, width: 1, height: height * 0.28), theme.gridBeat)
        }
    }
    ctx.fill(CGRect(x: 0, y: height - 1, width: width, height: 1), theme.border)
}
