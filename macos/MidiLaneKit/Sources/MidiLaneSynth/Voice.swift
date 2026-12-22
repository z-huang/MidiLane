import Foundation

/// Frames rendered at a time. MIDI events and controller changes take effect on these boundaries, as in the web player
/// (one AudioWorklet quantum).
let blockSize = 128

/// One sounding sample: oscillator, filter, envelopes and LFOs.
final class Voice {
    var isActive = false
    var isInRelease = false
    /// Released, but held by the sustain pedal.
    var isHeld = false
    var channel = 0
    var noteID = 0
    var note = 0
    var key = 0
    var velocity = 0
    var exclusiveClass = 0
    var startTime = 0.0
    var releaseTime = Double.infinity
    /// Timecents replacing the release (exclusive class, repeated mono notes); 0 = the instrument's.
    var releaseOverride = 0
    var portamentoFrom = -1
    var portamentoDuration = 0.0
    /// Fixed position for drum notes / random pan; 0 = the pan generator.
    var overridePan = 0.0
    var gain = 1.0
    var pitchOffset = 0.0
    var reverbGain = 1.0, chorusGain = 1.0, delayGain = 1.0

    /// Generators as the bank sets them, and with the modulators applied.
    let base: UnsafeMutablePointer<Int32>
    let modulated: UnsafeMutablePointer<Int32>
    private(set) var layer: NoteLayer!
    private var values: [Double] = []

    // oscillator
    private var cursor = 0.0, loopStart = 0, loopEnd = 0, end = 0
    private var looping = false, hasLooped = false, loopMode = 0
    private var tuningCents = 0, tuningRatio = 1.0
    // LFOs
    private var vibPhase = 0.0, vibStart = 0.0, modPhase = 0.0, modStart = 0.0
    private var currentPan = 0.0
    private(set) var volume = VolumeEnvelope()
    private var modEnvelope = ModulationEnvelope()
    private var filter = Filter()

    init() {
        base = .allocate(capacity: Gen.count)
        modulated = .allocate(capacity: Gen.count)
        base.initialize(repeating: 0, count: Gen.count)
        modulated.initialize(repeating: 0, count: Gen.count)
        values.reserveCapacity(64)
    }

    deinit {
        base.deallocate()
        modulated.deallocate()
    }

    @inline(__always) private func g(_ i: Int) -> Double { Double(modulated[i]) }

    func start(_ layer: NoteLayer, on ch: Channel, note: Int, noteID: Int, at now: Double, sampleRate: Double) {
        self.layer = layer
        isActive = true
        isInRelease = false
        isHeld = false
        channel = ch.index
        self.note = note
        self.noteID = noteID
        key = layer.key
        velocity = layer.velocity
        exclusiveClass = layer.exclusiveClass
        startTime = now
        releaseTime = .infinity
        releaseOverride = 0
        portamentoFrom = -1
        portamentoDuration = 0
        tuningCents = 0
        tuningRatio = 1
        for i in 0..<Gen.count { base[i] = layer.generators[i] }
        values.removeAll(keepingCapacity: true)
        for _ in layer.modulators { values.append(0) }
        updateModulators(ch)

        volume.start(modulated, key: key, sampleRate)
        modEnvelope.start(modulated, key: key, at: now)
        filter = Filter()
        vibStart = now + timecentsToSeconds(g(Gen.delayVibLfo))
        modStart = now + timecentsToSeconds(g(Gen.delayModLfo))
        vibPhase = 0.25
        modPhase = 0.25

        let count = layer.sampleCount
        func clamp(_ x: Int, _ hi: Int) -> Int { max(0, min(hi, x)) }
        func offset(_ fine: Int, _ coarse: Int) -> Int { Int(modulated[fine]) + Int(modulated[coarse]) * 32_768 }
        cursor = Double(clamp(offset(Gen.startOffset, Gen.startCoarse), count - 1))
        end = clamp(count + offset(Gen.endOffset, Gen.endCoarse), count)
        loopStart = clamp(layer.loopStart + offset(Gen.loopStartOffset, Gen.loopStartCoarse), count)
        loopEnd = clamp(layer.loopEnd + offset(Gen.loopEndOffset, Gen.loopEndCoarse), count)
        if loopEnd < loopStart { swap(&loopStart, &loopEnd) }
        loopMode = Int(modulated[Gen.sampleModes])
        if loopEnd - loopStart < 1, loopMode != 2 { loopMode = 0 }
        looping = loopMode == 1 || loopMode == 3
        hasLooped = false
    }

    /// Pan a new voice starts at (it glides to later changes).
    func setPan() {
        currentPan = max(-500, min(500, overridePan != 0 ? overridePan : g(Gen.pan)))
    }

    func release(at now: Double, minimumLength: Double = 0.03) {
        releaseTime = max(now, startTime + minimumLength)
    }

    /// Cut by a note of the same exclusive class.
    func cut(at now: Double) {
        releaseOverride = -2320
        isInRelease = false
        release(at: now, minimumLength: 0.07)
    }

    /// Cut by the same key (mono mode, drums that react to note off).
    func kill(at now: Double) {
        releaseOverride = -12_000
        isInRelease = false
        release(at: now)
    }

    // MARK: modulators

    @inline(__always) private func modulatorValue(_ m: Modulator, _ ch: Channel) -> Double {
        if m.amount == 0 { return 0 }
        let v = Double(m.table[ch.sourceValue(m.source, self)]) * Double(m.amountTable[ch.sourceValue(m.amountSource, self)]) * m.amount
        return m.absolute ? abs(v) : v
    }

    private func setModulated(_ i: Int, _ sum: Double) {
        // the cutoff may leave its range here: the filter clamps it after adding the envelope and LFOs
        if i != Gen.filterFc, let l = Gen.limits[i] {
            modulated[i] = Int32(max(Double(l.min), min(Double(l.max), sum)))
        } else {
            modulated[i] = Int32(max(-32_768, min(32_767, sum)))
        }
    }

    @inline(__always) private func baseValue(_ i: Int, _ ch: Channel) -> Double {
        ch.offsetsEnabled ? max(-32_768, min(32_767, Double(base[i]) + Double(ch.offsets[i]))) : Double(base[i])
    }

    func updateModulators(_ ch: Channel) {
        for i in 0..<Gen.count { setModulated(i, baseValue(i, ch)) }
        let mods = layer.modulators
        for i in 0..<mods.count { values[i] = modulatorValue(mods[i], ch) }
        for i in 0..<mods.count { sum(mods[i].destination, mods, ch) }
    }

    /// Update what a controller (CC or general) drives.
    func updateModulators(_ ch: Channel, isCC: Bool, index: Int) {
        let mods = layer.modulators
        for i in 0..<mods.count {
            let m = mods[i]
            guard (m.source.isCC == isCC && m.source.index == index) || (m.amountSource.isCC == isCC && m.amountSource.index == index) else { continue }
            values[i] = modulatorValue(m, ch)
            sum(m.destination, mods, ch)
        }
    }

    private func sum(_ destination: Int, _ mods: [Modulator], _ ch: Channel) {
        var total = baseValue(destination, ch)
        for j in 0..<mods.count where mods[j].destination == destination { total += values[j] }
        setModulated(destination, total)
    }

    // MARK: rendering

    /// Triangle LFO, -1…1.
    @inline(__always) private func triangle(_ phase: Double) -> Double { 1 - 4 * abs(phase - 0.5) }

    /// Render up to `blockSize` frames, mixing into the synthesizer's buses.
    func render(_ s: Synthesizer, _ ch: Channel, _ n: Int) {
        let now = s.time
        if now < startTime { return }
        if !isInRelease, now >= releaseTime {
            isInRelease = true
            let tc = releaseOverride != 0 ? Double(releaseOverride) : g(Gen.releaseVolEnv)
            if !volume.release(timecents: tc) { isActive = false }
            modEnvelope.release(modulated)
            if loopMode == 3 { looping = false }
        }
        guard isActive else { return }

        // pitch
        var cents = pitchOffset + g(Gen.fineTune) + ch.octaveTuning[key % 12] + ch.tuning
        var semitones = g(Gen.coarseTune)
        if portamentoFrom > -1 {
            let done = min((now - startTime) / portamentoDuration, 1)
            semitones -= Double(key - portamentoFrom) * (1 - done)
        }
        cents += Double(key - layer.rootKey) * g(Gen.scaleTuning)

        var filterCents = 0.0, volumeCb = 0.0
        // vibrato LFO
        if now >= vibStart {
            let toPitch = g(Gen.vibLfoToPitch)
            if toPitch != 0 {
                cents += triangle(vibPhase) * toPitch
                vibPhase += absoluteCentsToHz(g(Gen.freqVibLfo)) * Double(n) / s.sampleRate
                if vibPhase >= 1 { vibPhase -= 1 }
            }
        }
        // modulation LFO
        if now >= modStart {
            let toPitch = g(Gen.modLfoToPitch), toVolume = g(Gen.modLfoToVolume), toFilter = g(Gen.modLfoToFilter)
            if toPitch != 0 || toVolume != 0 || toFilter != 0 {
                let v = triangle(modPhase)
                cents += v * toPitch
                filterCents += v * toFilter
                volumeCb -= v * toVolume
                modPhase += absoluteCentsToHz(g(Gen.freqModLfo)) * Double(n) / s.sampleRate
                if modPhase >= 1 { modPhase -= 1 }
            }
        }
        let envToPitch = g(Gen.modEnvToPitch), envToFilter = g(Gen.modEnvToFilter)
        if envToPitch != 0 || envToFilter != 0 {
            let e = modEnvelope.value(at: now, releaseTime: releaseTime)
            cents += e * envToPitch
            filterCents += e * envToFilter
        }
        let total = cents + semitones * 100
        if Int(total) != tuningCents {
            tuningCents = Int(total)
            tuningRatio = pow(2, total / 1200)
        }

        let target = attenuationToGain(g(Gen.attenuation)) * attenuationToGain(volumeCb)
        if loopMode == 2, !isInRelease { // plays on release only
            isActive = volume.process(n, target)
            return
        }

        let buffer = s.voiceBuffer
        let playing = oscillate(buffer, n)
        var gainNow = volume.gain
        let sounding = volume.process(n, target)
        if volume.startsAtPeak {
            gainNow = volume.gain
            volume.startsAtPeak = false
        }
        isActive = playing && sounding

        // resonance raises the peak: the level goes down by half of it
        let q = g(Gen.filterQ)
        let level = ch.gain * gain * (q != 0 ? Double(Float(pow(10, -q / 400))) : 1)
        gainNow *= level
        let step = (volume.gain * level - gainNow) / Double(n)
        filter.process(buffer, n, gainNow, step, cutoff: g(Gen.filterFc), excursion: filterCents, resonance: q + g(Gen.filterQOffset), s.sampleRate)

        // pan and sends
        var pan = overridePan
        if pan == 0 {
            currentPan += (g(Gen.pan) - currentPan) * s.panSmoothing
            pan = currentPan
        }
        let i = Int(min(max(-500, pan + ch.pan), 500) + 500)
        let pl = Double(panLeftTable[i]), pr = Double(panRightTable[i])
        let l = ch.left, r = ch.right
        ch.hasOutput = true
        for i in 0..<n { l[i] += buffer[i] * pl }
        for i in 0..<n { r[i] += buffer[i] * pr }
        func send(_ amount: Double, _ bus: UnsafeMutablePointer<Double>) {
            guard amount > 0 else { return }
            let a = amount / 1000 * 1.2
            for i in 0..<n { bus[i] += buffer[i] * a }
        }
        send(g(Gen.reverbSend) * reverbGain, s.reverbBus)
        send(g(Gen.chorusSend) * chorusGain, s.chorusBus)
        let delay = g(Gen.delaySend) * delayGain
        if delay > 0 {
            s.delayActive = true
            send(delay, s.delayBus)
        }
    }

    /// Hermite interpolation. Returns false at the end of a sample that doesn't loop.
    private func oscillate(_ out: UnsafeMutablePointer<Double>, _ n: Int) -> Bool {
        let step = tuningRatio * layer.step
        let data = layer.samples
        let scale = 1.0 / 32_768
        var pos = cursor, i = 0
        defer { cursor = pos }

        @inline(__always) func interpolate(_ xm1: Int16, _ x0: Int16, _ x1: Int16, _ x2: Int16, _ t: Double) -> Double {
            let m = Double(xm1), a0 = Double(x0), b0 = Double(x1), p = Double(x2)
            let c = (b0 - m) * 0.5, v = a0 - b0, w = c + v
            let a = w + v + (p - a0) * 0.5, b = w + a
            return (((a * t - b) * t + c) * t + a0) * scale
        }

        if looping {
            let length = loopEnd - loopStart
            let safe = Double(loopEnd - 2)
            while i < n {
                if pos >= Double(hasLooped ? loopStart + 1 : 1) {
                    while i < n, pos < safe {
                        let y = Int(pos)
                        out[i] = interpolate(data[y - 1], data[y], data[y + 1], data[y + 2], pos - Double(y))
                        pos += step
                        i += 1
                    }
                    if i >= n { break }
                }
                if pos >= Double(loopEnd) {
                    hasLooped = true
                    let past = (pos - Double(loopStart)).truncatingRemainder(dividingBy: Double(length))
                    pos = Double(loopStart) + past
                }
                // around the loop points: neighbors wrap
                let y = Int(pos)
                var ym1 = y - 1, y1 = y + 1, y2 = y + 2
                if hasLooped { if ym1 < loopStart { ym1 += length } } else if ym1 < 0 { ym1 = 0 }
                while y1 >= loopEnd { y1 -= length }
                while y2 >= loopEnd { y2 -= length }
                out[i] = interpolate(data[ym1], data[y], data[y1], data[y2], pos - Double(y))
                pos += step
                i += 1
            }
            return true
        }

        let safe = Double(end - 2)
        while i < n {
            if pos >= 1 {
                while i < n, pos < safe {
                    let y = Int(pos)
                    out[i] = interpolate(data[y - 1], data[y], data[y + 1], data[y + 2], pos - Double(y))
                    pos += step
                    i += 1
                }
                if i >= n { break }
            }
            let y = Int(pos)
            if y + 1 >= end {
                while i < n { out[i] = 0; i += 1 }
                return false
            }
            out[i] = interpolate(data[max(0, y - 1)], data[y], data[y + 1], data[min(end - 1, y + 2)], pos - Double(y))
            pos += step
            i += 1
        }
        return true
    }
}

// MARK: envelopes

/// Volume envelope: linear attack, then decay and release that are straight lines in decibels.
struct VolumeEnvelope {
    enum Stage: Int { case delay, attack, hold, decay, sustain }

    private static let silence = 960.0, inaudible = 900.0

    private(set) var gain = 0.0
    /// No attack: the first block starts at full level instead of ramping up from silence.
    var startsAtPeak = false
    private(set) var attenuation = 960.0
    private(set) var stage = Stage.delay
    private var time = 0.0
    private var delayEnd = 0.0, attackEnd = 0.0, attack = 0.0, holdEnd = 0.0, decay = 0.0, decayEnd = 0.0, sustain = 0.0
    private var released = false, releaseStart = 0.0, releaseFrom = 0.0, releaseLength = 0.0
    private var sampleRate = 0.0

    private func frames(_ tc: Double) -> Double { max(0, (rawTimecentsToSeconds(tc) * sampleRate).rounded(.down)) }

    mutating func start(_ g: UnsafeMutablePointer<Int32>, key: Int, _ sampleRate: Double) {
        self = VolumeEnvelope()
        self.sampleRate = sampleRate
        func v(_ i: Int) -> Double { Double(g[i]) }
        func limited(_ tc: Double) -> Double { tc <= -32_768 ? 0 : frames(max(-12_000, tc)) }
        let keys = Double(60 - key)
        sustain = min(Self.silence, v(Gen.sustainVolEnv))
        attack = limited(v(Gen.attackVolEnv))
        decay = frames(v(Gen.decayVolEnv) + keys * v(Gen.keyToVolEnvDecay)) * sustain / Self.silence
        delayEnd = limited(v(Gen.delayVolEnv))
        attackEnd = attack + delayEnd
        startsAtPeak = attackEnd == 0
        let hold = v(Gen.holdVolEnv)
        holdEnd = attackEnd + (hold <= -32_768 ? 0 : frames(max(-12_000, hold) + keys * v(Gen.keyToVolEnvHold)))
        decayEnd = holdEnd + decay
        if attackEnd <= Double(blockSize) { stage = .hold }
    }

    /// Returns false if the voice is silent already.
    mutating func release(timecents: Double) -> Bool {
        releaseStart = time
        if released {
            releaseFrom = attenuation
        } else {
            switch stage {
            case .delay: releaseFrom = Self.silence
            case .attack: releaseFrom = -200 * log10(1 - (attackEnd - time) / attack)
            case .hold: releaseFrom = 0
            case .decay: releaseFrom = (1 - (decayEnd - time) / decay) * sustain
            case .sustain: releaseFrom = sustain
            }
            releaseFrom = releaseFrom.isNaN ? Self.silence : max(0, min(Self.silence, releaseFrom))
            attenuation = releaseFrom
        }
        released = true
        releaseLength = frames(max(-7200, timecents)) * (Self.silence - releaseFrom) / Self.silence
        return releaseFrom < Self.inaudible
    }

    /// Advance; `gain` is then the level at the end of the block. Returns false once the voice has faded out.
    mutating func process(_ n: Int, _ target: Double) -> Bool {
        time += Double(n)
        if released {
            attenuation = releaseLength > 0 ? (time - releaseStart) / releaseLength * (Self.silence - releaseFrom) + releaseFrom : .infinity
            gain = attenuationToGain(attenuation) * target
            return attenuation < Self.inaudible
        }
        if stage == .delay {
            if time < delayEnd { attenuation = Self.silence; gain = 0; return true }
            stage = .attack
        }
        if stage == .attack {
            if time < attackEnd { attenuation = 0; gain = (1 - (attackEnd - time) / attack) * target; return true }
            stage = .hold
        }
        if stage == .hold {
            if time < holdEnd { attenuation = 0; gain = target; return true }
            stage = .decay
        }
        if stage == .decay {
            if time < decayEnd {
                attenuation = (1 - (decayEnd - time) / decay) * sustain
                gain = target * attenuationToGain(attenuation)
                return true
            }
            stage = .sustain
        }
        if sustain >= Self.inaudible { attenuation = Self.silence; gain = 0; return false }
        attenuation = sustain
        gain = target * attenuationToGain(sustain)
        return true
    }
}

/// Modulation envelope (0…1): convex attack, linear decay and release.
struct ModulationEnvelope {
    private var delayEnd = 0.0, attackEnd = 0.0, attack = 0.0, holdEnd = 0.0, decay = 0.0, decayEnd = 0.0, sustain = 0.0
    private var level = 0.0
    private var released = false, releaseFrom = 0.0, releaseLength = 0.0

    private func seconds(_ tc: Double) -> Double { tc <= -10_114 ? 0 : rawTimecentsToSeconds(tc) }

    mutating func start(_ g: UnsafeMutablePointer<Int32>, key: Int, at now: Double) {
        self = ModulationEnvelope()
        func v(_ i: Int) -> Double { Double(g[i]) }
        let keys = Double(60 - key)
        sustain = 1 - v(Gen.sustainModEnv) / 1000
        attack = seconds(v(Gen.attackModEnv))
        decay = seconds(v(Gen.decayModEnv) + keys * v(Gen.keyToModEnvDecay)) * (1 - sustain)
        let hold = v(Gen.holdModEnv)
        delayEnd = now + seconds(v(Gen.delayModEnv))
        attackEnd = delayEnd + attack
        holdEnd = attackEnd + (hold <= -32_768 ? 0 : seconds(max(-12_000, hold) + keys * v(Gen.keyToModEnvHold)))
        decayEnd = holdEnd + decay
    }

    mutating func release(_ g: UnsafeMutablePointer<Int32>) {
        releaseFrom = level
        released = true
        releaseLength = seconds(max(-7200, Double(g[Gen.releaseModEnv]))) * releaseFrom
    }

    mutating func value(at now: Double, releaseTime: Double) -> Double {
        if released { return releaseFrom == 0 ? 0 : max(0, (1 - (now - releaseTime) / releaseLength) * releaseFrom) }
        if now < delayEnd {
            level = 0
        } else if now < attackEnd {
            level = Double(convexAttack[max(0, min(999, Int((1 - (attackEnd - now) / attack) * 1000)))])
        } else if now < holdEnd {
            level = 1
        } else if now < decayEnd {
            level = (1 - (decayEnd - now) / decay) * (sustain - 1) + 1
        } else {
            level = sustain
        }
        return level
    }
}

// MARK: filter

/// Resonant 2-pole low-pass with a smoothed cutoff.
struct Filter {
    private var a0 = 0.0, a1 = 0.0, a2 = 0.0, a3 = 0.0, a4 = 0.0
    private var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0
    private var lastCutoff = Double.infinity, lastResonance = 0.0
    private var base = 13_500.0
    private var started = false

    /// Filter `buffer` in place, applying a gain that starts at `gain` and grows by `gainStep` per frame.
    mutating func process(_ buffer: UnsafeMutablePointer<Double>, _ n: Int, _ gain: Double, _ gainStep: Double,
                          cutoff: Double, excursion: Double, resonance: Double, _ sampleRate: Double) {
        if started {
            let step = 300 * 44_100 / sampleRate
            let low = 1500 - excursion, high = 13_500 - excursion
            let from = max(low, min(high, base)), to = max(low, min(high, cutoff))
            base = abs(to - from) <= step ? cutoff : from + (to > from ? step : -step)
        } else {
            started = true
            base = cutoff
        }
        let target = base + excursion
        var g = gain
        if base > 13_499, target > 13_499, resonance == 0 { // fully open
            let last = buffer[n - 1]
            for i in 0..<n { buffer[i] *= gain + gainStep * Double(i) }
            x1 = last; x2 = last; y1 = last; y2 = last
            return
        }
        if abs(lastCutoff - target) > 1 || lastResonance != resonance {
            lastCutoff = target
            lastResonance = resonance
            setCoefficients(target.rounded(.towardZero), resonance, sampleRate)
        }
        for i in 0..<n {
            let x = buffer[i]
            let y = a0 * x + a1 * x1 + a2 * x2 - a4 * y2 - a3 * y1
            x2 = x1
            x1 = x
            y2 = y1
            y1 = y
            buffer[i] = y * g
            g += gainStep
        }
        if !(abs(y1) * max(g, 1e-9) < 1000) { (x1, x2, y1, y2) = (0, 0, 0, 0) }
    }

    private mutating func setCoefficients(_ cents: Double, _ resonance: Double, _ sampleRate: Double) {
        let below = min(1, pow(2, (cents - 1500) / 1200))
        let hz = min(absoluteCentsToHz(max(1500, cents)), sampleRate * 0.45)
        let peak = attenuationToGain(-(resonance - 30.1))
        let w = 2 * .pi * hz / sampleRate
        let c = cos(w), alpha = sin(w) / (2 * peak)
        let b1 = (1 - c) * below * below, d = 1 + alpha
        a0 = b1 / 2 / d
        a1 = b1 / d
        a2 = a0
        a3 = -2 * c / d
        a4 = (1 - alpha) / d
    }
}
