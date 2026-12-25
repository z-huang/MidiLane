import AppKit

// Canvas-2D–style helpers for CoreGraphics in flipped views (origin top-left, like the web canvases).

extension CGContext {
    func setFill(_ c: RGBA) { setFillColor(c.cg) }
    func setStroke(_ c: RGBA) { setStrokeColor(c.cg) }

    func fill(_ rect: CGRect, _ c: RGBA) {
        setFillColor(c.cg)
        fill(rect)
    }

    /// Add a rounded rectangle path; radius clamped to the box. Radii: top-left, top-right, bottom-right, bottom-left.
    func addRoundRect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) {
        addRoundRect(x, y, w, h, (r, r, r, r))
    }

    func addRoundRect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ rr: (CGFloat, CGFloat, CGFloat, CGFloat)) {
        guard w > 0, h > 0 else { return }
        let m = min(w, h) / 2
        let tl = max(0, min(rr.0, m)), tr = max(0, min(rr.1, m)), br = max(0, min(rr.2, m)), bl = max(0, min(rr.3, m))
        move(to: CGPoint(x: x + tl, y: y))
        addLine(to: CGPoint(x: x + w - tr, y: y))
        addArc(tangent1End: CGPoint(x: x + w, y: y), tangent2End: CGPoint(x: x + w, y: y + tr), radius: tr)
        addLine(to: CGPoint(x: x + w, y: y + h - br))
        addArc(tangent1End: CGPoint(x: x + w, y: y + h), tangent2End: CGPoint(x: x + w - br, y: y + h), radius: br)
        addLine(to: CGPoint(x: x + bl, y: y + h))
        addArc(tangent1End: CGPoint(x: x, y: y + h), tangent2End: CGPoint(x: x, y: y + h - bl), radius: bl)
        addLine(to: CGPoint(x: x, y: y + tl))
        addArc(tangent1End: CGPoint(x: x, y: y), tangent2End: CGPoint(x: x + tl, y: y), radius: tl)
        closePath()
    }

    func fillRoundRect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, _ c: RGBA) {
        beginPath()
        addRoundRect(x, y, w, h, r)
        setFill(c)
        fillPath()
    }
}

enum TextAlign { case left, center, right }

/// Text measuring / drawing in the current (flipped) graphics context.
enum Text {
    static func attrs(_ font: NSFont, _ color: RGBA) -> [NSAttributedString.Key: Any] {
        [.font: font, .foregroundColor: color.ns]
    }

    static func width(_ s: String, _ font: NSFont) -> CGFloat {
        (s as NSString).size(withAttributes: [.font: font]).width
    }

    /// Draw `s` with its vertical middle at `cy` (canvas `textBaseline = "middle"`).
    static func draw(_ s: String, x: CGFloat, cy: CGFloat, font: NSFont, color: RGBA, align: TextAlign = .left) {
        let a = attrs(font, color)
        let w = align == .left ? 0 : (s as NSString).size(withAttributes: a).width
        let x0 = align == .left ? x : align == .right ? x - w : x - w / 2
        let h = font.ascender - font.descender
        (s as NSString).draw(at: CGPoint(x: x0, y: cy - h / 2 - (font.leading > 0 ? 0 : 0)), withAttributes: a)
    }

    /// Draw `s` with its baseline at `y`.
    static func draw(_ s: String, x: CGFloat, baseline y: CGFloat, font: NSFont, color: RGBA, align: TextAlign = .left) {
        let a = attrs(font, color)
        let w = align == .left ? 0 : (s as NSString).size(withAttributes: a).width
        let x0 = align == .left ? x : align == .right ? x - w : x - w / 2
        (s as NSString).draw(at: CGPoint(x: x0, y: y - font.ascender), withAttributes: a)
    }

    /// `s` cut with an ellipsis so it fits in `maxW`.
    static func fit(_ s: String, _ font: NSFont, _ maxW: CGFloat) -> String {
        if maxW <= 0 { return "" }
        if width(s, font) <= maxW { return s }
        let chars = Array(s)
        var lo = 0, hi = chars.count
        while lo < hi {
            let mid = (lo + hi + 1) >> 1
            if width(String(chars[0..<mid]) + "…", font) <= maxW { lo = mid } else { hi = mid - 1 }
        }
        return lo > 0 ? String(chars[0..<lo]) + "…" : ""
    }
}

/// Transport icons: the web library's 24×24 SVG icons, drawn at 16 px (stroke 2 → 1.33 px).
public enum Icon: CaseIterable {
    case play, pause, stop, rewind, loop, abLoop, zoomIn, zoomOut, zoomComfort, fit, follow, metronome, sidebar, close, layoutTracks, layoutRoll, layoutFalling

    /// Draw centered in `rect` (16×16 by default) with `color`.
    func draw(in ctx: CGContext, center: CGPoint, color: RGBA, size: CGFloat = 16) {
        ctx.saveGState()
        let s = size / 24
        ctx.translateBy(x: center.x - size / 2, y: center.y - size / 2)
        ctx.scaleBy(x: s, y: s)
        ctx.setFill(color)
        ctx.setStroke(color)
        ctx.setLineWidth(2)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        func line(_ pts: [(CGFloat, CGFloat)]) {
            ctx.move(to: CGPoint(x: pts[0].0, y: pts[0].1))
            for p in pts.dropFirst() { ctx.addLine(to: CGPoint(x: p.0, y: p.1)) }
        }
        func magnifier() {
            ctx.addEllipse(in: CGRect(x: 4, y: 4, width: 14, height: 14))
            line([(21, 21), (16.7, 16.7)])
        }
        switch self {
        case .play:
            line([(7, 5.5), (7, 18.5), (18, 12)])
            ctx.closePath()
            ctx.fillPath()
        case .pause:
            ctx.addRoundRect(6.5, 5, 4, 14, 1)
            ctx.addRoundRect(13.5, 5, 4, 14, 1)
            ctx.fillPath()
        case .stop:
            ctx.addRoundRect(6.5, 6.5, 11, 11, 1.5)
            ctx.fillPath()
        case .rewind:
            line([(6, 5), (6, 19)])
            ctx.strokePath()
            line([(19, 5.5), (19, 18.5), (9, 12)])
            ctx.closePath()
            ctx.drawPath(using: .fillStroke)
        case .loop:
            line([(17, 2), (21, 6), (17, 10)])
            ctx.move(to: CGPoint(x: 3, y: 11)); ctx.addLine(to: CGPoint(x: 3, y: 10))
            ctx.addArc(tangent1End: CGPoint(x: 3, y: 6), tangent2End: CGPoint(x: 7, y: 6), radius: 4)
            ctx.addLine(to: CGPoint(x: 21, y: 6))
            line([(7, 22), (3, 18), (7, 14)])
            ctx.move(to: CGPoint(x: 21, y: 13)); ctx.addLine(to: CGPoint(x: 21, y: 14))
            ctx.addArc(tangent1End: CGPoint(x: 21, y: 18), tangent2End: CGPoint(x: 17, y: 18), radius: 4)
            ctx.addLine(to: CGPoint(x: 3, y: 18))
            ctx.strokePath()
        case .abLoop: // the letters A and B
            Self.letterA(ctx)
            Self.letterB(ctx)
        case .zoomIn:
            magnifier()
            line([(11, 8), (11, 14)]); line([(8, 11), (14, 11)])
            ctx.strokePath()
        case .zoomOut:
            magnifier()
            line([(8, 11), (14, 11)])
            ctx.strokePath()
        case .zoomComfort: // "1:1"
            line([(5, 9), (7.5, 7), (7.5, 18)])
            line([(16.5, 9), (19, 7), (19, 18)])
            ctx.strokePath()
            for y in [10.5, 15.5] as [CGFloat] { ctx.fillEllipse(in: CGRect(x: 10.7, y: y - 1.3, width: 2.6, height: 2.6)) }
        case .fit: // arrows out to both edges
            line([(3, 5), (3, 19)]); line([(21, 5), (21, 19)])
            line([(7, 12), (17, 12)])
            line([(10, 9), (7, 12), (10, 15)]); line([(14, 9), (17, 12), (14, 15)])
            ctx.strokePath()
        case .follow: // the playhead held between two arrows
            line([(8.5, 3), (15.5, 3), (15.5, 6), (12, 9.5), (8.5, 6)])
            ctx.closePath()
            ctx.drawPath(using: .fillStroke)
            line([(12, 9.5), (12, 21)])
            line([(3, 10.5), (7, 14.5), (3, 18.5)]); line([(21, 10.5), (17, 14.5), (21, 18.5)])
            ctx.strokePath()
        case .close:
            line([(6, 6), (18, 18)]); line([(18, 6), (6, 18)])
            ctx.strokePath()
        case .metronome:
            line([(9.5, 3), (14.5, 3), (18.5, 21), (5.5, 21)])
            ctx.closePath()
            line([(12, 16), (17, 7)])
            line([(7.2, 14), (16.8, 14)])
            ctx.strokePath()
        case .sidebar:
            ctx.addRoundRect(3, 4, 18, 16, 2)
            line([(9, 4), (9, 20)])
            ctx.strokePath()
        case .layoutTracks: // track headers with a clip each
            for y in [5, 12, 19] as [CGFloat] { line([(3, y), (4, y)]) }
            line([(9, 5), (16, 5)]); line([(13, 12), (21, 12)]); line([(9, 19), (18, 19)])
            ctx.strokePath()
        case .layoutRoll: // keys on the left, notes beside them
            ctx.addRoundRect(3, 3, 7, 18, 1.5)
            line([(3, 9), (10, 9)]); line([(3, 15), (10, 15)])
            line([(14, 6), (17, 6)]); line([(17, 12), (21, 12)]); line([(14, 18), (18, 18)])
            ctx.strokePath()
        case .layoutFalling: // keys at the bottom, notes above them
            ctx.addRoundRect(3, 14, 18, 7, 1.5)
            line([(9, 14), (9, 21)]); line([(15, 14), (15, 21)])
            line([(6, 7), (6, 10)]); line([(12, 3), (12, 7)]); line([(18, 6), (18, 10)])
            ctx.strokePath()
        }
        ctx.restoreGState()
    }

    private static func letterA(_ ctx: CGContext) {
        ctx.move(to: CGPoint(x: 2, y: 18)); ctx.addLine(to: CGPoint(x: 6, y: 6)); ctx.addLine(to: CGPoint(x: 10, y: 18))
        ctx.move(to: CGPoint(x: 3.4, y: 14)); ctx.addLine(to: CGPoint(x: 8.6, y: 14))
        ctx.strokePath()
    }

    private static func letterB(_ ctx: CGContext) {
        ctx.move(to: CGPoint(x: 14.5, y: 11.8))
        ctx.addLine(to: CGPoint(x: 14.5, y: 6))
        ctx.addLine(to: CGPoint(x: 18, y: 6))
        ctx.addArc(center: CGPoint(x: 18, y: 8.9), radius: 2.9, startAngle: -.pi / 2, endAngle: .pi / 2, clockwise: false)
        ctx.addLine(to: CGPoint(x: 14.5, y: 11.8))
        ctx.addLine(to: CGPoint(x: 14.5, y: 18))
        ctx.addLine(to: CGPoint(x: 18.3, y: 18))
        ctx.addArc(center: CGPoint(x: 18.3, y: 14.9), radius: 3.1, startAngle: .pi / 2, endAngle: -.pi / 2, clockwise: true)
        ctx.strokePath()
    }

    /// The A–B loop icon while only the start is set: A lit, B faint.
    static func drawLoopMarked(in ctx: CGContext, center: CGPoint, accent: RGBA, rest: RGBA) {
        ctx.saveGState()
        ctx.translateBy(x: center.x - 8, y: center.y - 8)
        ctx.scaleBy(x: 16.0 / 24, y: 16.0 / 24)
        ctx.setLineWidth(2)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.setStroke(accent)
        letterA(ctx)
        ctx.setStroke(rest.alpha(rest.a * 0.35))
        letterB(ctx)
        ctx.restoreGState()
    }
}

/// m:ss.s (or m:ss), like the web `formatTime`.
public func formatTime(_ t: Double, ms: Bool = true) -> String {
    var t = max(0, t)
    if ms { t = (t * 10).rounded() / 10 }
    let m = Int(t / 60)
    let s = t - Double(m) * 60
    if ms {
        let str = String(format: "%.1f", s)
        return "\(m):" + (str.count < 4 ? "0" + str : str)
    }
    return String(format: "%d:%02d", m, Int(s))
}

func easeOut(_ p: Double) -> Double { 1 - pow(1 - p, 3) }
