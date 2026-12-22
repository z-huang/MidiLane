// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "MidiLaneKit",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "MidiLaneCore", targets: ["MidiLaneCore"]),
        .library(name: "MidiLaneUI", targets: ["MidiLaneUI"]),
        .executable(name: "mlrender", targets: ["mlrender"]),
    ],
    targets: [
        // SoundFont synthesizer and event playback: a port of what the web player uses (SpessaSynth). No other
        // dependencies. Optimized in debug builds too: unoptimized, it can't keep up with real time.
        .target(name: "MidiLaneSynth", swiftSettings: [.unsafeFlags(["-O"])]),
        // MIDI parsing, tempo map, playback (AVAudioEngine). No AppKit.
        .target(name: "MidiLaneCore", dependencies: ["MidiLaneSynth"]),
        // AppKit views mirroring the web library: arrangement, piano roll, falling notes, transport.
        .target(name: "MidiLaneUI", dependencies: ["MidiLaneCore"]),
        // Renders a layout of a MIDI file to a PNG, or its sound to raw audio (checks without launching the app).
        .executableTarget(name: "mlrender", dependencies: ["MidiLaneCore", "MidiLaneSynth", "MidiLaneUI"]),
        .testTarget(name: "MidiLaneCoreTests", dependencies: ["MidiLaneCore", "MidiLaneSynth"], exclude: ["Fixtures"]),
        .testTarget(name: "MidiLaneUITests", dependencies: ["MidiLaneCore", "MidiLaneUI"]),
    ],
    swiftLanguageVersions: [.v5]
)
