import AppKit
import MidiCanvasCore
import MidiCanvasUI

// Renders a MidiCanvas layout to PNG (visual checks without launching the app).
// usage: mcrender <file.mid> <out.png> [tracks|tracks+pianoroll|pianoroll|falling|thumbnail] [width] [height] [time] [dark|light] [zoom]

let args = CommandLine.arguments
guard args.count >= 3 else {
    FileHandle.standardError.write("usage: mcrender <file.mid> <out.png> [layout] [width] [height] [time] [dark|light] [zoom]\n".data(using: .utf8)!)
    exit(2)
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
    let player = Player()
    let view = MidiCanvasView(player: player, layout: layout)
    view.themeMode = themeMode
    view.showPedals = true
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.borderless], backing: .buffered, defer: false)
    window.contentView = view
    player.load(song)
    view.layoutSubtreeIfNeeded()
    if zoomF != 1 { view.viewport.zoom(zoomF, anchor: time) }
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
