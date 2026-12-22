import AppKit
import CoreGraphics
import MidiLaneCore

/// A small piano-roll picture of a song, for Finder icons (the Quick Look thumbnail extension), the Now Playing
/// artwork and `mlrender`.
/// Plain CoreGraphics, no views: a keyboard strip on the left and the notes of the first seconds,
/// colored like the piano roll. Drawn in y-up coordinates (a default CGContext / Quick Look's drawing context).
public enum MidiThumbnail {
    /// Width / height of the picture.
    public static let aspect: CGFloat = 4.0 / 3.0

    /// The largest `aspect` rectangle inside `maximum` (what Quick Look asks for), in whole points.
    public static func size(fitting maximum: CGSize) -> CGSize {
        guard maximum.width > 0, maximum.height > 0 else { return .zero }
        let w = min(maximum.width, maximum.height * aspect)
        return CGSize(width: w.rounded(.down), height: (w / aspect).rounded(.down))
    }

    /// What the picture shows: a time window and a pitch range.
    public struct Span: Equatable {
        public var start: Double
        public var end: Double
        public var lo: Int
        public var hi: Int
    }

    /// Drums are left out when the song has anything else: their rows would only make the other notes smaller.
    static func tracks(of song: MidiSong) -> [MidiTrackData] {
        let pitched = song.tracks.filter { !$0.isDrum && !$0.notes.isEmpty }
        return pitched.isEmpty ? song.tracks : pitched
    }

    /// The window starts at the first note and lasts at most `maxDuration` seconds, so that single notes can be told
    /// apart in an icon. The pitch range covers the notes in that window, padded, at least `minPitchSpan` semitones (a
    /// one-note melody shouldn't fill the icon with fat bars) and at most `maxPitchSpan`: of a wider range, the part
    /// with the most notes. Nil without notes.
    public static func span(of song: MidiSong, maxDuration: Double = 10, minPitchSpan: Int = 24, maxPitchSpan: Int = 36) -> Span? {
        let notes = tracks(of: song).flatMap(\.notes)
        guard let first = notes.map(\.start).min() else { return nil }
        let end = min(first + maxDuration, max(notes.map(\.end).max() ?? first, first + 1))
        var counts = [Int](repeating: 0, count: 128)
        for n in notes where n.start < end { counts[min(127, max(0, n.pitch))] += 1 }
        var lo = (counts.firstIndex { $0 > 0 } ?? 60) - 1
        var hi = (counts.lastIndex { $0 > 0 } ?? 60) + 1
        if hi - lo + 1 > maxPitchSpan {
            func inside(_ from: Int) -> Int { (from..<from + maxPitchSpan).reduce(0) { $0 + (counts.indices.contains($1) ? counts[$1] : 0) } }
            // the highest of equally good windows: the melody is on top
            lo = (lo...(hi - maxPitchSpan + 1)).max { (inside($0), $0) < (inside($1), $1) } ?? lo
            hi = lo + maxPitchSpan - 1
        }
        if hi - lo + 1 < minPitchSpan {
            let extra = minPitchSpan - (hi - lo + 1)
            lo -= extra / 2
            hi += extra - extra / 2
        }
        if lo < 0 { hi = min(127, hi - lo); lo = 0 }
        if hi > 127 { lo = max(0, lo - (hi - 127)); hi = 127 }
        return Span(start: first, end: end, lo: lo, hi: hi)
    }

    private static let blackKeys: Set<Int> = [1, 3, 6, 8, 10]

    /// Draws the picture filling `rect` of `ctx` (y up). A song without notes gets the empty roll.
    /// `rounded: false` fills the corners too (for places that round the picture themselves).
    public static func draw(_ song: MidiSong, in ctx: CGContext, rect: CGRect, theme: Theme = .dark, rounded: Bool = true) {
        let radius = rounded ? (min(rect.width, rect.height) * 0.07).rounded() : 0
        ctx.saveGState()
        defer { ctx.restoreGState() }
        ctx.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
        ctx.clip()
        ctx.setFillColor(theme.lane.cg)
        ctx.fill(rect)

        let span = span(of: song) ?? Span(start: 0, end: 1, lo: 48, hi: 71)
        let rows = CGFloat(span.hi - span.lo + 1)
        let rowH = rect.height / rows
        let keysW = max(4, (rect.width * 0.08).rounded())
        let roll = CGRect(x: rect.minX + keysW, y: rect.minY, width: rect.width - keysW, height: rect.height)
        func rowY(_ pitch: Int) -> CGFloat { rect.minY + CGFloat(pitch - span.lo) * rowH }

        // Black-key rows a shade darker, a line under each C (only where rows are tall enough to read).
        let bandColor = theme.isDark ? RGBA.black.alpha(0.18) : RGBA.black.alpha(0.05)
        ctx.setFillColor(bandColor.cg)
        for p in span.lo...span.hi where blackKeys.contains(p % 12) {
            ctx.fill(CGRect(x: roll.minX, y: rowY(p), width: roll.width, height: rowH))
        }
        if rowH >= 1.5 {
            ctx.setFillColor(theme.gridBeat.cg)
            for p in span.lo...span.hi where p % 12 == 0 {
                ctx.fill(CGRect(x: roll.minX, y: rowY(p), width: roll.width, height: max(0.5, rowH * 0.08)))
            }
        }

        // Keyboard: white keys, black keys as shorter bars, a border between keyboard and roll.
        ctx.setFillColor(theme.keyWhite.cg)
        ctx.fill(CGRect(x: rect.minX, y: rect.minY, width: keysW, height: rect.height))
        ctx.setFillColor(theme.keyBlack.cg)
        for p in span.lo...span.hi where blackKeys.contains(p % 12) {
            ctx.fill(CGRect(x: rect.minX, y: rowY(p), width: keysW * 0.6, height: rowH))
        }
        if rowH >= 2 {
            ctx.setFillColor(theme.keyBlack.alpha(0.35).cg)
            for p in span.lo...span.hi where p % 12 == 0 || p % 12 == 5 {
                ctx.fill(CGRect(x: rect.minX, y: rowY(p), width: keysW, height: max(0.5, rowH * 0.1)))
            }
        }
        ctx.setFillColor(theme.border.cg)
        ctx.fill(CGRect(x: roll.minX - 0.5, y: rect.minY, width: 1, height: rect.height))

        // Notes: track color (light variant on dark lanes), opacity a little by velocity, drums as short ticks. In small
        // icons they are thicker than their row, and a gap keeps repeated notes apart.
        let pad = max(1, roll.width * 0.015)
        let pps = (roll.width - 2 * pad) / CGFloat(span.end - span.start)
        let noteH = max(rowH * 0.9, rect.height * 0.045, 1)
        let gap = min(1, rect.width * 0.006)
        for track in tracks(of: song) {
            let color = theme.colorOf(track)
            let base = theme.isDark ? color.light : color.base
            for n in track.notes where n.start < span.end && n.end > span.start && (span.lo...span.hi).contains(n.pitch) {
                let x = roll.minX + pad + CGFloat(n.start - span.start) * pps
                var w = CGFloat(min(n.end, span.end) - max(n.start, span.start)) * pps - gap
                if track.isDrum { w = min(w, noteH) }
                w = max(w, noteH * 0.6)
                let r = min(w, noteH) * 0.25
                ctx.setFillColor(base.alpha(0.75 + 0.25 * CGFloat(n.velocity) / 127).cg)
                ctx.addPath(CGPath(roundedRect: CGRect(x: x, y: rowY(n.pitch) + (rowH - noteH) / 2, width: w, height: noteH),
                                   cornerWidth: r, cornerHeight: r, transform: nil))
                ctx.fillPath()
            }
        }
    }

    /// The picture as a bitmap of `size` points at `scale` (for Now Playing, `mlrender` and tests).
    public static func image(_ song: MidiSong, size: CGSize, scale: CGFloat = 2, theme: Theme = .dark, rounded: Bool = true) -> CGImage? {
        let pw = Int(size.width * scale), ph = Int(size.height * scale)
        guard pw > 0, ph > 0,
              let ctx = CGContext(data: nil, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.scaleBy(x: scale, y: scale)
        draw(song, in: ctx, rect: CGRect(origin: .zero, size: size), theme: theme, rounded: rounded)
        return ctx.makeImage()
    }
}
