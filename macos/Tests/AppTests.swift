import AppKit
import MediaPlayer
@testable import MidiLane
import MidiLaneCore
import MidiLaneUI
import XCTest

/// Run inside the app (test host). Preferences of the user are left alone.
@MainActor
final class AppTests: XCTestCase {
    private static let macos = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()

    private func temporarySong(_ name: String = "band") throws -> URL {
        let to = FileManager.default.temporaryDirectory.appendingPathComponent("midilane-test-\(UUID().uuidString).mid")
        try FileManager.default.copyItem(at: Self.macos.appendingPathComponent("../demo/public/media/\(name).mid"), to: to)
        addTeardownBlock { try? FileManager.default.removeItem(at: to) }
        return to
    }

    /// Regression: any change of the file's attributes (a Finder tag, its "last opened" date) reloaded it.
    func testReloadsOnlyWhenTheContentChanged() throws {
        let url = try temporarySong()
        let doc = try MidiDocument(contentsOf: url, ofType: "public.midi-audio")
        defer { doc.close() }
        let first = try XCTUnwrap(doc.song)
        XCTAssertEqual(setxattr(url.path, "com.midilane.test", "x", 1, 0, 0), 0)
        try FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
        doc.reloadIfChanged()
        XCTAssertTrue(doc.song === first)
        try Data(contentsOf: Self.macos.appendingPathComponent("../demo/public/media/piano-waltz.mid")).write(to: url)
        doc.reloadIfChanged()
        XCTAssertFalse(doc.song === first)
    }

    /// Regression: Control Center kept the old position after a seek or stop, and the song after its window closed.
    func testNowPlayingFollowsTheDocument() throws {
        let doc = try MidiDocument(contentsOf: try temporarySong(), ofType: "public.midi-audio")
        doc.makeWindowControllers()
        NowPlaying.shared.focus(doc.player, title: "t")
        let center = MPNowPlayingInfoCenter.default()
        func elapsed() -> Double? { center.nowPlayingInfo?[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double }
        doc.player.seek(5)
        XCTAssertEqual(elapsed(), 5)
        doc.player.stop()
        XCTAssertEqual(elapsed(), 0)
        doc.close()
        XCTAssertNil(center.nowPlayingInfo)
    }

    /// Regression: with several tabs, the tab bar covered the ruler.
    func testViewsStartBelowTheTabBar() throws {
        let docs = try (0..<2).map { _ in try MidiDocument(contentsOf: try temporarySong(), ofType: "public.midi-audio") }
        defer { docs.forEach { $0.close() } }
        docs.forEach { $0.makeWindowControllers() }
        let wcs = try docs.map { try XCTUnwrap($0.windowControllers.first as? PlayerWindowController) }
        let windows = try wcs.map { try XCTUnwrap($0.window) }
        windows.forEach { $0.tabbingMode = .disallowed }
        func settle() { RunLoop.main.run(until: Date().addingTimeInterval(0.5)) }
        func viewsTop(_ i: Int) throws -> CGFloat {
            wcs[i].canvas.layoutSubtreeIfNeeded()
            let ruler = try XCTUnwrap(wcs[i].canvas.arrangement)
            return ruler.convert(ruler.bounds, to: nil).maxY
        }
        wcs.forEach { $0.canvas.layoutMode = .tracks }
        windows[0].makeKeyAndOrderFront(nil)
        settle()
        XCTAssertEqual(wcs[0].canvas.tabBarHeight, 0)
        windows[0].addTabbedWindow(windows[1], ordered: .above)
        for i in 0..<2 {
            windows[i].makeKeyAndOrderFront(nil)
            settle()
            XCTAssertGreaterThan(wcs[i].canvas.tabBarHeight, 15)
            XCTAssertLessThanOrEqual(try viewsTop(i), windows[i].contentLayoutRect.maxY)
        }
        windows[1].close()
        settle()
        XCTAssertEqual(wcs[0].canvas.tabBarHeight, 0)
    }

    /// Regression: clicking the Dock icon without windows opened two Open panels (AppKit adds one after `true`).
    func testReopenShowsOnePanel() {
        let delegate = AppDelegate()
        var panels = 0
        delegate.openPanel = { panels += 1 }
        XCTAssertFalse(delegate.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false))
        XCTAssertEqual(panels, 1)
        XCTAssertTrue(delegate.applicationShouldHandleReopen(NSApp, hasVisibleWindows: true))
        XCTAssertEqual(panels, 1)
    }

    /// Regression: the Settings window kept showing what was set when it was first opened.
    func testSettingsFollowTheMenus() throws {
        let suite = "com.midilane.tests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let prefs = Preferences(defaults: defaults)
        let settings = SettingsWindowController(prefs: prefs)
        for l in CanvasLayout.allCases {
            prefs.layout = l
            XCTAssertEqual(settings.layout.indexOfSelectedItem, CanvasLayout.allCases.firstIndex(of: l))
        }
        for c in ClipMode.allCases {
            prefs.clipMode = c
            XCTAssertEqual(settings.clips.indexOfSelectedItem, ClipMode.allCases.firstIndex(of: c))
        }
    }

    /// Regression: the app and its extensions said 1.0 whatever project.yml set.
    func testVersionComesFromTheProject() throws {
        let yml = try String(contentsOf: Self.macos.appendingPathComponent("project.yml"), encoding: .utf8)
        let line = try XCTUnwrap(yml.split(separator: "\n").first { $0.contains("MARKETING_VERSION:") })
        let version = line.split(separator: "\"")[1]
        let plugIns = try XCTUnwrap(Bundle.main.builtInPlugInsURL)
        let extensions = try FileManager.default.contentsOfDirectory(at: plugIns, includingPropertiesForKeys: nil).filter { $0.pathExtension == "appex" }
        XCTAssertEqual(extensions.count, 2)
        for b in [Bundle.main] + extensions.compactMap(Bundle.init(url:)) {
            XCTAssertEqual(b.infoDictionary?["CFBundleShortVersionString"] as? String, String(version), b.bundlePath)
        }
    }

    /// Regression: the 512 pt @2x icon was 512 px.
    func testIconSizes() throws {
        struct Contents: Decodable {
            struct Image: Decodable { var filename: String, size: String, scale: String }
            var images: [Image]
        }
        let dir = Self.macos.appendingPathComponent("App/Resources/Assets.xcassets/AppIcon.appiconset")
        let contents = try JSONDecoder().decode(Contents.self, from: Data(contentsOf: dir.appendingPathComponent("Contents.json")))
        XCTAssertFalse(contents.images.isEmpty)
        for i in contents.images {
            let rep = try XCTUnwrap(NSBitmapImageRep(data: Data(contentsOf: dir.appendingPathComponent(i.filename))))
            let px = try XCTUnwrap(Int(i.size.split(separator: "x")[0])) * XCTUnwrap(Int(i.scale.dropLast()))
            XCTAssertEqual([rep.pixelsWide, rep.pixelsHigh], [px, px], i.filename)
        }
    }
}
