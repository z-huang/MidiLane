import Foundation

/// A SoundFont synthesizer in plain Swift: a port of the parts of SpessaSynth (https://github.com/spessasus/spessasynth_core,
/// Apache-2.0; what the web player plays with) that GM and
/// GS files use, so the app sounds like the web version. Covers the SoundFont 2.04 voice model, GS reverb / chorus /
/// delay / equalizer, RPNs, GS NRPNs, drum parameters, portamento, mono mode and the common GM / GS / XG SysEx.
/// Not ported: GS insertion effects, XG effects (XG files play through the GS ones), the GS controller matrix, user
/// drum sets and per-note tuning dumps.
///
/// Not thread-safe: one thread at a time.
final class Synthesizer {
    let sampleRate: Double
    let bank: SoundFont
    private(set) var channels: [Channel] = []
    private var voices: [Voice]
    /// Seconds rendered.
    private(set) var time = 0.0
    private var block = 0
    let panSmoothing: Double

    private(set) var system = MidiSystem.gs
    private var masterVolume = 1.0, masterPan = 0.0, masterShift = 0.0, masterTune = 0.0
    private let reverb: GSReverb, chorus: GSChorus, delay: GSDelay
    private var equalizer: GSEqualizer
    var delayActive = false

    /// Mix buses, `blockSize` frames each.
    let voiceBuffer, dryLeft, dryRight, eqLeft, eqRight, reverbBus, chorusBus, delayBus: UnsafeMutablePointer<Double>
    private let storage: UnsafeMutablePointer<Double>
    private let effectStorage: UnsafeMutablePointer<Float>
    private var random = SystemRandomNumberGenerator()

    private static let voiceLimit = 1024

    init(bank: SoundFont, channels count: Int = 16) {
        warmUpTables()
        self.bank = bank
        sampleRate = bank.sampleRate
        panSmoothing = 0.05 * 44_100 / sampleRate
        reverb = GSReverb(sampleRate)
        chorus = GSChorus(sampleRate)
        delay = GSDelay(sampleRate)
        equalizer = GSEqualizer(sampleRate)
        storage = .allocate(capacity: blockSize * 8)
        storage.initialize(repeating: 0, count: blockSize * 8)
        effectStorage = .allocate(capacity: blockSize * 3)
        effectStorage.initialize(repeating: 0, count: blockSize * 3)
        voiceBuffer = storage
        dryLeft = storage + blockSize
        dryRight = storage + blockSize * 2
        eqLeft = storage + blockSize * 3
        eqRight = storage + blockSize * 4
        reverbBus = storage + blockSize * 5
        chorusBus = storage + blockSize * 6
        delayBus = storage + blockSize * 7
        voices = (0..<350).map { _ in Voice() }
        voices.reserveCapacity(Self.voiceLimit)
        channels = (0..<max(16, count)).map { Channel(index: $0) }
        reset(.gs)
    }

    deinit {
        storage.deallocate()
        effectStorage.deallocate()
    }

    var activeVoices: Int { voices.lazy.filter(\.isActive).count }

    // MARK: reset

    func reset(_ system: MidiSystem) {
        for c in channels { stopNotes(c, hard: false) }
        self.system = system
        masterVolume = 1
        masterPan = 0
        masterShift = 0
        masterTune = 0
        reverb.clear()
        chorus.clear()
        delay.clear()
        reverb.setMacro(4)
        chorus.setMacro(2)
        delay.setMacro(0)
        equalizer.reset()
        delayActive = false
        for c in channels { reset(c) }
    }

    private func reset(_ c: Channel) {
        c.cc = Channel.defaultControllers
        c.pressure = 0
        for i in 0..<128 { c.keyPressure[i] = 0; c.keysDown[i] = false }
        c.bend = 8192
        c.bendRange = 2
        c.modulationDepth = 50
        c.keyShift = 0
        c.fineTune = 0
        c.isPoly = true
        c.randomPan = false
        c.eqEnabled = true
        c.assignMode = 2
        c.drumMap = c.isChannel10 ? 1 : 0
        c.velocityDepth = 64
        c.velocityOffset = 64
        for i in 0..<12 { c.octaveTuning[i] = 0 }
        c.lastPortamentoNote = system == .xg ? 60 : -1
        c.portamentoForced = false
        c.lastMonoNote = -1
        c.parameterIsRegistered = true
        c.nrpnGenerator = 0
        c.offsetsEnabled = false
        for i in 0..<Gen.count { c.offsets[i] = 0 }
        c.patch.bankMSB = system.defaultBank
        c.patch.bankLSB = 0
        program(c, 0)
        setDrums(c, c.isChannel10)
        updateDerived(c)
        for v in voices where v.isActive && v.channel == c.index { v.updateModulators(c) }
    }

    private func updateDerived(_ c: Channel) {
        c.shift = c.isDrum ? 0 : Int(masterShift + c.keyShift)
        c.tuning = c.isDrum ? (system == .xg ? c.keyShift * 100 : 0) : masterTune + c.fineTune
        c.pan = (masterPan + c.mixPan) * 500
        c.gain = 0.6 * masterVolume * masterVolume * c.mixGain
    }

    private func updateDerived() { for c in channels { updateDerived(c) } }

    /// Mixer of a channel: linear gain, pan -1…1. Muting cuts what sounds.
    func setMix(_ channel: Int, muted: Bool, gain: Double, pan: Double) {
        guard channels.indices.contains(channel) else { return }
        let c = channels[channel]
        c.mixGain = gain
        c.mixPan = pan
        if muted, !c.isMuted { stopNotes(c, hard: true) }
        c.isMuted = muted
        updateDerived(c)
    }

    // MARK: messages

    /// A channel message. `kind` is the status byte's high nibble.
    func message(_ kind: UInt8, _ channel: Int, _ d1: Int, _ d2: Int) {
        guard channels.indices.contains(channel) else { return }
        let c = channels[channel]
        switch kind {
        case 0x80: noteOff(c, d1)
        case 0x90: noteOn(c, d1, d2)
        case 0xA0:
            c.keyPressure[d1] = d2
            update(c, isCC: false, ModSource.polyPressure)
        case 0xB0: control(c, d1, d2)
        case 0xC0: program(c, d1)
        case 0xD0:
            c.pressure = d1
            update(c, isCC: false, ModSource.channelPressure)
        case 0xE0:
            c.bend = d2 << 7 | d1
            update(c, isCC: false, ModSource.pitchWheel)
        default: break
        }
    }

    @inline(__always) private func update(_ c: Channel, isCC: Bool, _ index: Int) {
        for v in voices where v.isActive && v.channel == c.index { v.updateModulators(c, isCC: isCC, index: index) }
    }

    private func noteOn(_ c: Channel, _ note: Int, _ rawVelocity: Int, retrigger: Bool = false) {
        guard rawVelocity > 0 else { noteOff(c, note); return }
        guard !c.isMuted, let preset = c.preset else { return }
        let velocity = max(0, min(127, Int((Double(rawVelocity * c.velocityDepth) / 64).rounded(.down)) + (c.velocityOffset - 64) * 2))
        if c.isDrum, !c.drums[note].noteOn { return }
        let bankNote = note + c.shift
        guard (0...127).contains(bankNote) else { return }
        if c.assignMode == 0 { kill(c, note) }

        let previous = c.lastPortamentoNote, glideTime = c.cc[5] >> 7
        var glideFrom = -1, glide = 0.0
        if c.portamentoForced || c.cc[65] >= 8192, !c.isDrum, previous >= 0, previous != note, glideTime > 0 {
            glideFrom = previous
            glide = portamentoSeconds(time: glideTime, distance: abs(note - previous))
            c.portamentoForced = false
        }
        c.lastPortamentoNote = note
        c.keysDown[note] = true
        if !c.isPoly, !c.isDrum {
            if c.lastMonoNote >= 0, c.lastMonoNote != note { kill(c, c.lastMonoNote) }
            c.lastMonoNote = note
            c.lastMonoVelocity = rawVelocity
        }

        let layers = bank.layers(preset, note: bankNote, velocity: velocity)
        var pan = 0.0
        func randomPan() -> Double { Double(Int.random(in: -500...500, using: &random)) }
        if c.randomPan { pan = randomPan() }
        let drum = c.isDrum ? c.drums[note] : nil
        if let d = drum, d.pan != 64 {
            if d.pan == 0 {
                pan = randomPan()
            } else {
                pan = Double(max(-63, min(63, d.pan - 64 + (c.cc[10] >> 7) - 64))) / 63 * 500
                if pan == 0 { pan = 1 }
            }
        }
        if let d = drum, d.delay > 0 { delayActive = true }
        let id = c.noteOnCount[note]
        if !retrigger { c.noteOnCount[note] += 1 }

        for l in layers {
            let group = drum.map { $0.group != 0 ? $0.group : l.exclusiveClass } ?? l.exclusiveClass
            guard group != 0 else { continue }
            for v in voices where v.isActive && v.channel == c.index && v.exclusiveClass == group { v.cut(at: time) }
        }
        for l in layers {
            let v = freeVoice()
            v.start(l, on: c, note: note, noteID: id, at: time, sampleRate: sampleRate)
            v.portamentoFrom = glideFrom
            v.portamentoDuration = glide
            v.overridePan = pan
            v.setPan()
            if let d = drum {
                if d.group != 0 { v.exclusiveClass = d.group }
                v.pitchOffset = d.pitchFine + d.pitchCoarse * 100
                v.gain = pow(Double(d.level) / 120, 2)
                v.reverbGain = Double(d.reverb) / 127
                v.chorusGain = Double(d.chorus) / 127
                v.delayGain = Double(d.delay) / 127
            } else {
                v.pitchOffset = 0
                v.gain = 1
                v.reverbGain = 1
                v.chorusGain = 1
                v.delayGain = 1
            }
        }
    }

    private func freeVoice() -> Voice {
        if let v = voices.first(where: { !$0.isActive }) { return v }
        if voices.count < Self.voiceLimit {
            let v = Voice()
            voices.append(v)
            return v
        }
        // steal the least audible one
        func priority(_ v: Voice) -> Double {
            (channels[v.channel].isDrum ? 5 : 0) - (v.isInRelease ? 5 : 0) + Double(v.velocity) / 25 - Double(v.volume.stage.rawValue) - v.volume.attenuation / 200
        }
        return voices.min { priority($0) < priority($1) }!
    }

    private func noteOff(_ c: Channel, _ note: Int) {
        c.keysDown[note] = false
        if c.isDrum, c.drums[note].noteOff { kill(c, note); return }
        let mono = !c.isPoly && !c.isDrum
        let held = c.cc[64] >= 8192 && !mono
        let id = c.noteOffCount[note]
        if id < c.noteOnCount[note] { c.noteOffCount[note] += 1 }
        for v in voices where v.isActive && v.channel == c.index && v.note == note && v.noteID == id && !v.isInRelease {
            if held { v.isHeld = true } else { v.release(at: time) }
        }
        // mono: back to the highest key still down
        if mono, c.lastMonoNote == note, let key = c.keysDown.lastIndex(of: true) { noteOn(c, key, c.lastMonoVelocity, retrigger: true) }
    }

    private func kill(_ c: Channel, _ note: Int) {
        c.noteOnCount[note] = 0
        c.noteOffCount[note] = 0
        for v in voices where v.isActive && v.channel == c.index && v.note == note { v.kill(at: time) }
    }

    /// `hard`: silence now; otherwise the notes are released.
    private func stopNotes(_ c: Channel, hard: Bool) {
        for i in 0..<128 { c.noteOnCount[i] = 0; c.noteOffCount[i] = 0; c.keysDown[i] = false }
        if hard { c.lastMonoNote = -1 }
        for v in voices where v.isActive && v.channel == c.index {
            if hard { v.isActive = false } else if !v.isInRelease { v.release(at: time) }
        }
    }

    func stopAllNotes(hard: Bool) { for c in channels { stopNotes(c, hard: hard) } }

    // MARK: programs

    private func program(_ c: Channel, _ number: Int) {
        if c.patch.isDrumKit, system.usesXGBanks { c.patch = Patch(program: 0, bankMSB: system.drumBank, bankLSB: 0, isDrumKit: false) }
        c.patch.program = number
        let p = bank.preset(for: c.patch, system: system, channel10: c.isChannel10)
        c.preset = p
        if p.isDrum != c.isDrum {
            c.isDrum = p.isDrum
            c.lastMonoNote = -1
            updateDerived(c)
        }
        if c.isDrum { c.drums = DrumKey.defaults(xg: system == .xg) }
    }

    private func setDrums(_ c: Channel, _ on: Bool) {
        if system.usesXGBanks {
            c.patch.isDrumKit = false
            if on {
                if SoundFont.isXGDrumBank(c.patch.bankMSB) { return }
                c.patch.bankMSB = system.drumBank
            } else {
                if c.isChannel10, system == .xg { return }
                c.patch.bankMSB = system.defaultBank
            }
        } else {
            if on == c.patch.isDrumKit { return }
            c.patch.isDrumKit = on
        }
        program(c, c.patch.program)
    }

    /// Part mode (GS "use for rhythm part", XG part mode): 0 melodic, otherwise a drum map.
    private func setPartMode(_ c: Channel, _ map: Int) {
        let on = map != 0
        if system.usesXGBanks {
            if !on, c.isChannel10, system == .xg { return }
            c.drumMap = map
            let before = c.isDrum
            setDrums(c, on)
            if on, !before { program(c, 0) }
            return
        }
        let previous = c.drumMap
        c.drumMap = map
        guard on != c.patch.isDrumKit || map != previous else { return }
        c.patch = Patch(program: 0, bankMSB: 0, bankLSB: 0, isDrumKit: on)
        program(c, 0)
    }

    // MARK: controllers

    private func control(_ c: Channel, _ n: Int, _ value: Int) {
        if n == 38 { c.cc[6] = c.cc[6] & 0x3F80 | value }
        c.cc[n] = value << 7 | c.cc[n] & 0x7F
        switch n {
        case 0:
            if system == .gm || (c.isChannel10 && system == .xg && ![120, 126, 127].contains(value)) { break }
            c.patch.bankMSB = value
        case 32:
            if system != .gm { c.patch.bankLSB = value }
        case 6, 38: dataEntry(c)
        case 98:
            if c.cc[99] >> 7 == 120 { // SoundFont NRPN: the generator number, in steps
                if c.nrpnGenerator % 100 != 0 { c.nrpnGenerator = 0 }
                switch value {
                case 100: c.nrpnGenerator += 100
                case 101: c.nrpnGenerator += 1000
                case 102: c.nrpnGenerator += 10_000
                case ..<100: c.nrpnGenerator += value
                default: break
                }
            }
            c.cc[6] = 0
            c.parameterIsRegistered = false
        case 99:
            c.nrpnGenerator = 0
            c.cc[6] = 0
            c.parameterIsRegistered = false
        case 100, 101:
            c.cc[6] = 0
            c.parameterIsRegistered = true
        case 120: stopNotes(c, hard: true)
        case 121: resetControllers(c)
        case 123...127:
            if c.cc[64] >= 8192, c.isPoly || c.isDrum {
                for i in 0..<128 { c.noteOnCount[i] = 0; c.noteOffCount[i] = 0; c.keysDown[i] = false }
                for v in voices where v.isActive && v.channel == c.index && !v.isInRelease { v.isHeld = true }
            } else {
                stopNotes(c, hard: false)
            }
            if n == 126 || n == 127, c.isPoly != (n == 127) {
                c.isPoly = n == 127
                c.lastMonoNote = -1
            }
        case 64:
            if value < 64 {
                for v in voices where v.isActive && v.channel == c.index && v.isHeld {
                    v.isHeld = false
                    v.release(at: time)
                }
            }
            update(c, isCC: true, n)
        case 84:
            c.lastPortamentoNote = value
            c.portamentoForced = true
        case 10:
            c.randomPan = false
            update(c, isCC: true, n)
        case 94:
            if value > 0 { delayActive = true }
            update(c, isCC: true, n)
        default: update(c, isCC: true, n)
        }
    }

    /// CC 121 (RP-015): what a "reset all controllers" leaves alone (volume, pan, sends, program…) stays.
    private func resetControllers(_ c: Channel) {
        message(0xE0, c.index, 0, 64)
        message(0xD0, c.index, 0, 0)
        for n in [1, 33, 11, 43, 64, 65, 66, 67, 101, 100, 99, 98] where c.cc[n] != Channel.defaultControllers[n] {
            control(c, n, Channel.defaultControllers[n] >> 7)
        }
        for i in 0..<128 { c.keyPressure[i] = 0 }
        update(c, isCC: false, ModSource.polyPressure)
    }

    private func dataEntry(_ c: Channel) {
        let value = c.cc[6]
        if c.parameterIsRegistered {
            switch c.cc[101] | c.cc[100] >> 7 {
            case 0:
                c.bendRange = Double(value >> 7) + Double(value & 0x7F) / 100
                update(c, isCC: false, ModSource.pitchWheelRange)
            case 1: c.fineTune = Double(value - 8192) / 81.92
            case 2: c.keyShift = Double((value >> 7) - 64)
            case 5:
                c.modulationDepth = Double(value) / 1.28
                update(c, isCC: false, ModSource.modulationDepth)
            default: break
            }
            updateDerived(c)
            return
        }
        let msb = c.cc[99] >> 7, lsb = c.cc[98] >> 7, coarse = value >> 7
        if msb == 127 && lsb == 127 || system == .gm { return }
        switch msb {
        case 1:
            let target = [0x08: 76, 0x09: 77, 0x0A: 78, 0x20: 74, 0x21: 71, 0x63: 73, 0x64: 75, 0x66: 72][lsb]
            if let target { control(c, target, coarse) }
        case 0x18: c.drums[lsb].pitchCoarse = Double(coarse - 64) * (system == .xg || c.patch.bankLSB == 1 ? 1 : 0.5)
        case 0x19: c.drums[lsb].pitchFine = Double(coarse - 64)
        case 0x1A: c.drums[lsb].level = coarse
        case 0x1C: c.drums[lsb].pan = coarse
        case 0x1D: c.drums[lsb].reverb = coarse
        case 0x1E: c.drums[lsb].chorus = coarse
        case 0x1F: c.drums[lsb].delay = coarse
        case 120:
            let g = c.nrpnGenerator
            guard lsb <= 100, g < Gen.end, Gen.limits[g] != nil else { return }
            c.offsets[g] = Int32(max(-32_768, min(32_767, (value - 8192) * Gen.nrpnScale(g))))
            c.offsetsEnabled = true
            for v in voices where v.isActive && v.channel == c.index { v.updateModulators(c) }
        default: break
        }
    }

    // MARK: SysEx

    /// A system exclusive message without its F0. `offset`: first channel of the track's MIDI port. Ignored if it holds
    /// anything but 7-bit data before the closing F7: the bytes are used as key and controller numbers.
    func sysEx(_ m: [UInt8], channelOffset offset: Int = 0) {
        let b = m.prefix { $0 != 0xF7 }.map(Int.init)
        guard b.allSatisfy({ $0 < 0x80 }) else { return }
        func at(_ i: Int) -> Int { i < b.count ? b[i] : 0 }
        guard b.count >= 4 else { return }
        switch b[0] {
        case 0x7E where b[2] == 0x09:
            if let s: MidiSystem = [1: .gm, 2: .gs, 3: .gm2][b[3]] { reset(s) }
        case 0x7E, 0x7F:
            if b[2] == 0x08 { octaveTuning(b, offset) }
            guard b[0] == 0x7F, b[2] == 0x04, b.count >= 6 else { return }
            let value = b[5] << 7 | b[4]
            switch b[3] {
            case 1: masterVolume = Double(value) / 16_383
            case 2: masterPan = Double(value - 8192) / 8192
            case 3: masterTune = Double(value - 8192) / 81.92
            case 4: masterShift = Double(b[5] - 64)
            case 5 where b.count >= 11 && Array(b[4...7]) == [1, 1, 1, 1]:
                switch (b[8], b[9]) {
                case (1, 0): reverb.setMacro(b[10] == 8 ? 5 : b[10])
                case (1, 1): reverb.time = b[10]
                case (2, 0): chorus.setMacro(b[10])
                case (2, 1): chorus.rate = b[10]
                case (2, 2): chorus.depth = b[10]
                case (2, 3): chorus.feedback = b[10]
                case (2, 4): chorus.toReverb = b[10]
                default: break
                }
            default: break
            }
            updateDerived()
        case 0x41 where b[3] == 0x12 && b[2] == 0x42 && b.count >= 8: roland(b, offset, at)
        case 0x41 where b[3] == 0x12 && b[2] == 0x16 && at(4) == 0x10 && b.count >= 8: // MT-32 master volume
            masterVolume = Double(b[7]) / 100
            updateDerived()
        case 0x43 where b[2] == 0x4C && b[1] >> 4 < 2 && b.count >= 7: yamaha(b, offset, at)
        default: break
        }
    }

    private func octaveTuning(_ b: [Int], _ offset: Int) {
        guard b[3] == 8 || b[3] == 9, b.count >= (b[3] == 8 ? 19 : 31) else { return }
        // (in steps: Xcode 26 gives up on type-checking it as one expression)
        let cents = (0..<12).map { (i: Int) -> Double in
            if b[3] == 8 { return Double(b[7 + i] - 64) }
            let value: Int = b[7 + i * 2] << 7 | b[8 + i * 2]
            return (Double(value - 8192) / 81.92).rounded(.down)
        }
        for ch in 0..<16 {
            let on = ch >= 14 ? b[4] >> (ch - 14) & 1 : ch >= 7 ? b[5] >> (ch - 7) & 1 : b[6] >> ch & 1
            if on == 1, channels.indices.contains(ch + offset) { channels[ch + offset].octaveTuning = cents }
        }
    }

    private static let gsParts = [9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]

    private func roland(_ b: [Int], _ portOffset: Int, _ at: (Int) -> Int) {
        let (a1, a2, a3, data) = (b[4], b[5], b[6], b[7])
        if a1 == 0, a2 == 0, a3 == 0x7F, data <= 1 { reset(.gs); return }
        if system == .gm, !(a1 == 0x40 && a2 == 0 && a3 == 0x7F) { return }
        if a1 == 0x41 || a1 == 0x51 { // drum setup of a map
            for c in channels where c.drumMap == a2 >> 4 + 1 {
                switch a2 & 15 {
                case 1: c.drums[a3].pitchCoarse = Double(data - 60) * (c.patch.bankLSB == 1 ? 1 : 0.5)
                case 2: c.drums[a3].level = data
                case 3: c.drums[a3].group = data
                case 4: c.drums[a3].pan = data
                case 5: c.drums[a3].reverb = data
                case 6: c.drums[a3].chorus = data
                case 7: c.drums[a3].noteOff = data == 1
                case 8: c.drums[a3].noteOn = data == 1
                case 9: c.drums[a3].delay = data
                default: break
                }
            }
            return
        }
        guard a1 == 0x40 || a1 == 0x50 else { return }
        let offset = portOffset + (a1 == 0x50 ? 16 : 0)
        switch a2 {
        case 0:
            switch a3 {
            case 0x00: masterTune = Double((data << 12 | at(8) << 8 | at(9) << 4 | at(10)) - 1024) / 10
            case 0x04: masterVolume = Double(data) / 127
            case 0x05: masterShift = Double(data - 64)
            case 0x06: masterPan = max(-1, Double(data - 64) / 63)
            case 0x7F: if data == 0 { reset(.gs) } else if data == 0x7F { reset(.gm) }
            default: break
            }
            updateDerived()
        case 1:
            switch a3 {
            case 0x30: reverb.setMacro(data)
            case 0x31: reverb.character = data == 8 ? 4 : data
            case 0x32: reverb.preLowPass = data
            case 0x33: reverb.level = data
            case 0x34: reverb.time = data
            case 0x35: reverb.delayFeedback = data
            case 0x37: reverb.preDelay = data
            case 0x38: chorus.setMacro(data)
            case 0x39: chorus.preLowPass = data
            case 0x3A: chorus.level = data
            case 0x3B: chorus.feedback = data
            case 0x3C: chorus.delay = data
            case 0x3D: chorus.rate = data
            case 0x3E: chorus.depth = data
            case 0x3F: chorus.toReverb = data
            case 0x40:
                chorus.toDelay = data
                if data > 0 { delayActive = true }
            case 0x50: delay.setMacro(data)
            case 0x51: delay.preLowPass = data
            case 0x52: delay.timeCenter = data
            case 0x53: delay.ratioLeft = data
            case 0x54: delay.ratioRight = data
            case 0x55: delay.levelCenter = data
            case 0x56: delay.levelLeft = data
            case 0x57: delay.levelRight = data
            case 0x58: delay.level = data
            case 0x59: delay.feedback = data
            case 0x5A: delay.toReverb = data
            default: break
            }
        case 2: equalizer.set(a3, data)
        case 0x10...0x1F, 0x20...0x2F, 0x40...0x4F:
            let ch = Self.gsParts[a2 & 15] + offset
            guard channels.indices.contains(ch) else { return }
            rolandPart(channels[ch], a2 >> 4, a3, data, b.count, at)
        default: break
        }
    }

    private func rolandPart(_ c: Channel, _ block: Int, _ a3: Int, _ data: Int, _ count: Int, _ at: (Int) -> Int) {
        if block == 2 {
            if a3 == 0x04 { // mod wheel → vibrato depth
                c.modulationDepth = jsRound(6.4 * Double(data)) / 1.28
                update(c, isCC: false, ModSource.modulationDepth)
            } else if a3 == 0x10 {
                c.bendRange = Double(max(0, min(24, data - 64)))
                update(c, isCC: false, ModSource.pitchWheelRange)
            }
            return
        }
        if block == 4 {
            if a3 == 0x00 { control(c, 32, data) }
            if a3 == 0x20 { c.eqEnabled = data == 1 }
            return
        }
        switch a3 {
        case 0x00:
            control(c, 0, data)
            program(c, at(8) & 127)
        case 0x13:
            c.isPoly = data == 1
            c.lastMonoNote = -1
        case 0x14: c.assignMode = data
        case 0x15: setPartMode(c, data)
        case 0x16: c.keyShift = Double(data - 64)
        case 0x1A: c.velocityDepth = data
        case 0x1B: c.velocityOffset = data
        case 0x1C: if data == 0 { c.randomPan = true } else { control(c, 10, data) }
        case 0x2A: c.fineTune = Double((data << 7 | at(8)) - 8192) / 81.92
        case 0x40: // scale tuning, C…B
            for i in 0..<max(0, min(12, count - 8)) { c.octaveTuning[i] = Double(at(7 + i) - 64) }
        default:
            let target = [0x19: 7, 0x21: 93, 0x22: 91, 0x2C: 94, 0x30: 76, 0x31: 77, 0x32: 74, 0x33: 71, 0x34: 73, 0x35: 75, 0x36: 72, 0x37: 78][a3]
            if let target { control(c, target, data) }
        }
        updateDerived(c)
    }

    /// XG: resets, master settings and the part parameters that map to controllers.
    private func yamaha(_ b: [Int], _ offset: Int, _ at: (Int) -> Int) {
        let (a1, a2, a3, data) = (b[3], b[4], b[5], b[6])
        if a1 == 0, a2 == 0 {
            if a3 == 0x7E || a3 == 0x7F { reset(.xg); return }
            if system == .gm { return }
            switch a3 {
            case 0x00: // four nibbles
                let nibbles: [Int] = [data, at(7), at(8), at(9)]
                let value: Int = nibbles.reduce(0) { $0 << 4 | $1 & 15 }
                masterTune = Double(value - 1024) / 10
            case 0x04: masterVolume = Double(data) / 127
            case 0x05: masterVolume = Double(127 - data) / 127
            case 0x06: masterShift = Double(data - 64)
            default: break
            }
            updateDerived()
            return
        }
        guard system != .gm, a1 == 0x08, channels.indices.contains(a2 + offset) else { return }
        let c = channels[a2 + offset]
        switch a3 {
        case 0x01: control(c, 0, data)
        case 0x02: control(c, 32, data)
        case 0x03: program(c, data)
        case 0x05: c.isPoly = data == 1
        case 0x06: c.assignMode = data
        case 0x07: setPartMode(c, data)
        case 0x08: c.keyShift = Double(data - 64)
        case 0x0B: control(c, 7, data)
        case 0x0C: c.velocityDepth = data
        case 0x0D: c.velocityOffset = data
        case 0x0E: if data == 0 { c.randomPan = true } else { control(c, 10, data) }
        case 0x12: control(c, 93, data)
        case 0x13: control(c, 91, data)
        case 0x14: control(c, 94, data)
        case 0x15...0x1C: control(c, [76, 77, 78, 74, 71, 73, 75, 72][a3 - 0x15], data)
        case 0x20: rolandPart(c, 2, 0x04, min(data, 40), b.count, at)
        case 0x23: rolandPart(c, 2, 0x10, data, b.count, at)
        case 0x67: control(c, 65, data == 1 ? 127 : 0)
        default: break
        }
        updateDerived(c)
    }

    // MARK: rendering

    /// Render `blockSize` frames, adding to `left` and `right`.
    func render(_ left: Samples, _ right: Samples) {
        let n = blockSize
        (storage + n).update(repeating: 0, count: n * 7)
        for v in voices where v.isActive { v.render(self, channels[v.channel], n) }
        block += 1
        for c in channels { c.mixOutput(block, c.eqEnabled ? eqLeft : dryLeft, c.eqEnabled ? eqRight : dryRight) }

        let rev = effectStorage, cho = effectStorage + n, del = effectStorage + n * 2
        for i in 0..<n {
            rev[i] = Float(reverbBus[i])
            cho[i] = Float(chorusBus[i])
            del[i] = Float(delayBus[i])
        }
        if !equalizer.isFlat { for i in 0..<n { equalizer.process(&eqLeft[i], &eqRight[i]) } }
        for i in 0..<n {
            left[i] += Float(dryLeft[i] + eqLeft[i])
            right[i] += Float(dryRight[i] + eqRight[i])
        }
        chorus.process(cho, left, right, reverb: rev, delay: del, n)
        if delayActive { delay.process(del, left, right, reverb: rev, n) }
        reverb.process(rev, left, right, n)
        time += Double(n) / sampleRate // summed like the web player's clock, so events round to the same block
    }
}

extension Synthesizer {
    /// Build the layers of every note in `events` and read their samples from disk.
    func preload(_ events: [SynthEvent]) {
        var seen = Set<Int>()
        for e in events {
            guard channels.indices.contains(e.channel) else { continue }
            if e.kind == 0xF0 { sysEx(e.data, channelOffset: e.channel); continue }
            // only what decides the instrument and the note numbers
            if e.kind == 0xC0 || (e.kind == 0xB0 && [0, 32, 6, 38, 98, 99, 100, 101].contains(e.d1)) {
                message(e.kind, e.channel, Int(e.d1), Int(e.d2))
            }
            let c = channels[e.channel]
            guard e.kind == 0x90, e.d2 > 0, let p = c.preset, (0...127).contains(Int(e.d1) + c.shift) else { continue }
            let note = Int(e.d1) + c.shift
            if seen.insert(p.index << 14 | note << 7 | Int(e.d2)).inserted {
                SoundFont.pageIn(bank.layers(p, note: note, velocity: Int(e.d2)))
            }
        }
        reset(.gs)
    }
}
