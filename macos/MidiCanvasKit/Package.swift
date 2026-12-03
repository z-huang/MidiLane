// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "MidiCanvasKit",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "MidiCanvasCore", targets: ["MidiCanvasCore"]),
        .library(name: "MidiCanvasUI", targets: ["MidiCanvasUI"]),
        .executable(name: "mcrender", targets: ["mcrender"]),
    ],
    targets: [
        // MIDI parsing, tempo map, playback (AVAudioEngine + Apple's MIDISynth). No AppKit.
        .target(name: "MidiCanvasCore"),
        // AppKit views mirroring the web library: arrangement, piano roll, falling notes, transport.
        .target(name: "MidiCanvasUI", dependencies: ["MidiCanvasCore"]),
        // Renders a layout of a MIDI file to a PNG (visual checks without launching the app).
        .executableTarget(name: "mcrender", dependencies: ["MidiCanvasCore", "MidiCanvasUI"]),
        .testTarget(name: "MidiCanvasCoreTests", dependencies: ["MidiCanvasCore"]),
        .testTarget(name: "MidiCanvasUITests", dependencies: ["MidiCanvasCore", "MidiCanvasUI"]),
    ],
    swiftLanguageVersions: [.v5]
)
