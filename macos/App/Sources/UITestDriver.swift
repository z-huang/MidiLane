#if DEBUG
import AppKit
import MidiLaneCore
import MidiLaneUI

/// Debug-only UI test driver: `-uitest <dir>` replays a scripted session inside the app (synthesized mouse /
/// scroll / key events sent to the window, so no Accessibility permission is needed) and saves a PNG of the
/// window content after every step. Used to check interactions visually.
final class UITestDriver {
    private let wc: PlayerWindowController
    private let dir: URL
    private var steps: [(String, Double, () -> Void)] = []
    private var n = 0
    private let savedRollHeight = UserDefaults.standard.object(forKey: "rollHeight")
    private let savedSidebarWidth = UserDefaults.standard.object(forKey: "sidebarWidth")

    private var window: NSWindow { wc.window! }
    private var canvas: MidiLaneView { wc.canvas }

    static func startIfRequested(_ wc: PlayerWindowController) {
        guard let path = UserDefaults.standard.string(forKey: "uitest") else { return }
        let d = UITestDriver(wc, URL(fileURLWithPath: path))
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { d.run() }
        objc_setAssociatedObject(wc, "uitest", d, .OBJC_ASSOCIATION_RETAIN)
    }

    init(_ wc: PlayerWindowController, _ dir: URL) {
        self.wc = wc
        self.dir = dir
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    // MARK: event helpers (points in the canvas' flipped coordinates)

    private func wp(_ p: CGPoint) -> CGPoint { canvas.convert(p, to: nil) }

    private func mouse(_ type: NSEvent.EventType, _ p: CGPoint, clicks: Int = 1, mods: NSEvent.ModifierFlags = []) -> NSEvent {
        NSEvent.mouseEvent(with: type, location: wp(p), modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
                           windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: clicks, pressure: 1)!
    }

    func move(_ p: CGPoint) {
        let e = mouse(.mouseMoved, p)
        // tracking areas get mouseMoved via the view under the cursor
        if let v = window.contentView?.hitTest(wp(p)) {
            v.mouseMoved(with: e)
            if let prev = lastHover, prev !== v { prev.mouseExited(with: e) }
            if lastHover !== v { v.mouseEntered(with: e) }
            lastHover = v
        }
    }

    private var lastHover: NSView?

    var tooltipShown: Bool {
        func find(_ v: NSView) -> Bool {
            if String(describing: type(of: v)) == "TooltipView", !v.isHidden { return true }
            return v.subviews.contains(where: find)
        }
        return find(canvas)
    }

    func click(_ p: CGPoint, mods: NSEvent.ModifierFlags = [], clicks: Int = 1) {
        NSApp.postEvent(mouse(.leftMouseUp, p, clicks: clicks, mods: mods), atStart: false)
        window.sendEvent(mouse(.leftMouseDown, p, clicks: clicks, mods: mods))
    }

    func drag(_ a: CGPoint, _ b: CGPoint, steps: Int = 8, mods: NSEvent.ModifierFlags = []) {
        for i in 1...steps {
            let t = CGFloat(i) / CGFloat(steps)
            NSApp.postEvent(mouse(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t), mods: mods), atStart: false)
        }
        NSApp.postEvent(mouse(.leftMouseUp, b, mods: mods), atStart: false)
        window.sendEvent(mouse(.leftMouseDown, a, mods: mods))
    }

    func scroll(_ p: CGPoint, dx: Int32 = 0, dy: Int32 = 0, mods: CGEventFlags = []) {
        guard let cg = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0) else { return }
        cg.location = CGPoint(x: window.frame.minX + wp(p).x, y: (NSScreen.screens.first?.frame.height ?? 0) - (window.frame.minY + wp(p).y))
        cg.flags = mods
        if let e = NSEvent(cgEvent: cg), let v = window.contentView?.hitTest(wp(p)) { v.scrollWheel(with: e) }
    }

    func key(_ chars: String, code: UInt16, mods: NSEvent.ModifierFlags = []) {
        let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: mods, timestamp: 0, windowNumber: window.windowNumber,
                                 context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!
        window.sendEvent(e)
    }

    /// Drag the window's bottom-right corner by (dx, dy) points (dy > 0: taller).
    func dragCorner(dx: CGFloat, dy: CGFloat) {
        // also snapshot once mid-drag, inside AppKit's live resize (what you see while dragging)
        var resizes = 0
        let name = String(format: "%02d-mid-drag", n)
        let obs = NotificationCenter.default.addObserver(forName: NSWindow.didResizeNotification, object: window, queue: nil) { [weak self] _ in
            guard let self, self.window.inLiveResize else { return }
            resizes += 1
            if resizes == 4 {
                self.window.displayIfNeeded()
                CATransaction.flush()
                self.snapshot(name)
                // what the screen shows (needs Screen Recording permission, else just the wallpaper)
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
                p.arguments = ["-x", "-o", "-l", "\(self.window.windowNumber)", self.dir.appendingPathComponent(name + "-screen.png").path]
                try? p.run()
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { NotificationCenter.default.removeObserver(obs) }
        let b = canvas.bounds
        drag(CGPoint(x: b.width - 2, y: b.height - 2), CGPoint(x: b.width - 2 + dx, y: b.height - 2 + dy), steps: 12)
    }

    func resize(_ w: CGFloat, _ h: CGFloat) {
        var f = window.frame
        f.origin.y += f.height - h
        f.size = CGSize(width: w, height: h)
        window.setFrame(f, display: true)
    }

    // MARK: geometry of the default layout

    var top: CGFloat { canvas.transportHeight + canvas.tabBarHeight + 1 }
    let ruler: CGFloat = 34, rowH: CGFloat = 72
    var headerW: CGFloat { canvas.arrangement?.headerWidth ?? 0 }
    func rowY(_ i: Int) -> CGFloat { top + ruler + rowH * CGFloat(i) }
    func mute(_ i: Int) -> CGPoint { CGPoint(x: headerW - 1 - 10 - 24 - 6 - 12, y: rowY(i) + 20) }
    func solo(_ i: Int) -> CGPoint { CGPoint(x: headerW - 1 - 10 - 12, y: rowY(i) + 20) }
    func fader(_ i: Int) -> CGPoint { CGPoint(x: headerW - 1 - 10 - 24 - 6 - 41, y: rowY(i) + 51) }
    func pan(_ i: Int) -> CGPoint { CGPoint(x: headerW - 1 - 10 - 12, y: rowY(i) + 51) }

    func name(_ i: Int) -> CGPoint { CGPoint(x: 40, y: rowY(i) + 20) }
    /// The bottom roll's close button.
    var close: CGPoint { CGPoint(x: canvas.bounds.width - 20, y: canvas.bounds.height - canvas.detailHeight - 35 + 18) }

    // MARK: script

    func step(_ name: String, wait: Double = 0.35, _ action: @escaping () -> Void) { steps.append((name, wait, action)) }

    private func layoutSeg(_ l: CanvasLayout) {
        // the layout switch is the last part of the transport
        canvas.layoutMode = l
    }

    func run() {
        let w = window
        NSApp.activate(ignoringOtherApps: true)
        w.makeKeyAndOrderFront(nil)
        w.setFrame(NSRect(x: 80, y: 80, width: 1180, height: 720), display: true)
        step("initial") {}
        // a real live resize: drag the bottom-right corner (AppKit's resize tracking loop), not setFrame
        step("live-resize-narrow", wait: 0.6) { self.dragCorner(dx: -480, dy: -160) }
        step("live-resize-wide", wait: 0.6) { self.dragCorner(dx: 480, dy: 160) }
        step("hover-mute-bass") { self.move(self.mute(1)) }
        step("mute-bass-solo-keys") {
            self.click(self.mute(1))
            self.click(self.solo(2))
        }
        step("drag-fader-drums-down") { self.drag(self.fader(0), CGPoint(x: self.fader(0).x - 50, y: self.fader(0).y)) }
        step("drag-pan-pad-right") { self.drag(self.pan(3), CGPoint(x: self.pan(3).x + 40, y: self.pan(3).y)) }
        step("fader-back-to-0dB-detent") { self.drag(self.fader(0), CGPoint(x: self.fader(0).x + 52, y: self.fader(0).y)) }
        step("select-lead-opens-roll", wait: 0.6) { self.click(self.name(4)) }
        step("click-again-closes-roll", wait: 0.6) { self.click(self.name(4)) }
        step("select-drums-opens-roll", wait: 0.6) { self.click(self.name(0)) }
        step("drag-roll-taller", wait: 0.6) {
            let y = self.canvas.bounds.height - self.canvas.detailHeight - 35
            self.drag(CGPoint(x: 600, y: y), CGPoint(x: 600, y: y - 60))
        }
        step("hover-close-tip", wait: 0.8) { self.move(self.close) }
        step("close-button", wait: 0.6) { self.click(self.close) }
        step("key-e-opens-roll", wait: 0.6) { self.key("e", code: 14) }
        step("key-esc-closes-roll", wait: 0.6) { self.key("\u{1B}", code: 53) }
        step("lane-drag-scrubs") { self.drag(CGPoint(x: self.headerW + 100, y: self.rowY(2) + 30), CGPoint(x: self.headerW + 400, y: self.rowY(2) + 30)) }
        step("unsolo-unmute") {
            self.click(self.solo(2))
            self.click(self.mute(1))
        }
        step("cmd-scroll-zoom-in", wait: 0.6) { self.scroll(CGPoint(x: self.headerW + 300, y: 200), dy: 200, mods: .maskCommand) }
        step("scroll-horizontal") { self.scroll(CGPoint(x: self.headerW + 300, y: 200), dx: -300) }
        step("play-2s", wait: 2.0) { self.key(" ", code: 49) }
        step("scroll-while-playing-stops-follow") { self.scroll(CGPoint(x: self.headerW + 300, y: 200), dx: -120) }
        step("key-f-follows-again", wait: 0.6) { self.key("f", code: 3) }
        step("pause") { self.key(" ", code: 49) }
        step("key-0-fit", wait: 0.6) { self.key("0", code: 29) }
        step("key-z-zooms-in", wait: 0.6) { self.key("z", code: 6) }
        step("key-z-fits", wait: 0.6) { self.key("z", code: 6) }
        step("ruler-click-seek") { self.click(CGPoint(x: self.headerW + 500, y: self.top + 15)) }
        step("shift-drag-ruler-loops") {
            let y = self.top + 15
            self.drag(CGPoint(x: self.headerW + 200, y: y), CGPoint(x: self.headerW + 400, y: y), mods: .shift)
        }
        step("loop-play", wait: 1.5) { self.key(" ", code: 49) }
        step("key-l-clears-loop") {
            self.key(" ", code: 49)
            self.key("l", code: 37)
        }
        step("key-l-marks-start") { self.key("l", code: 37) }
        step("loop-cleared") { self.canvas.player.setLoopRange(nil) }
        step("probe") {
            for x in [self.headerW - 4, self.headerW - 1, self.headerW + 2] {
                let v = self.window.contentView?.hitTest(self.wp(CGPoint(x: x, y: 300)))
                print("UITEST hit x=\(x) ->", v.map { String(describing: type(of: $0)) } ?? "nil", v?.frame ?? .zero)
            }
        }
        step("header-drag-narrow") { self.drag(CGPoint(x: self.headerW - 1, y: 300), CGPoint(x: 170, y: 300)) }
        step("header-drag-wide") { self.drag(CGPoint(x: self.headerW - 1, y: 300), CGPoint(x: 260, y: 300)) }
        step("tracks+roll-all", wait: 0.6) {
            self.click(self.name(2))
            self.canvas.detailAll = true
        }
        step("tracks+roll-hover-note") {
            self.canvas.detailAll = false
            self.move(CGPoint(x: 400, y: 600))
        }
        step("pianoroll", wait: 0.6) { self.layoutSeg(.pianoRoll) }
        step("pianoroll-tooltip") {
            // scan for a note under the cursor until the tooltip shows
            let b = self.canvas.bounds
            outer: for y in stride(from: 120.0, to: b.height - 60, by: 7) {
                for x in stride(from: self.headerW + 120, to: b.width - 40, by: 23) {
                    self.move(CGPoint(x: x, y: y))
                    if self.tooltipShown { break outer }
                }
            }
        }
        step("pianoroll-play", wait: 1.5) { self.canvas.player.play() }
        step("pianoroll-pause") { self.canvas.player.pause() }
        step("pianoroll-sidebar-off") { self.canvas.toggleSidebar() }
        step("pianoroll-hover-legend") { self.move(CGPoint(x: 60, y: w.contentView!.bounds.height - 20)) }
        step("pianoroll-sidebar-on") {
            self.move(CGPoint(x: 600, y: 300))
            self.canvas.toggleSidebar()
        }
        step("falling", wait: 0.6) { self.layoutSeg(.falling) }
        step("falling-play", wait: 1.5) { self.canvas.player.play() }
        step("falling-zoom-out-midway", wait: 0.12) { self.canvas.zoom(1 / 2.5) }
        step("falling-zoomed-out", wait: 0.6) {}
        step("falling-zoomed-in", wait: 0.6) { self.canvas.zoom(2.5) }
        step("falling-pause") { self.canvas.player.pause() }
        step("narrow-falling", wait: 0.6) { self.resize(640, 460) }
        step("narrow-tracks", wait: 0.6) { self.layoutSeg(.tracks) }
        step("narrow-pianoroll", wait: 0.6) { self.layoutSeg(.pianoRoll) }
        step("narrow-tracks+roll", wait: 0.6) {
            self.layoutSeg(.tracks)
            self.canvas.setDetailOpen(true)
        }
        step("light", wait: 0.6) {
            self.resize(1180, 720)
            Preferences.shared.themeMode = .light
        }
        step("light-tracks", wait: 0.6) { self.layoutSeg(.tracks) }
        step("light-falling", wait: 0.6) { self.layoutSeg(.falling) }
        step("done") {
            Preferences.shared.themeMode = .auto
            Preferences.shared.layout = .tracks
            UserDefaults.standard.set(self.savedRollHeight, forKey: "rollHeight")
            UserDefaults.standard.set(self.savedSidebarWidth, forKey: "sidebarWidth")
        }
        next()
    }

    private func next() {
        guard n < steps.count else {
            print("UITEST DONE")
            NSApp.terminate(nil)
            return
        }
        let (name, wait, action) = steps[n]
        action()
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
            self.snapshot(String(format: "%02d-%@", self.n, name))
            self.n += 1
            self.next()
        }
    }

    private func snapshot(_ name: String) {
        guard let v = window.contentView, let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { return }
        v.cacheDisplay(in: v.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: dir.appendingPathComponent(name + ".png"))
        // what Core Animation actually shows (layer contents: tiles / chips drawn by their layers, not by cacheDisplay)
        if let layer = v.layer, let s = window.screen?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor {
            let w = Int(v.bounds.width * s), h = Int(v.bounds.height * s)
            if let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                   space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue) {
                ctx.translateBy(x: 0, y: CGFloat(h))
                ctx.scaleBy(x: s, y: -s)
                layer.render(in: ctx)
                if let img = ctx.makeImage() {
                    try? NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:])?
                        .write(to: dir.appendingPathComponent(name + "-layer.png"))
                }
            }
        }
        print("UITEST step \(name)")
    }
}
#endif
