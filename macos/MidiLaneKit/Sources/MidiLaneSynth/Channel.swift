import Foundation

/// Per-key settings of a drum channel (GS NRPNs and SysEx).
struct DrumKey {
    /// Semitones, cents.
    var pitchCoarse = 0.0, pitchFine = 0.0
    var level = 120
    var group = 0
    /// 64 center, 0 random.
    var pan = 64
    var reverb = 127, chorus = 0, delay = 0
    var noteOn = true, noteOff = false

    static func defaults(xg: Bool) -> [DrumKey] {
        (0..<128).map { key in
            var d = DrumKey()
            d.reverb = key == 35 || key == 36 ? 0 : 127 // bass drums stay dry
            if xg { d.chorus = d.reverb; d.delay = d.reverb }
            return d
        }
    }
}

/// State of one MIDI channel. What it does to sounding notes goes through `Synthesizer`.
final class Channel {
    let index: Int
    var patch = Patch()
    var preset: SoundFont.Preset?
    var isDrum = false

    /// Controller values, 14 bits (coarse value × 128).
    var cc = Channel.defaultControllers
    var pressure = 0
    var keyPressure = [Int](repeating: 0, count: 128)
    var bend = 8192
    /// Semitones.
    var bendRange = 2.0
    /// Vibrato depth of a full mod wheel, in cents.
    var modulationDepth = 50.0
    var keyShift = 0.0, fineTune = 0.0
    var octaveTuning = [Double](repeating: 0, count: 12)
    var isPoly = true
    var randomPan = false
    var eqEnabled = true
    /// 0 = a repeated key cuts the previous one.
    var assignMode = 2
    var drumMap = 0
    var velocityDepth = 64, velocityOffset = 64
    var drums = DrumKey.defaults(xg: false)
    var noteOnCount = [Int](repeating: 0, count: 128)
    var noteOffCount = [Int](repeating: 0, count: 128)
    var keysDown = [Bool](repeating: false, count: 128)
    var lastPortamentoNote = -1, portamentoForced = false
    var lastMonoNote = -1, lastMonoVelocity = 0
    var parameterIsRegistered = true
    /// Generator number being assembled from SoundFont NRPNs.
    var nrpnGenerator = 0
    var offsets = [Int32](repeating: 0, count: Gen.count)
    var offsetsEnabled = false

    // mixer (not part of the MIDI state: survives resets)
    var mixGain = 1.0, mixPan = 0.0, isMuted = false

    // derived by `Synthesizer.updateDerived`
    var gain = 0.6, pan = 0.0, tuning = 0.0, shift = 0

    /// Dry output of the current block (after gain and pan), and whether a voice has written to it.
    let left: UnsafeMutablePointer<Double>, right: UnsafeMutablePointer<Double>
    var hasOutput = false
    /// Sample peaks of the last `peakBlocks` blocks (~20 ms), for level meters.
    static let peakBlocks = 8
    private var peaksLeft = [Float](repeating: 0, count: Channel.peakBlocks)
    private var peaksRight = [Float](repeating: 0, count: Channel.peakBlocks)

    init(index: Int) {
        self.index = index
        left = .allocate(capacity: blockSize * 2)
        left.initialize(repeating: 0, count: blockSize * 2)
        right = left + blockSize
    }

    deinit { left.deallocate() }

    var peak: (left: Float, right: Float) { (peaksLeft.max()!, peaksRight.max()!) }

    /// Measure the block, add it to a bus and clear it.
    func mixOutput(_ block: Int, _ busLeft: UnsafeMutablePointer<Double>, _ busRight: UnsafeMutablePointer<Double>) {
        let slot = block % Channel.peakBlocks
        guard hasOutput else {
            peaksLeft[slot] = 0
            peaksRight[slot] = 0
            return
        }
        hasOutput = false
        var l = 0.0, r = 0.0
        for i in 0..<blockSize {
            l = max(l, abs(left[i]))
            r = max(r, abs(right[i]))
            busLeft[i] += left[i]
            busRight[i] += right[i]
        }
        peaksLeft[slot] = Float(l)
        peaksRight[slot] = Float(r)
        left.update(repeating: 0, count: blockSize * 2)
    }

    var isChannel10: Bool { index % 16 == 9 }

    static let defaultControllers: [Int] = {
        var c = [Int](repeating: 0, count: 128)
        c[7] = 100 << 7
        c[11] = 127 << 7
        for i in [8, 10, 71, 72, 73, 74, 75, 76, 77, 78, 81, 83] { c[i] = 64 << 7 }
        c[91] = 40 << 7
        for i in 98...101 { c[i] = 127 << 7 }
        return c
    }()

    /// Position (0…16384) on a modulator source's curve.
    @inline(__always) func sourceValue(_ s: ModSource, _ v: Voice) -> Int {
        if s.isCC { return source7(cc[s.index] >> 7) }
        switch s.index {
        case ModSource.velocity: return source7(v.velocity)
        case ModSource.key: return source7(v.key)
        case ModSource.polyPressure: return source7(keyPressure[v.note])
        case ModSource.channelPressure: return source7(pressure)
        case ModSource.pitchWheel: return source14(bend)
        case ModSource.pitchWheelRange: return source14(min(16_383, Int(bendRange * 128)))
        case ModSource.modulationDepth: return source14(min(16_383, Int(jsRound(modulationDepth * 1.28)) * 8))
        default: return 16_384
        }
    }
}
