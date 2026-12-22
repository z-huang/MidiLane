import AppKit
@testable import MidiLaneCore
@testable import MidiLaneUI
import XCTest

final class FrameRateTests: XCTestCase {
    func testAsksForTheFullRateOfTheScreen() {
        let promotion = FrameClock.frameRates(maximum: 120)
        XCTAssertEqual(promotion.preferred, 120)
        XCTAssertEqual(promotion.maximum, 120)
        XCTAssertGreaterThan(promotion.minimum, 60)
        XCTAssertEqual(FrameClock.frameRates(maximum: 60).preferred, 60)
    }

    /// Playing a song in a window reaches 120 frames per second on a ProMotion display: the display link runs at that
    /// rate and the views' work fits in 8.3 ms.
    func testPlaybackRunsAt120Hz() throws {
        guard let screen = NSScreen.main, screen.maximumFramesPerSecond >= 120 else { throw XCTSkip("needs a 120 Hz display") }
        if ProcessInfo.processInfo.isLowPowerModeEnabled { throw XCTSkip("Low Power Mode limits the display to 60 Hz") }
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../..").standardized
        let bank = root.appendingPathComponent("build-resources/GeneralUserGS.sf2")
        guard FileManager.default.fileExists(atPath: bank.path) else { throw XCTSkip("build the app once to convert the sound bank") }

        let player = Player(soundBank: bank)
        let view = MidiLaneView(player: player, layout: .tracks)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 720), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0.01
        window.contentView = view
        window.orderFront(nil)
        defer { player.pause(); window.close() }
        player.load(try MidiSong(data: Data(contentsOf: root.appendingPathComponent("../demo/public/media/band.mid").standardized)))
        // the most work per frame: piano roll open, zoomed in so the view follows the playhead
        view.arrangement?.select(player.tracks[2].id)
        view.setDetailOpen(true)
        view.viewport.zoom(4, anchor: 0)
        view.player.play()

        func run(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
        let deadline = Date().addingTimeInterval(10)
        while player.currentTime < 0.5, !player.statusText.hasPrefix("Audio error"), Date() < deadline { run(0.05) }
        if player.statusText.hasPrefix("Audio error") { throw XCTSkip("no audio output: \(player.statusText)") }
        XCTAssertEqual(FrameClock.shared.rates?.preferred, Float(screen.maximumFramesPerSecond))

        // The best of up to five seconds: waits for the window server cost a few frames now and then on a busy Mac, while a
        // capped rate or too much work per frame slows down every second.
        var best = 0.0
        for _ in 0..<5 where best < 115 {
            if player.currentTime > player.duration - 2 { player.seek(1) }
            var times: [Double] = []
            let sub = player.onTime.on { _ in times.append(ProcessInfo.processInfo.systemUptime) }
            run(1)
            sub.cancel()
            best = max(best, Double(times.count - 1) / (try XCTUnwrap(times.last) - times[0]))
        }
        XCTAssertTrue(player.isPlaying)
        XCTAssertGreaterThan(best, 115, "frames per second while playing")
    }

    /// The Z key's zoom animation runs at the display's 120 frames per second, leaves no blank area and ends sharp. Redrawing every
    /// tile on every frame took it down to 76–117. The frame rate also depends on what else the Mac is doing, so its limit
    /// is loose and the main thread's own work has the tight one.
    func testZoomKeyRunsAt120Hz() throws {
        guard let screen = NSScreen.main, screen.maximumFramesPerSecond >= 120 else { throw XCTSkip("needs a 120 Hz display") }
        if ProcessInfo.processInfo.isLowPowerModeEnabled { throw XCTSkip("Low Power Mode limits the display to 60 Hz") }
        let media = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../demo/public/media").standardized
        let player = Player()
        let view = MidiLaneView(player: player, layout: .tracks)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 720), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0.01
        window.contentView = view
        window.orderFront(nil)
        defer { window.close() }
        player.load(try MidiSong(data: Data(contentsOf: media.appendingPathComponent("band.mid"))))
        view.arrangement?.select(player.tracks[2].id)
        view.setDetailOpen(true)
        view.viewport.comfortPxPerSecond = view.viewport.minPxPerSecond * 8 // as in a song of a few minutes
        func run(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
        run(0.6)
        func strips(_ v: NSView) -> [TileStrip] { (v as? TileStrip).map { [$0] } ?? v.subviews.flatMap(strips) }
        let tiles = strips(view)
        XCTAssertGreaterThan(tiles.count, 4)

        let key = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber,
                                                 context: nil, characters: "z", charactersIgnoringModifiers: "z", isARepeat: false, keyCode: 6))
        // what is about to go on screen, at the end of each run loop pass
        var blank = 0.0
        let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, .max) { _, _ in
            blank = max(blank, tiles.map(\.uncovered).max() ?? 0)
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
        defer { CFRunLoopRemoveObserver(CFRunLoopGetMain(), observer, .commonModes) }
        // the best press in each direction, see testPlaybackRunsAt120Hz
        var best = [0.0, 0.0], work: [Double] = []
        for press in 0..<12 where press < 4 || best.min()! < 115 {
            var times: [Double] = [], cpu: [Double] = []
            blank = 0
            let sub = view.viewport.onChange.on {
                times.append(ProcessInfo.processInfo.systemUptime)
                cpu.append(Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)) / 1e6)
            }
            let before = view.viewport.pxPerSecond
            view.keyDown(with: key)
            run(0.5)
            sub.cancel()
            XCTAssertNotEqual(view.viewport.pxPerSecond, before)
            XCTAssertLessThan(blank, 0.01, "blank part of a strip during the animation")
            XCTAssertFalse(tiles.contains { $0.isStale }, "ends sharp")
            let fps = Double(times.count - 1) / (try XCTUnwrap(times.last) - times[0])
            work += zip(cpu.dropFirst(), cpu).map { $0 - $1 }
            best[press % 2] = max(best[press % 2], fps)
        }
        work.sort()
        print("ZOOM fps in \(Int(best[0])) out \(Int(best[1])), main thread ms per frame: median \(work[work.count / 2]) p95 \(work[work.count * 95 / 100])")
        XCTAssertGreaterThan(best[0], 100, "frames per second while zooming in")
        XCTAssertGreaterThan(best[1], 100, "frames per second while zooming out")
        // a frame lasts 8.3 ms; other processes don't count here, unlike in the frame rate
        XCTAssertLessThan(work[work.count / 2], 3, "ms of main thread work per frame")
    }

    /// Zooming the falling notes (buttons, + and -) glides like the timeline does.
    func testFallingNotesZoomIsAnimated() throws {
        let media = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../demo/public/media").standardized
        let player = Player()
        let view = MidiLaneView(player: player, layout: .falling)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 720), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0.01
        window.contentView = view
        window.orderFront(nil)
        defer { window.close() }
        player.load(try MidiSong(data: Data(contentsOf: media.appendingPathComponent("band.mid"))))
        player.seek(4)
        let falling = try XCTUnwrap(view.falling)
        func run(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
        run(0.5)

        var seen: [Double] = [], cpu: [Double] = [], blank = 0.0
        let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, .max) { _, _ in
            blank = max(blank, falling.tiles.uncovered)
            if seen.last != falling.lookahead {
                seen.append(falling.lookahead)
                cpu.append(Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)) / 1e6)
            }
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
        defer { CFRunLoopRemoveObserver(CFRunLoopGetMain(), observer, .commonModes) }
        var work: [Double] = []
        // two quick presses add up; the second one starts while the first still runs
        for (factor, end) in [(1.5, 3 / 2.25), (1 / 1.5, 3), (1 / 1.5, 6.75), (1.5, 3)] {
            seen = []
            cpu = []
            let from = falling.lookahead
            view.zoom(factor)
            run(0.05)
            view.zoom(factor)
            run(0.5)
            XCTAssertEqual(falling.lookahead, end, accuracy: 1e-9)
            XCTAssertGreaterThan(seen.count, 10, "steps between \(from) and \(end)")
            XCTAssertEqual(seen, end < from ? seen.sorted(by: >) : seen.sorted(), "goes one way")
            XCTAssertFalse(falling.tiles.isStale, "ends sharp")
            work += zip(cpu.dropFirst(), cpu).map { $0 - $1 }
        }
        XCTAssertLessThan(blank, 0.01, "blank part of the view during the animation")
        work.sort()
        print("FALL frames \(work.count), main thread ms per frame: median \(work[work.count / 2]) p95 \(work[work.count * 95 / 100])")
        XCTAssertLessThan(work[work.count / 2], 3, "ms of main thread work per frame")

        view.zoom(1.5)
        run(0.05)
        falling.zoom(1.1) // wheel and pinch follow the hand and take over from a running animation
        let now = falling.lookahead
        run(0.3)
        XCTAssertEqual(falling.lookahead, now)
    }
}
