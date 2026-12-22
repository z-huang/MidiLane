import AppKit
import QuartzCore
import MidiLaneCore

/// Display-synced frame callbacks (like requestAnimationFrame), at the full rate of the screen (120 Hz on ProMotion).
/// Runs only while someone is subscribed.
public final class FrameClock: NSObject {
    public static let shared = FrameClock()

    private var link: CADisplayLink?
    private var timer: Timer?
    private var callbacks: [(id: Int, fn: () -> Void)] = []
    private var nextId = 0
    private var screen: CGDirectDisplayID?

    override private init() {
        super.init()
        // follow the key window to a screen with another rate
        for name in [NSWindow.didChangeScreenNotification, NSWindow.didBecomeKeyNotification, NSApplication.didChangeScreenParametersNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(screenChanged), name: name, object: nil)
        }
    }

    /// Ask for every refresh: without a range the system may pick a lower rate.
    static func frameRates(maximum fps: Int) -> CAFrameRateRange {
        let top = Float(max(fps, 60))
        return CAFrameRateRange(minimum: min(80, top), maximum: top, preferred: top)
    }

    /// The running display link's rates (tests).
    var rates: CAFrameRateRange? { link?.preferredFrameRateRange }

    private static func id(_ s: NSScreen?) -> CGDirectDisplayID? {
        s?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
    }

    @objc private func screenChanged() {
        guard link != nil, let s = NSScreen.main, Self.id(s) != screen || link?.preferredFrameRateRange != Self.frameRates(maximum: s.maximumFramesPerSecond) else { return }
        stop()
        startIfNeeded()
    }

    /// Call `fn` every frame until the subscription is released.
    public func add(_ fn: @escaping () -> Void) -> Subscription {
        let id = nextId
        nextId += 1
        callbacks.append((id, fn))
        startIfNeeded()
        return Subscription { [weak self] in
            guard let self else { return }
            self.callbacks.removeAll { $0.id == id }
            if self.callbacks.isEmpty { self.stop() }
        }
    }

    /// Run `fn` once on the next frame.
    public func once(_ fn: @escaping () -> Void) {
        var sub: Subscription?
        sub = add {
            sub?.cancel()
            sub = nil
            fn()
        }
    }

    private func startIfNeeded() {
        guard link == nil, timer == nil else { return }
        if let screen = NSScreen.main ?? NSScreen.screens.first {
            let l = screen.displayLink(target: self, selector: #selector(frame))
            l.preferredFrameRateRange = Self.frameRates(maximum: screen.maximumFramesPerSecond)
            l.add(to: .main, forMode: .common)
            self.screen = Self.id(screen)
            link = l
        } else {
            let t = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.frame() }
            RunLoop.main.add(t, forMode: .common)
            timer = t
        }
    }

    private func stop() {
        link?.invalidate()
        link = nil
        timer?.invalidate()
        timer = nil
    }

    @objc private func frame() {
        for c in callbacks { c.fn() }
    }
}

/// Seconds on a monotonic clock (performance.now() / 1000).
func now() -> Double { CACurrentMediaTime() }
