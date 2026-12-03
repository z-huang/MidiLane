import AppKit
import QuartzCore
import MidiCanvasCore

/// Display-synced frame callbacks (like requestAnimationFrame). Runs only while someone is subscribed.
public final class FrameClock: NSObject {
    public static let shared = FrameClock()

    private var link: CADisplayLink?
    private var timer: Timer?
    private var callbacks: [(id: Int, fn: () -> Void)] = []
    private var nextId = 0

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
            l.add(to: .main, forMode: .common)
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
