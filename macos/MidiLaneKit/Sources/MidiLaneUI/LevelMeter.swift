import Foundation

/// What a stereo level meter shows (port of the ballistics in meter.ts): instant rise, steady fall, a peak-hold line
/// and a clip mark.
struct LevelMeter {
    struct Bar: Equatable {
        /// dB.
        var level = LevelMeter.floor, hold = LevelMeter.floor
        fileprivate var holdAt = 0.0
    }

    static let floor = -120.0
    /// dB per second.
    private static let fall = 26.0
    /// Seconds the hold line stays before it falls, and the clip mark stays lit.
    private static let holdTime = 1.0, clipTime = 2.0

    private(set) var left = Bar(), right = Bar()
    private var clippedAt = -Double.infinity
    private(set) var clipped = false

    /// Take the current peaks (linear). Returns true while something is still above `silence` (dB) or lit.
    mutating func update(_ peaks: (left: Double, right: Double), now: Double, dt: Double, silence: Double) -> Bool {
        func step(_ b: inout Bar, _ peak: Double) {
            let db = peak > 0 ? max(Self.floor, 20 * log10(peak)) : Self.floor
            if peak >= 1 { clippedAt = now }
            b.level = max(db, b.level - Self.fall * dt)
            if db >= b.hold {
                b.hold = db
                b.holdAt = now
            } else if now - b.holdAt > Self.holdTime {
                b.hold = max(b.level, b.hold - Self.fall * dt)
            }
        }
        step(&left, peaks.left)
        step(&right, peaks.right)
        clipped = now - clippedAt < Self.clipTime
        return clipped || max(left.hold, right.hold) > silence
    }

    mutating func resetClip() {
        clippedAt = -.infinity
        clipped = false
    }
}
