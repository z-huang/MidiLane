import Foundation

// The GS send effects (reverb, chorus, delay) and master equalizer, with the structure and tunings SpessaSynth
// measured on Roland hardware. Delay lengths are in samples at the hardware's 32 kHz and scaled to the output rate.

private let hardwareRate = 32_000.0
/// A level parameter's value for unity gain, and the full scale of send amounts and feedback.
private let levelUnity = 64.0, gainScale = 128.0

typealias Samples = UnsafeMutablePointer<Float>

final class DelayLine {
    private let buffer: Samples
    private let mask: Int
    private var written = 0

    init(_ maxDelay: Int) {
        var size = 2
        while size < maxDelay + 11 { size *= 2 }
        buffer = .allocate(capacity: size)
        buffer.initialize(repeating: 0, count: size)
        mask = size - 1
    }

    deinit { buffer.deallocate() }

    @inline(__always) func write(_ x: Double) {
        written &+= 1
        buffer[written & mask] = Float(x)
    }

    @inline(__always) func read(_ delay: Int) -> Double { Double(buffer[(written &- delay) & mask]) }

    @inline(__always) func readLinear(_ delay: Double) -> Double {
        let whole = Int(delay)
        let a = read(whole), b = read(whole + 1)
        return a + (b - a) * (delay - Double(whole))
    }

    func clear() { buffer.update(repeating: 0, count: mask + 1) }
}

struct FirstOrderFilter {
    private var b0 = 1.0, b1 = 0.0, a1 = 0.0, x1 = 0.0, y1 = 0.0

    mutating func setOff() { (b0, b1, a1) = (1, 0, 0) }

    mutating func setHighPass(_ hz: Double, _ sampleRate: Double) {
        let t = tan(.pi * hz / sampleRate)
        (b0, b1, a1) = (1 / (1 + t), -1 / (1 + t), (1 - t) / (1 + t))
    }

    /// One-pole damping given as its pole at the hardware rate.
    mutating func setDamping(pole: Double, _ sampleRate: Double) {
        let zero = hardwareRate / sampleRate, k = (1 - pole) / (1 + pole), p = k * zero
        (b0, b1, a1) = (k * (1 + zero) / (1 + p), k * (zero - 1) / (1 + p), (1 - p) / (1 + p))
    }

    @inline(__always) mutating func process(_ x: Double) -> Double {
        var y = b0 * x + b1 * x1 + a1 * y1
        if abs(y) < 1e-30 { y = 0 }
        x1 = x
        y1 = y
        return y
    }

    mutating func clear() { (x1, y1) = (0, 0) }
}

/// Input stage shared by the send effects: DC blocker and pre-low-pass (0 = off … 7).
struct SendInput {
    private var blocker = FirstOrderFilter()
    private var lowPass = FirstOrderFilter()
    private let sampleRate: Double

    init(_ sampleRate: Double) {
        self.sampleRate = sampleRate
        blocker.setHighPass(19.88, sampleRate)
    }

    mutating func setLowPass(_ value: Int) {
        if value <= 0 { lowPass.setOff() } else { lowPass.setDamping(pole: Double(min(value, 7)) / 8, sampleRate) }
    }

    @inline(__always) mutating func process(_ x: Double) -> Double { lowPass.process(blocker.process(x)) }

    mutating func clear() { blocker.clear(); lowPass.clear() }
}

private struct Allpass {
    let line: DelayLine
    var gain = 0.5
    var delay = 0

    init(_ maxDelay: Int) { line = DelayLine(maxDelay) }

    @inline(__always) func process(_ x: Double) -> Double {
        let delayed = line.read(delay)
        let w = x - gain * delayed
        line.write(w)
        return delayed + gain * w
    }
}

// MARK: reverb

final class GSReverb {
    private struct Tank { var allpass1, delay1, allpass2, delay2: Int; var damping: Double }
    private struct Character {
        var inputGain: Double
        var diffuser: [Int]
        var lastDiffuserOn: Bool
        var left, right: Tank
        /// (line, delay) of the four output taps per side. Lines: 3 last diffuser, 4–7 left tank, 8–11 right tank
        /// (all-pass 1, delay 1, all-pass 2, delay 2).
        var outLeft, outRight: [(line: Int, delay: Int)]
    }

    private static let characters: [Character] = {
        let bright = 1.0 / 8, medium = 2.0 / 8, dark = 31.0 / 64
        let small = [323, 239, 143, 1], mid = [917, 378, 111, 77]
        func smallL(_ d: Double) -> Tank { Tank(allpass1: 247, delay1: 827, allpass2: 506, delay2: 1695, damping: d) }
        func smallR(_ d: Double) -> Tank { Tank(allpass1: 267, delay1: 895, allpass2: 467, delay2: 1565, damping: d) }
        func midL(_ d: Double) -> Tank { Tank(allpass1: 666, delay1: 1914, allpass2: 814, delay2: 2340, damping: d) }
        func midR(_ d: Double) -> Tank { Tank(allpass1: 743, delay1: 2137, allpass2: 782, delay2: 2249, damping: d) }
        let midOutL = [(3, 20), (7, 585), (9, 478), (11, 562)], midOutR = [(3, 20), (7, 1895), (9, 1550), (11, 1821)]
        return [
            // Room 1, Room 2, Room 3, Hall 1, Hall 2, Plate
            Character(inputGain: 1 / 8, diffuser: small, lastDiffuserOn: false, left: smallL(medium), right: smallR(dark),
                      outLeft: [(4, 0), (7, 942), (9, 150), (11, 261)], outRight: [(4, 0), (7, 283), (9, 497), (11, 869)]),
            Character(inputGain: 1 / 8, diffuser: mid, lastDiffuserOn: false, left: midL(bright), right: midR(dark), outLeft: midOutL, outRight: midOutR),
            Character(inputGain: 1 / 8, diffuser: mid, lastDiffuserOn: false, left: midL(dark), right: midR(dark), outLeft: midOutL, outRight: midOutR),
            Character(inputGain: 1 / 4, diffuser: mid, lastDiffuserOn: false, left: midL(dark), right: midR(dark),
                      outLeft: [(5, 1550), (7, 1895), (9, 534), (11, 562)], outRight: [(5, 478), (7, 585), (9, 1730), (11, 1821)]),
            Character(inputGain: 1 / 8, diffuser: [926, 381, 112, 1], lastDiffuserOn: true,
                      left: Tank(allpass1: 774, delay1: 2227, allpass2: 950, delay2: 2731, damping: dark),
                      right: Tank(allpass1: 860, delay1: 2474, allpass2: 909, delay2: 1989, damping: dark),
                      outLeft: [(5, 1803), (7, 2212), (9, 618), (11, 384)], outRight: [(5, 556), (7, 682), (9, 2003), (11, 1734)]),
            Character(inputGain: 1 / 8, diffuser: small, lastDiffuserOn: true, left: smallL(bright), right: smallR(medium),
                      outLeft: [(5, 459), (7, 942), (9, 150), (11, 261)], outRight: [(5, 138), (7, 283), (9, 497), (11, 869)]),
        ]
    }()

    /// Reverb tank: all-pass → delay → all-pass → delay, damped feedback.
    private struct TankState {
        var allpass1: Allpass, delay1: DelayLine, allpass2: Allpass, delay2: DelayLine
        var damping = FirstOrderFilter()
        var length1 = 0, length2 = 0

        init(_ scale: Double) {
            func size(_ n: Int) -> Int { Int((Double(n) * scale).rounded(.up)) }
            allpass1 = Allpass(size(860))
            delay1 = DelayLine(size(2474))
            allpass2 = Allpass(size(950))
            delay2 = DelayLine(size(2731))
        }

        @inline(__always) mutating func process(_ x: Double, _ feedback: Double) {
            let end = delay2.read(length2), middle = delay1.read(length1)
            delay1.write(allpass1.process(x + feedback * damping.process(end)))
            delay2.write(allpass2.process(middle))
        }

        mutating func clear() {
            for l in [allpass1.line, delay1, allpass2.line, delay2] { l.clear() }
            damping.clear()
        }
    }

    private let sampleRate: Double, scale: Double
    private var input: SendInput
    private let preDelayLine: DelayLine
    private let echoLine: DelayLine
    private var diffuser: (Allpass, Allpass, Allpass, Allpass)
    private var left: TankState, right: TankState
    private let lines: [DelayLine]
    private var taps: [(line: DelayLine, delay: Int)] = []
    private var inputGain = 0.0

    var level = 64
    var preLowPass = 0 { didSet { input.setLowPass(preLowPass) } }
    var preDelay = 0
    var time = 0
    var delayFeedback = 0
    /// 0–5 rooms, halls and plate; 6 delay, 7 panning delay.
    var character = 0 { didSet { if character != oldValue { clear(); setCharacter() } } }

    init(_ sampleRate: Double) {
        self.sampleRate = sampleRate
        let scale = sampleRate / hardwareRate
        self.scale = scale
        func line(_ n: Int) -> Int { Int((Double(n) * scale).rounded(.up)) }
        input = SendInput(sampleRate)
        preDelayLine = DelayLine(Int(0.127 * sampleRate) + 1)
        echoLine = DelayLine(line(13 + 112 * 127))
        diffuser = (Allpass(line(926)), Allpass(line(381)), Allpass(line(143)), Allpass(line(77)))
        left = TankState(scale)
        right = TankState(scale)
        lines = [diffuser.0.line, diffuser.1.line, diffuser.2.line, diffuser.3.line,
                 left.allpass1.line, left.delay1, left.allpass2.line, left.delay2,
                 right.allpass1.line, right.delay1, right.allpass2.line, right.delay2]
        setCharacter()
    }

    func setMacro(_ m: Int) {
        guard (0...8).contains(m) else { return }
        level = 64
        preDelay = 0
        // 8 is SpessaSynth's own Dattorro plate, not a GS macro: the large hall stands in for it
        character = m == 8 ? 4 : m
        preLowPass = [3, 4, 0, 4, 0, 0, 0, 0, 0][m]
        time = [80, 56, 72, 72, 64, 88, 32, 64, 64][m]
        delayFeedback = [0, 0, 0, 0, 0, 0, 40, 32, 0][m]
    }

    private func length(_ n: Int) -> Int { max(1, Int(jsRound(Double(n) * scale))) }

    private func setCharacter() {
        let c = Self.characters[character < Self.characters.count && character >= 0 ? character : 0]
        diffuser.0.delay = length(c.diffuser[0]) - 1
        diffuser.1.delay = length(c.diffuser[1]) - 1
        diffuser.2.delay = length(c.diffuser[2]) - 1
        diffuser.3.delay = length(c.diffuser[3]) - 1
        diffuser.3.gain = c.lastDiffuserOn ? 0.5 : 0
        func setUp(_ s: inout TankState, _ t: Tank) {
            s.allpass1.delay = length(t.allpass1) - 1
            s.length1 = length(t.delay1) - 1
            s.allpass2.delay = length(t.allpass2) - 1
            s.length2 = length(t.delay2) - 1
            s.damping.setDamping(pole: t.damping, sampleRate)
        }
        setUp(&left, c.left)
        setUp(&right, c.right)
        taps = (c.outLeft + c.outRight).map { (lines[$0.line], Int(jsRound(Double($0.delay) * scale))) }
        inputGain = c.inputGain
    }

    func process(_ x: Samples, _ l: Samples, _ r: Samples, _ n: Int) {
        let out = Double(level) / levelUnity
        let pre = Int(jsRound(Double(max(0, min(127, preDelay))) * sampleRate / 1000))
        let limit = 380.0 / 256
        if character == 6 || character == 7 {
            let t = Double(max(0, min(127, time)))
            let whole = max(1, Int(jsRound((13 + 112 * t) * scale))), half = max(1, Int(jsRound((13 + 56 * t) * scale)))
            let feedback = -31.0 / 63 * min(Double(delayFeedback) / 64, limit)
            for i in 0..<n {
                preDelayLine.write(input.process(Double(x[i])))
                let echo = echoLine.read(whole - 1)
                echoLine.write(preDelayLine.read(pre) + feedback * echo)
                l[i] += Float(out * (character == 7 ? echoLine.read(half) : echo))
                r[i] += Float(out * echo)
            }
            return
        }
        let feedback = -0.55 * limit * Double(min(max(0, time), 108)) / 108
        let (t0, t1, t2, t3) = (taps[0], taps[1], taps[2], taps[3])
        let (t4, t5, t6, t7) = (taps[4], taps[5], taps[6], taps[7])
        for i in 0..<n {
            preDelayLine.write(inputGain * input.process(Double(x[i])))
            let d = diffuser.3.process(diffuser.2.process(diffuser.1.process(diffuser.0.process(preDelayLine.read(pre)))))
            left.process(d, feedback)
            right.process(d, feedback)
            l[i] += Float((t0.line.read(t0.delay) + t1.line.read(t1.delay) + t2.line.read(t2.delay) + t3.line.read(t3.delay)) * out)
            r[i] += Float((t4.line.read(t4.delay) + t5.line.read(t5.delay) + t6.line.read(t6.delay) + t7.line.read(t7.delay)) * out)
        }
    }

    func clear() {
        input.clear()
        preDelayLine.clear()
        echoLine.clear()
        for l in [diffuser.0.line, diffuser.1.line, diffuser.2.line, diffuser.3.line] { l.clear() }
        left.clear()
        right.clear()
    }
}

// MARK: chorus

final class GSChorus {
    private let scale: Double, sampleRate: Double
    private var input: SendInput
    private let line: DelayLine
    private var phase = 0.0
    private var last = 0.0

    var level = 64
    var preLowPass = 0 { didSet { input.setLowPass(preLowPass) } }
    var feedback = 0, delay = 0, rate = 0, depth = 0
    var toReverb = 0, toDelay = 0

    init(_ sampleRate: Double) {
        self.sampleRate = sampleRate
        scale = sampleRate / hardwareRate
        input = SendInput(sampleRate)
        line = DelayLine(Int(Double(127 * 6 + 128 * 5) * scale) + 2)
    }

    func setMacro(_ m: Int) {
        guard (0...7).contains(m) else { return }
        level = 64
        preLowPass = 0
        toDelay = 0
        toReverb = 0
        feedback = [0, 5, 8, 16, 64, 112, 0, 80][m]
        delay = [112, 80, 80, 64, 127, 127, 127, 127][m]
        rate = [3, 9, 3, 9, 2, 1, 0, 0][m]
        depth = [5, 19, 19, 16, 24, 5, 127, 127][m]
    }

    func process(_ x: Samples, _ l: Samples, _ r: Samples, reverb: Samples, delay delaySend: Samples, _ n: Int) {
        let out = Double(level) / levelUnity, fb = Double(feedback) / gainScale
        let rev = Double(toReverb) / gainScale, del = Double(toDelay) / gainScale
        let base = Double(max(0, min(127, delay))) * 6 * scale, sweep = Double(max(0, min(127, depth)) + 1) * 5 * scale
        let step = 2 * Double(rate) * 64 * hardwareRate / 16_777_216 / sampleRate
        for i in 0..<n {
            line.write(input.process(Double(x[i])) + last * fb)
            phase += step
            if phase >= 1 { phase -= 2 }
            let triangle = abs(phase)
            let a = line.readLinear(base + sweep * triangle), b = line.readLinear(base + sweep * (1 - triangle))
            last = a
            l[i] += Float(a * out)
            r[i] += Float(b * out)
            reverb[i] += Float((a + b) * rev)
            delaySend[i] += Float((a + b) * del)
        }
    }

    func clear() {
        input.clear()
        line.clear()
        phase = 0
        last = 0
    }
}

// MARK: delay

final class GSDelay {
    private static let centerMs: [Double] = {
        var t = [Double](repeating: 0.1, count: 0x74)
        for (from, to, start, step) in [(0x01, 0x14, 0.1, 0.1), (0x14, 0x23, 2, 0.2), (0x23, 0x2D, 5, 0.5), (0x2D, 0x37, 10, 1), (0x37, 0x46, 20, 2),
                                        (0x46, 0x50, 50, 5), (0x50, 0x5A, 100, 10), (0x5A, 0x69, 200, 20), (0x69, 0x74, 500, 50)] {
            for v in from..<to { t[v] = start + Double(v - from) * step }
        }
        return t
    }()

    private let sampleRate: Double
    private var input: SendInput
    private let line: DelayLine
    private var last = 0.0

    var level = 64
    var preLowPass = 0 { didSet { input.setLowPass(preLowPass) } }
    var timeCenter = 97 { didSet { if timeCenter != oldValue { line.clear(); last = 0 } } }
    var ratioLeft = 1, ratioRight = 1
    var levelCenter = 127, levelLeft = 0, levelRight = 0
    var feedback = 80
    var toReverb = 0

    init(_ sampleRate: Double) {
        self.sampleRate = sampleRate
        input = SendInput(sampleRate)
        line = DelayLine(Int(sampleRate) + 1)
    }

    func setMacro(_ m: Int) {
        guard (0...9).contains(m) else { return }
        level = 64
        preLowPass = 0
        timeCenter = [97, 106, 115, 83, 105, 109, 115, 93, 109, 110][m]
        ratioLeft = m < 4 ? 1 : m == 9 ? 21 : 12
        ratioRight = m < 4 ? 1 : m == 9 ? 32 : 24
        levelCenter = m < 4 ? 127 : m == 9 ? 97 : 0
        levelLeft = [0, 0, 0, 0, 125, 125, 120, 120, 114, 127][m]
        levelRight = [0, 0, 0, 0, 60, 60, 64, 64, 60, 67][m]
        feedback = [80, 80, 72, 72, 74, 71, 73, 72, 61, 40][m]
        toReverb = m == 8 ? 36 : 0
    }

    func process(_ x: Samples, _ l: Samples, _ r: Samples, reverb: Samples, _ n: Int) {
        let ms = Self.centerMs[max(0, min(0x73, timeCenter))]
        func frames(_ ms: Double) -> Int { max(1, Int(jsRound(min(1000, ms) * sampleRate / 1000))) }
        let dc = frames(ms), dl = frames(ms * Double(ratioLeft) / 24), dr = frames(ms * Double(ratioRight) / 24)
        let gc = Double(levelCenter) / gainScale, gl = Double(levelLeft) / gainScale, gr = Double(levelRight) / gainScale
        let out = Double(level) / levelUnity, rev = Double(toReverb) / gainScale, fb = Double(feedback - 64) * 124 / 8192
        for i in 0..<n {
            line.write(input.process(Double(x[i])) + last * fb)
            last = line.read(dc)
            let c = last * gc, a = line.read(dl) * gl, b = line.read(dr) * gr
            l[i] += Float((a + c) * out)
            r[i] += Float((b + c) * out)
            reverb[i] += Float((a + b + c) * rev)
        }
    }

    func clear() {
        input.clear()
        line.clear()
        last = 0
    }
}

// MARK: equalizer

/// Two shelves on the parts that use the equalizer (all of them by default; flat until a file sets it).
struct GSEqualizer {
    private struct Shelf {
        var b0 = 1.0, b1 = 0.0, a1 = 0.0, zl = 0.0, zr = 0.0

        mutating func set(_ b0: Double, _ b1: Double, _ a0: Double, _ a1: Double, cut: Bool) {
            // a cut is the inverse of the boost
            let (n0, n1, d0, d1) = cut ? (a0, a1, b0, b1) : (b0, b1, a0, a1)
            (self.b0, self.b1, self.a1) = (n0 / d0, n1 / d0, d1 / d0)
        }

        @inline(__always) mutating func left(_ x: Double) -> Double { let y = b0 * x + zl; zl = b1 * x - a1 * y; return y }
        @inline(__always) mutating func right(_ x: Double) -> Double { let y = b0 * x + zr; zr = b1 * x - a1 * y; return y }
    }

    private let sampleRate: Double
    private var low = Shelf(), high = Shelf()
    /// Low frequency, low gain, high frequency, high gain (GS 40 02 00–03).
    private var values = [0, 64, 0, 64]
    var isFlat: Bool { values[1] == 64 && values[3] == 64 }

    init(_ sampleRate: Double) { self.sampleRate = sampleRate }

    mutating func set(_ parameter: Int, _ value: Int) {
        guard values.indices.contains(parameter) else { return }
        values[parameter] = value
        func band(_ hz: Double, _ gain: Int) -> (k: Double, g: Double, cut: Bool) {
            let db = Double(max(-12, min(12, gain - 64)))
            return (tan(.pi * hz / sampleRate), pow(10, abs(db) / 20), db < 0)
        }
        let l = band(values[0] & 1 == 0 ? 225 : 425, values[1]), h = band(values[2] & 1 == 0 ? 3000 : 6000, values[3])
        low.set(1 + l.k, l.k - 1, 1 + l.k / l.g, l.k / l.g - 1, cut: l.cut)
        high.set(h.g * (1 + h.k), h.g * (h.k - 1), 1 + h.g * h.k, h.g * h.k - 1, cut: h.cut)
    }

    mutating func reset() { self = GSEqualizer(sampleRate) }

    @inline(__always) mutating func process(_ l: inout Double, _ r: inout Double) {
        l = high.left(low.left(l))
        r = high.right(low.right(r))
    }
}
