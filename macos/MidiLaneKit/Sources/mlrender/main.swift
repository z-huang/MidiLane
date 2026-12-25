import AppKit
import MidiLaneCore
import MidiLaneSynth
import MidiLaneUI

// Renders a MidiLane layout to PNG (visual checks without launching the app). "tracks+pianoroll" = "tracks" with a
// track selected (index, default 0) and its piano roll open.
// usage: mlrender audio <file.mid> <out.raw> <bank.sf2> [seconds]   (what the app plays: 48 kHz float, left then right)
// usage: mlrender <file.mid> <out.png> [tracks|tracks+pianoroll[:track]|pianoroll|falling|thumbnail|topbar] [width] [height] [time] [dark|light] [zoom] [compact]

let args = CommandLine.arguments
guard args.count >= 3 else {
    FileHandle.standardError.write("usage: mlrender <file.mid> <out.png> [layout] [width] [height] [time] [dark|light] [zoom]\n".data(using: .utf8)!)
    exit(2)
}
if args[1] == "audio", args.count >= 5 {
    do {
        let song = try MidiSong(data: Data(contentsOf: URL(fileURLWithPath: args[2])))
        let clock = ContinuousClock()
        var renderer: SongRenderer!
        let load = try clock.measure { renderer = SongRenderer(bank: try SoundFont(url: URL(fileURLWithPath: args[4]), sampleRate: 48_000), events: song.synthEvents()) }
        let seconds = args.count > 5 ? Double(args[5]) ?? song.duration : song.duration + 2
        let frames = Int((48_000 * seconds / 512).rounded(.up)) * 512
        var left = [Float](repeating: 0, count: frames), right = left
        renderer.play(from: 0)
        let time = clock.measure { for at in stride(from: 0, to: frames, by: 512) {
            left.withUnsafeMutableBufferPointer { l in right.withUnsafeMutableBufferPointer { r in _ = renderer.render(l.baseAddress! + at, r.baseAddress! + at, 512) } }
        } }
        try (left.withUnsafeBytes { Data($0) } + right.withUnsafeBytes { Data($0) }).write(to: URL(fileURLWithPath: args[3]))
        print("load \(load), rendered \(seconds) s in \(time)")
        exit(0)
    } catch {
        FileHandle.standardError.write("error: \(error.localizedDescription)\n".data(using: .utf8)!)
        exit(1)
    }
}
let url = URL(fileURLWithPath: args[1])
let out = URL(fileURLWithPath: args[2])
let layout = CanvasLayout(rawValue: args.count > 3 ? args[3] : "tracks") ?? .tracks
let width = args.count > 4 ? Double(args[4]) ?? 1200 : 1200
let height = args.count > 5 ? Double(args[5]) ?? 700 : 700
let time = args.count > 6 ? Double(args[6]) ?? 0 : 0
let themeMode = ThemeMode(rawValue: args.count > 7 ? args[7] : "dark") ?? .dark
let zoomF = args.count > 8 ? Double(args[8]) ?? 1 : 1

_ = NSApplication.shared
NSApp.setActivationPolicy(.prohibited)

do {
    let song = try MidiSong(data: Data(contentsOf: url), name: url.deletingPathExtension().lastPathComponent)
    if args.count > 3, args[3] == "thumbnail" {
        // The Finder icon picture (Quick Look thumbnail extension) at width × height points, @2x.
        let theme: Theme = themeMode == .light ? .light : .dark
        let size = MidiThumbnail.size(fitting: CGSize(width: width, height: height))
        guard let image = MidiThumbnail.image(song, size: size, theme: theme) else { exit(1) }
        try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!.write(to: out)
        print("wrote \(out.path) (thumbnail \(Int(size.width))×\(Int(size.height)) pt)")
        exit(0)
    }
    if args.count > 3, args[3] == "topbar" {
        // The "Customize Top Bar" editor (MLBAR=falling: the falling notes' bar).
        let kind = ProcessInfo.processInfo.environment["MLBAR"].flatMap(TopBarKind.init(rawValue:)) ?? .timeline
        let editor = TopBarEditor(kind: kind, items: kind.defaultItems)
        let window = NSWindow(contentRect: editor.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: themeMode == .light ? .aqua : .darkAqua)
        window.contentView = editor
        editor.displayIfNeeded()
        guard let rep = editor.bitmapImageRepForCachingDisplay(in: editor.bounds) else { exit(1) }
        editor.cacheDisplay(in: editor.bounds, to: rep)
        try rep.representation(using: .png, properties: [:])!.write(to: out)
        exit(0)
    }
    let player = Player()
    let view = MidiLaneView(player: player, layout: layout)
    view.themeMode = themeMode
    if args.count > 9, args[9] == "compact" {
        view.setSidebar(false)
        view.compact = true
    }
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    player.load(song)
    if args.count > 3, args[3].hasPrefix("tracks+pianoroll") {
        let i = args[3].split(separator: ":").dropFirst().first.flatMap { Int($0) } ?? 0
        view.arrangement?.select(player.tracks[max(0, min(i, player.tracks.count - 1))].id)
    }
    view.layoutSubtreeIfNeeded()
    if zoomF != 1 { view.viewport.zoom(zoomF, anchor: time) }
    // MLITEMS=play,title,layout: the top bar's items
    if let items = ProcessInfo.processInfo.environment["MLITEMS"]?.split(separator: ",").compactMap({ TransportItem(rawValue: String($0)) }) {
        view.topBars = [.timeline: items, .falling: items]
    }
    // MLLOOP=2-4: with an A–B loop
    if let l = ProcessInfo.processInfo.environment["MLLOOP"]?.split(separator: "-").compactMap({ Double($0) }), l.count == 2 {
        player.setLoopRange(LoopRange(start: l[0], end: l[1]))
    }
    player.seek(time)
    view.layoutSubtreeIfNeeded()
    view.displayIfNeeded()
    if ProcessInfo.processInfo.environment["MCDUMP"] != nil {
        func dump(_ v: NSView, _ d: Int) {
            guard d < 6 else { return }
            print(String(repeating: "  ", count: d) + "\(type(of: v)) \(v.frame) hidden=\(v.isHidden)")
            v.subviews.forEach { dump($0, d + 1) }
        }
        dump(view, 0)
    }
    guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { exit(1) }
    view.cacheDisplay(in: view.bounds, to: rep)
    try rep.representation(using: .png, properties: [:])!.write(to: out)
    print("wrote \(out.path) (\(song.tracks.count) tracks, \(String(format: "%.1f", song.duration)) s)")
    exit(0)
} catch {
    FileHandle.standardError.write("error: \(error)\n".data(using: .utf8)!)
    exit(1)
}
