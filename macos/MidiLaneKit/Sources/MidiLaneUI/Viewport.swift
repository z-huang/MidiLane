import Foundation
import MidiLaneCore

/// How the view follows the playhead (see `src/ui/viewport.ts`).
public enum FollowMode: String, Sendable {
    /// The playhead settles at `followAnchor` and the content scrolls under it.
    case anchor
    /// Jump a page when the playhead reaches the right edge.
    case page
    case center
    case off
}

/// Horizontal time window shared by views: zoom (px per second), scroll, follow. Port of `src/ui/viewport.ts`.
public final class Viewport {
    public let onChange = Signal<Void>()
    /// `follow` changed through `toggleFollow` / `stopFollowing`.
    public let onFollow = Signal<Void>()

    public var pxPerSecond: Double = 100
    /// Time at the left edge of the content area.
    public var scrollTime: Double = 0
    /// Content width (px) of the narrowest view sharing this viewport.
    public private(set) var width: Double = 0
    public private(set) var duration: Double = 0
    public var follow: FollowMode
    public var followAnchor: Double
    public var followCatchUp: Double
    public var comfortPxPerSecond: Double
    /// Animated zoom duration (seconds). 0 = jump.
    public var zoomAnimation: Double
    /// True while the user drags a timeline; following pauses meanwhile.
    public var interacting = false
    public let maxPxPerSecond: Double
    public let tailPadding: Double

    private var fitted = true
    private var widths: [ObjectIdentifier: Double] = [:]
    private var lastFollowTime = Double.nan
    private var lastFollowWall = 0.0

    public init(follow: FollowMode = .anchor, followAnchor: Double = 0.25, followCatchUp: Double = 1, comfortPxPerSecond: Double = 80,
                zoomAnimation: Double = 0.25, maxPxPerSecond: Double = 1500, tailPadding: Double = 1) {
        self.follow = follow
        self.followAnchor = followAnchor
        self.followCatchUp = followCatchUp
        self.comfortPxPerSecond = comfortPxPerSecond
        self.zoomAnimation = zoomAnimation
        self.maxPxPerSecond = maxPxPerSecond
        self.tailPadding = tailPadding
    }

    /// Views report their content width; the narrowest wins.
    public func reportWidth(_ view: AnyObject, _ w: Double) {
        guard w > 0 else { return }
        widths[ObjectIdentifier(view)] = w
        applyWidth()
    }

    public func detach(_ view: AnyObject) {
        if widths.removeValue(forKey: ObjectIdentifier(view)) != nil { applyWidth() }
    }

    private func applyWidth() {
        guard let w = widths.values.min(), w != width else { return }
        let wasFit = fitted
        width = w
        if wasFit || pxPerSecond < minPxPerSecond { fit(emit: false) } else { clamp() }
        onChange.emit()
    }

    public var minPxPerSecond: Double {
        guard width > 0 else { return 1 }
        return min(maxPxPerSecond, width / (max(0, duration) + max(0.5, tailPadding)))
    }

    public var endTime: Double { scrollTime + width / pxPerSecond }
    public func timeToX(_ t: Double) -> Double { (t - scrollTime) * pxPerSecond }
    public func xToTime(_ x: Double) -> Double { scrollTime + x / pxPerSecond }

    /// Set the timeline length and fit. `keepView`: stay at the zoom and scroll position, as far as the new length allows.
    public func setDuration(_ d: Double, keepView: Bool = false) {
        duration = d
        if keepView, !fitted, !animating, pxPerSecond > minPxPerSecond { clamp() } else { fit(emit: false) }
        onChange.emit()
    }

    // MARK: zoom

    private struct Tween {
        var target: (s: Double, pps: Double)
        var fitted: Bool
        var sub: Subscription
    }
    private var tween: Tween?
    /// While a zoom animation emits `onChange`: the view a few frames from now (at the end: the final one). Views then
    /// stretch what they have drawn instead of redrawing it all.
    private(set) var glideAhead: ZoomGlide?
    static let glideLead = 0.04
    /// Cubic ease in-out of zoom animations.
    static func ease(_ k: Double) -> Double { k < 0.5 ? 4 * k * k * k : 1 - pow(-2 * k + 2, 3) / 2 }

    public var animating: Bool { tween != nil }

    private func stopTween() {
        tween?.sub.cancel()
        tween = nil
    }

    /// True while the whole timeline fits (after `fit`, or zoomed out all the way).
    public var isFitted: Bool { fitted }

    /// Whole song ⇄ readable zoom around `time` (the Z shortcut).
    public func toggleZoom(_ time: Double? = nil, animate: Bool = false) {
        // mid-animation `fitted` is false: go by where the animation is headed, so a second press reverses it
        let isFit = tween.map { $0.fitted } ?? fitted
        if isFit { zoomComfort(time, animate: animate) } else { fit(animate: animate) }
    }

    /// Zoom so the whole timeline fits.
    public func fit(emit: Bool = true, animate: Bool = false) {
        if animate && emit { return animateTo(0, minPxPerSecond, fitted: true) }
        stopTween()
        pxPerSecond = minPxPerSecond
        scrollTime = 0
        fitted = true
        if emit { onChange.emit() }
    }

    /// Zoom to `comfortPxPerSecond` keeping `time` (the playhead) where it is, or at the follow anchor when off screen.
    public func zoomComfort(_ time: Double? = nil, animate: Bool = false) {
        guard width > 0 else { return }
        let target = max(minPxPerSecond, min(maxPxPerSecond, comfortPxPerSecond))
        let (s, pps) = baseView(animate)
        if abs(pps - target) <= target * 1e-6 { return }
        if target <= minPxPerSecond + 1e-9 { return fit(emit: true, animate: animate) }
        guard let time else { return zoom(target / pps, animate: animate) }
        let end = s + width / pps
        let frac = time >= s && time <= end ? (time - s) / (end - s) : max(0, min(1, followAnchor))
        setView(time - (frac * width) / target, target, animate: animate)
    }

    /// Zoom by `factor` keeping `anchor` (time) under the same x.
    public func zoom(_ factor: Double, anchor: Double? = nil, animate: Bool = false) {
        let (s, pps) = baseView(animate)
        let a = anchor ?? s + width / pps / 2
        let x = (a - s) * pps
        let next = max(minPxPerSecond, min(maxPxPerSecond, pps * factor))
        if next == pps { return }
        let fittedNow = next <= minPxPerSecond + 1e-9
        let scroll = clampScroll(a - x / next, next)
        if animate { return animateTo(scroll, next, fitted: fittedNow) }
        stopTween()
        pxPerSecond = next
        scrollTime = scroll
        fitted = fittedNow
        onChange.emit()
    }

    public func setView(_ scroll: Double, _ pps: Double? = nil, animate: Bool = false) {
        let p = max(minPxPerSecond, min(maxPxPerSecond, pps ?? pxPerSecond))
        let s = clampScroll(scroll, p)
        if animate { return animateTo(s, p, fitted: false) }
        stopTween()
        pxPerSecond = p
        scrollTime = s
        fitted = false
        onChange.emit()
    }

    private func baseView(_ animate: Bool) -> (Double, Double) {
        if animate, let t = tween?.target { return (t.s, t.pps) }
        return (scrollTime, pxPerSecond)
    }

    /// Glide to (scroll, pps), zooming geometrically about the point that sits at the same x in both views.
    private func animateTo(_ s1: Double, _ p1: Double, fitted f: Bool) {
        let ms = zoomAnimation
        guard ms > 0, width > 0 else {
            stopTween()
            pxPerSecond = p1
            scrollTime = s1
            fitted = f
            onChange.emit()
            return
        }
        stopTween()
        let s0 = scrollTime, v0 = 1 / pxPerSecond, v1 = 1 / p1
        let pan = abs(v0 - v1) < v1 * 1e-6
        let fx = pan ? 0 : (s1 * v0 - s0 * v1) / (v0 - v1)
        let t0 = now()
        fitted = false
        func view(at t: Double) -> (start: Double, pps: Double) {
            let k = min(1, (t - t0) / ms)
            if k >= 1 { return (s1, p1) }
            let e = Self.ease(k)
            let v = v0 * pow(v1 / v0, e)
            return (pan ? s0 + (s1 - s0) * e : fx - ((fx - s0) * v) / v0, 1 / v)
        }
        let sub = FrameClock.shared.add { [weak self] in
            guard let self else { return }
            let t = now()
            if t - t0 >= ms {
                self.stopTween()
                self.fitted = f
            }
            (self.scrollTime, self.pxPerSecond) = view(at: t)
            let next = view(at: t + Self.glideLead)
            self.glideAhead = ZoomGlide(start: next.start, pps: next.pps, endPps: p1)
            self.onChange.emit()
            self.glideAhead = nil
        }
        tween = Tween(target: (s1, p1), fitted: f, sub: sub)
    }

    // MARK: follow on / off

    /// The mode `toggleFollow` turns back on.
    private var lastFollow = FollowMode.anchor
    private var lastHand = -Double.infinity
    /// Ignoring a scroll that was under way when following was turned on, until it pauses.
    private var ignoreHand = false
    /// Hand-scroll events closer together than this belong to one gesture (trackpad momentum included), in seconds.
    private static let handGap = 0.15

    /// Turn following the playhead off, or back on in the mode it had (the follow button, F key).
    public func toggleFollow() {
        if follow != .off { return stopFollowing() }
        follow = lastFollow
        // turned on while momentum still comes in: its next event would turn following straight back off
        ignoreHand = now() - lastHand < Self.handGap
        onFollow.emit()
    }

    public func stopFollowing() {
        guard follow != .off else { return }
        lastFollow = follow
        follow = .off
        onFollow.emit()
    }

    /// Scroll for a user gesture. During playback this turns following off, which would otherwise pull the view
    /// straight back to the playhead.
    public func scrollByHand(_ dx: Double, playing: Bool) {
        let t = now()
        let gap = t - lastHand
        lastHand = t
        if ignoreHand {
            if gap < Self.handGap { return }
            ignoreHand = false
        }
        if playing, dx != 0 { stopFollowing() }
        scrollBy(dx)
    }

    public func scrollBy(_ dx: Double) {
        stopTween()
        let prev = scrollTime
        scrollTime += dx / pxPerSecond
        clamp()
        if prev != scrollTime {
            fitted = false
            onChange.emit()
        }
    }

    private func clampScroll(_ scroll: Double, _ pps: Double) -> Double {
        let mx = max(0, duration + tailPadding - width / pps)
        return max(0, min(mx, scroll))
    }

    private func clamp() {
        let mx = max(0, duration + tailPadding - width / pxPerSecond)
        scrollTime = max(0, min(mx, scrollTime))
    }

    /// Keep `time` visible according to `follow`. Returns true if the view moved.
    @discardableResult
    public func followTime(_ time: Double) -> Bool {
        if follow == .off || width <= 0 || fitted || interacting || animating { return false }
        let visible = width / pxPerSecond
        if visible >= duration + tailPadding - 1e-6 { return false }
        let prev = scrollTime
        switch follow {
        case .anchor: followAnchorStep(time, visible)
        case .center: scrollTime = time - visible / 2
        case .page:
            if time < scrollTime || time > scrollTime + visible * 0.95 { scrollTime = time - visible * 0.05 }
        case .off: break
        }
        clamp()
        if prev != scrollTime {
            onChange.emit()
            return true
        }
        return false
    }

    private func followAnchorStep(_ time: Double, _ visible: Double) {
        let t = now()
        let gap = max(0, t - lastFollowWall)
        let dt = gap > 0.1 ? 1.0 / 60 : gap
        let advance = time - lastFollowTime
        lastFollowWall = t
        lastFollowTime = time
        let anchorX = max(0, min(1, followAnchor)) * visible
        let offset = time - (scrollTime + anchorX)
        if time < scrollTime || time > scrollTime + visible {
            scrollTime = time - anchorX
        } else if offset > 0 {
            let pace = advance > 0 && advance < 1 ? min(advance, offset) : 0
            let k = 1 - exp(-dt / max(0.01, followCatchUp))
            scrollTime += pace + (offset - pace) * k
        }
    }
}
