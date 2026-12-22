import Foundation

/// SoundFont generator numbers used by the synthesizer.
enum Gen {
    static let startOffset = 0, endOffset = 1, loopStartOffset = 2, loopEndOffset = 3, startCoarse = 4
    static let modLfoToPitch = 5, vibLfoToPitch = 6, modEnvToPitch = 7
    static let filterFc = 8, filterQ = 9, modLfoToFilter = 10, modEnvToFilter = 11, endCoarse = 12, modLfoToVolume = 13
    static let chorusSend = 15, reverbSend = 16, pan = 17
    static let delayModLfo = 21, freqModLfo = 22, delayVibLfo = 23, freqVibLfo = 24
    static let delayModEnv = 25, attackModEnv = 26, holdModEnv = 27, decayModEnv = 28, sustainModEnv = 29, releaseModEnv = 30
    static let keyToModEnvHold = 31, keyToModEnvDecay = 32
    static let delayVolEnv = 33, attackVolEnv = 34, holdVolEnv = 35, decayVolEnv = 36, sustainVolEnv = 37, releaseVolEnv = 38
    static let keyToVolEnvHold = 39, keyToVolEnvDecay = 40
    static let instrument = 41, keyRange = 43, velRange = 44, loopStartCoarse = 45, keyNum = 46, velocity = 47
    static let attenuation = 48, loopEndCoarse = 50, coarseTune = 51, fineTune = 52, sampleID = 53, sampleModes = 54
    static let scaleTuning = 56, exclusiveClass = 57, rootKey = 58, end = 60
    /// Not in SF2 files: resonance from CC 71 that doesn't lower the level, and the send to the GS delay.
    static let filterQOffset = 61, delaySend = 62
    static let count = 63

    struct Limit { var min: Int32, max: Int32, def: Int32 }

    /// Range and default by generator (nil: unused by the synthesizer).
    static let limits: [Limit?] = {
        var l = [Limit?](repeating: nil, count: count)
        func set(_ gens: [Int], _ min: Int32, _ max: Int32, _ def: Int32 = 0) { for g in gens { l[g] = Limit(min: min, max: max, def: def) } }
        set([startOffset, endOffset, loopStartOffset, loopEndOffset, startCoarse, endCoarse, loopStartCoarse, loopEndCoarse], -32_768, 32_767)
        set([modLfoToPitch, vibLfoToPitch, modEnvToPitch, modLfoToFilter, modEnvToFilter], -12_000, 12_000)
        set([filterFc], 1500, 13_500, 13_500)
        set([filterQ], 0, 960)
        set([modLfoToVolume, filterQOffset], -960, 960)
        set([chorusSend, reverbSend, delaySend, sustainModEnv], 0, 1000)
        set([pan], -500, 500)
        set([freqModLfo, freqVibLfo], -16_000, 4500)
        set([delayModLfo, delayVibLfo, delayModEnv, holdModEnv, delayVolEnv, holdVolEnv], -32_768, 5000, -12_000)
        set([attackModEnv, attackVolEnv], -32_768, 8000, -12_000)
        set([decayModEnv, releaseModEnv, decayVolEnv, releaseVolEnv], -12_000, 8000, -12_000)
        set([keyToModEnvHold, keyToModEnvDecay, keyToVolEnvHold, keyToVolEnvDecay], -1200, 1200)
        set([sustainVolEnv, attenuation], 0, 1440)
        set([keyNum, velocity, rootKey], -1, 127, -1)
        set([coarseTune], -120, 120)
        set([fineTune], -12_700, 12_700)
        set([scaleTuning], 0, 1200, 100)
        set([exclusiveClass], 0, 32_767)
        set([sampleModes], 0, 3)
        return l
    }()

    /// Factor of an NRPN generator offset (SoundFont 2.04 § 9.6.3).
    static func nrpnScale(_ g: Int) -> Int {
        switch g {
        case freqModLfo, freqVibLfo: return 4
        case modLfoToPitch, vibLfoToPitch, modEnvToPitch, modLfoToFilter, modEnvToFilter, filterFc: return 2
        case delayModLfo, delayVibLfo, delayModEnv...decayModEnv, releaseModEnv, delayVolEnv...decayVolEnv, releaseVolEnv: return 2
        default: return 1
        }
    }

    /// Valid only in instruments, ignored in presets.
    static let instrumentOnly: Set<Int> = [startOffset, endOffset, loopStartOffset, loopEndOffset, startCoarse, endCoarse, loopStartCoarse,
                                           loopEndCoarse, keyNum, velocity, sampleModes, exclusiveClass, rootKey]
    /// Can't be the destination of a modulator.
    static let notModulated: Set<Int> = [keyRange, velRange, keyNum, velocity, instrument, sampleID, rootKey, exclusiveClass, sampleModes]
}

/// What drives a modulator.
struct ModSource: Equatable {
    /// General controllers (`isCC` false).
    static let none = 0, velocity = 2, key = 3, polyPressure = 10, channelPressure = 13, pitchWheel = 14, pitchWheelRange = 16
    /// Modulation depth (RPN 5). Not an SF2 source: replaces "none" on mod wheel → vibrato modulators, so the RPN works.
    static let modulationDepth = 17

    var index: Int
    var isCC: Bool
    var bipolar: Bool
    var negative: Bool
    var curve: Curve

    init(_ index: Int, cc: Bool = false, _ curve: Curve = .linear, bipolar: Bool = false, negative: Bool = false) {
        self.index = index
        self.isCC = cc
        self.curve = curve
        self.bipolar = bipolar
        self.negative = negative
    }

    /// Decode an SF2 source; nil if the synthesizer must ignore the modulator.
    init?(sf2 raw: Int) {
        guard raw >> 10 <= 3 else { return nil }
        self.init(raw & 127, cc: raw & 0x80 != 0, Curve(rawValue: UInt8(raw >> 10))!, bipolar: raw & 0x200 != 0, negative: raw & 0x100 != 0)
        if isCC {
            if [0, 6, 32, 38].contains(index) || (98...101).contains(index) || index >= 120 { return nil }
        } else if ![Self.none, Self.velocity, Self.key, Self.polyPressure, Self.channelPressure, Self.pitchWheel, Self.pitchWheelRange].contains(index) {
            return nil
        }
    }

    var isNone: Bool { self == ModSource(Self.none) }
}

struct Modulator {
    var source: ModSource
    var amountSource = ModSource(ModSource.none)
    var destination: Int
    var amount: Double
    var absolute = false
    private(set) var table: Table
    private(set) var amountTable: Table

    init(_ source: ModSource, _ amountSource: ModSource = ModSource(ModSource.none), to destination: Int, _ amount: Double, absolute: Bool = false) {
        self.source = source
        self.amountSource = amountSource
        self.destination = destination
        self.amount = amount
        self.absolute = absolute
        table = curveTable(source.curve, bipolar: source.bipolar, negative: source.negative)
        amountTable = curveTable(amountSource.curve, bipolar: amountSource.bipolar, negative: amountSource.negative)
    }

    func isSameKind(_ o: Modulator) -> Bool {
        source == o.source && amountSource == o.amountSource && destination == o.destination && absolute == o.absolute
    }

    /// SoundFont 2.04 defaults, plus what SpessaSynth adds: envelope times, brightness, resonance and soft pedal.
    static let defaults: [Modulator] = [
        Modulator(ModSource(ModSource.velocity, .concave, negative: true), to: Gen.attenuation, 960),
        Modulator(ModSource(1, cc: true), ModSource(ModSource.modulationDepth), to: Gen.vibLfoToPitch, 1600),
        Modulator(ModSource(7, cc: true, .concave, negative: true), to: Gen.attenuation, 960),
        Modulator(ModSource(ModSource.pitchWheel, bipolar: true), ModSource(ModSource.pitchWheelRange), to: Gen.fineTune, 12_700),
        Modulator(ModSource(10, cc: true, bipolar: true), to: Gen.pan, 500),
        Modulator(ModSource(11, cc: true, .concave, negative: true), to: Gen.attenuation, 960),
        Modulator(ModSource(91, cc: true), to: Gen.reverbSend, 1000),
        Modulator(ModSource(93, cc: true), to: Gen.chorusSend, 1000),
        Modulator(ModSource(73, cc: true, .attackTime, bipolar: true), to: Gen.attackVolEnv, 9600),
        Modulator(ModSource(75, cc: true, .decayTime, bipolar: true), to: Gen.decayVolEnv, 9600),
        Modulator(ModSource(72, cc: true, .decayTime, bipolar: true), to: Gen.releaseVolEnv, 9600),
        Modulator(ModSource(74, cc: true, bipolar: true), to: Gen.filterFc, 4800),
        Modulator(resonance, resonanceAmount, to: Gen.filterQOffset, 250),
        Modulator(ModSource(67, cc: true, .toggle), to: Gen.filterFc, -1200),
        Modulator(ModSource(94, cc: true), to: Gen.delaySend, 1000),
    ]
    fileprivate static let resonance = ModSource(71, cc: true, bipolar: true)
    fileprivate static let resonanceAmount = ModSource(71, cc: true, .toggle)

    /// Later duplicates win.
    static func latestOnly(_ list: [Modulator]) -> [Modulator] {
        list.enumerated().filter { i, m in !list[(i + 1)...].contains { $0.isSameKind(m) } }.map(\.element)
    }

    static func addMissing(_ list: inout [Modulator], _ more: [Modulator]) {
        for m in more where !list.contains(where: { $0.isSameKind(m) }) { list.append(m) }
    }
}

/// One sample to play for a note: a preset zone × instrument zone, with its generators summed.
final class NoteLayer {
    /// 16-bit samples inside the mapped file.
    let samples: UnsafePointer<Int16>
    let sampleCount: Int
    let loopStart: Int
    let loopEnd: Int
    /// Sample frames per output frame at the root key.
    let step: Double
    let rootKey: Int
    /// Key and velocity the zone may force.
    let key: Int
    let velocity: Int
    let exclusiveClass: Int
    let generators: [Int32]
    let modulators: [Modulator]

    fileprivate init(_ s: SoundFont.Sample, _ base: UnsafePointer<Int16>, generators g: [Int32], modulators: [Modulator], note: Int, velocity: Int, sampleRate: Double) {
        samples = base + s.start
        sampleCount = s.count
        loopStart = s.loopStart
        loopEnd = s.loopEnd
        step = s.rate / sampleRate * pow(2, Double(s.correction) / 1200)
        rootKey = g[Gen.rootKey] > -1 ? Int(g[Gen.rootKey]) : s.pitch
        key = g[Gen.keyNum] > -1 ? Int(g[Gen.keyNum]) : note
        self.velocity = g[Gen.velocity] > -1 ? Int(g[Gen.velocity]) : velocity
        exclusiveClass = Int(g[Gen.exclusiveClass])
        generators = g
        self.modulators = modulators.filter { !Gen.notModulated.contains($0.destination) }
    }
}

/// How a channel selects its instrument.
struct Patch: Equatable {
    var program = 0
    var bankMSB = 0
    var bankLSB = 0
    /// A GM / GS drum kit (SF2 bank 128).
    var isDrumKit = false
}

public enum SoundFontError: LocalizedError {
    case notSF2
    case compressed

    public var errorDescription: String? {
        switch self {
        case .notSF2: return "Not an SF2 sound bank"
        case .compressed: return "SF3 (compressed) sound banks are not supported"
        }
    }
}

/// An SF2 sound bank. The file stays memory-mapped: samples are read from it while playing, so a large bank costs
/// little memory. Its layers are immutable once built; `layers(…)` may be called from any thread.
public final class SoundFont: @unchecked Sendable {
    struct Sample { var start, count, loopStart, loopEnd: Int; var rate: Double; var pitch, correction: Int }
    struct Zone {
        var keys: ClosedRange<Int>?
        var velocities: ClosedRange<Int>?
        var generators: [(type: Int, value: Int32)] = []
        var modulators: [Modulator] = []
        /// Sample (instrument zones) or instrument (preset zones) number.
        var target = -1
    }
    struct ZoneList { var global = Zone(); var zones: [Zone] = [] }
    final class Preset {
        let name: String
        let patch: Patch
        /// Index in `presets` (cache key).
        fileprivate(set) var index = 0
        fileprivate(set) var isDrum = false
        fileprivate let zones: ZoneList

        fileprivate init(name: String, patch: Patch, zones: ZoneList) {
            self.name = name
            self.patch = patch
            self.zones = zones
        }

        /// Selected by bank select on XG files rather than by the drum flag.
        fileprivate var isXGDrum: Bool { isDrum && !patch.isDrumKit }
    }

    public let url: URL
    public let sampleRate: Double
    private let data: NSData
    private let base: UnsafePointer<Int16>
    private var samples: [Sample] = []
    private var instruments: [ZoneList] = []
    private(set) var presets: [Preset] = []
    private var defaultModulators = Modulator.defaults
    private var cache: [Int: [NoteLayer]] = [:]
    private let lock = NSLock()

    public init(url: URL, sampleRate: Double) throws {
        self.url = url
        self.sampleRate = sampleRate
        data = try NSData(contentsOf: url, options: .alwaysMapped)
        let r = Reader(data)
        guard r.count >= 12, r.tag(0) == "RIFF", r.tag(8) == "sfbk" else { throw SoundFontError.notSF2 }
        var chunks: [String: Range<Int>] = [:]
        for list in r.chunks(12..<r.count) where list.id == "LIST" && list.body.count >= 4 {
            for c in r.chunks(list.body.lowerBound + 4..<list.body.upperBound) where chunks[c.id] == nil { chunks[c.id] = c.body }
        }
        guard let smpl = chunks["smpl"], let shdr = chunks["shdr"], let phdr = chunks["phdr"], let pbag = chunks["pbag"], let pmod = chunks["pmod"],
              let pgen = chunks["pgen"], let inst = chunks["inst"], let ibag = chunks["ibag"], let imod = chunks["imod"], let igen = chunks["igen"],
              smpl.lowerBound % 2 == 0 // RIFF pads chunks to 2 bytes
        else { throw SoundFontError.notSF2 }
        base = (data.bytes + smpl.lowerBound).assumingMemoryBound(to: Int16.self)

        let total = smpl.count / 2
        for at in stride(from: shdr.lowerBound, to: shdr.upperBound - 46 - 45, by: 46) {
            if r.u16(at + 44) & 0x10 != 0 { throw SoundFontError.compressed }
            let start = min(total, r.u32(at + 20)), end = max(start, min(total, r.u32(at + 24)))
            let count = end - start
            let pitch = Int(r.u8(at + 40))
            samples.append(Sample(start: start, count: count, loopStart: min(count, max(0, r.u32(at + 28) - start)), loopEnd: min(count, max(0, r.u32(at + 32) - start)),
                                  rate: Double(r.u32(at + 36)), pitch: pitch > 127 ? 60 : pitch, correction: Int(Int8(bitPattern: r.u8(at + 41)))))
        }

        // a bank may bring its own default modulators
        let ownDefaults = chunks["DMOD"].flatMap { $0.count % 10 == 0 ? Self.modulators(r, $0, 0..<max(0, $0.count / 10 - 1)) : nil }
        if let own = ownDefaults, !own.isEmpty {
            let envelope = [72, 73, 75]
            let hasEnvelope = own.contains { ($0.source.isCC && envelope.contains($0.source.index)) || ($0.amountSource.isCC && envelope.contains($0.amountSource.index)) }
            let hasDelay = own.contains { ($0.source.isCC && $0.source.index == 94) || ($0.amountSource.isCC && $0.amountSource.index == 94) }
            defaultModulators = own + Modulator.defaults.filter {
                $0.destination == Gen.delaySend ? !hasDelay : !hasEnvelope && $0.source.isCC && envelope.contains($0.source.index)
            }
        }

        func zones(_ bags: Range<Int>, _ gens: Range<Int>, _ mods: Range<Int>, _ range: Range<Int>, target: Int) -> ZoneList {
            var out = ZoneList()
            for (i, bag) in range.enumerated() where bags.lowerBound + bag * 4 + 8 <= bags.upperBound {
                let at = bags.lowerBound + bag * 4
                let g0 = r.u16(at), m0 = r.u16(at + 2), g1 = r.u16(at + 4), m1 = r.u16(at + 6)
                var z = Zone()
                for g in g0..<max(g0, min(g1, gens.count / 4)) {
                    let type = r.u16(gens.lowerBound + g * 4), value = r.u16(gens.lowerBound + g * 4 + 2)
                    let signed = Int32(Int16(truncatingIfNeeded: value))
                    switch type {
                    case target: z.target = value
                    case Gen.keyRange: z.keys = (value & 127)...max(value & 127, value >> 8 & 127)
                    case Gen.velRange: z.velocities = (value & 127)...max(value & 127, value >> 8 & 127)
                    // files store 0.4 of the attenuation the hardware the format comes from applied
                    case Gen.attenuation: z.generators.append((type, Int32(jsRound(Double(signed) * 0.4))))
                    case 0..<Gen.end where type != Gen.instrument && type != Gen.sampleID: z.generators.append((type, signed))
                    default: break
                    }
                    if z.target >= 0 { break } // the target ends a zone
                }
                z.modulators = Self.modulators(r, mods, m0..<max(m0, min(m1, mods.count / 10)))
                if z.target >= 0 { out.zones.append(z) } else if i == 0 { out.global = z }
            }
            return out
        }

        for at in stride(from: inst.lowerBound, to: inst.upperBound - 22 - 21, by: 22) {
            var list = zones(ibag, igen, imod, r.u16(at + 20)..<max(r.u16(at + 20), r.u16(at + 42)), target: Gen.sampleID)
            list.zones.removeAll { $0.target >= samples.count }
            if ownDefaults == nil {
                list.global = Self.ownResonance(list.global)
                list.zones = list.zones.map(Self.ownResonance)
            }
            instruments.append(list)
        }
        for at in stride(from: phdr.lowerBound, to: phdr.upperBound - 38 - 37, by: 38) {
            var list = zones(pbag, pgen, pmod, r.u16(at + 24)..<max(r.u16(at + 24), r.u16(at + 62)), target: Gen.instrument)
            list.zones.removeAll { $0.target >= instruments.count }
            let bank = r.u16(at + 22)
            presets.append(Preset(name: r.string(at, 20), patch: Patch(program: r.u16(at + 20), bankMSB: bank & 127, bankLSB: bank >> 8 & 127, isDrumKit: bank & 128 != 0), zones: list))
        }

        // banks 120 / 127 are XG drum kits only if all of them hold programs XG defines
        let xgPrograms: Set<Int> = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 16, 17, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 40, 41, 48, 56, 57, 58, 64, 65, 66, 126, 127]
        let xgKits = presets.filter { Self.isXGDrumBank($0.patch.bankMSB) }
        let isXG = !xgKits.isEmpty && xgKits.allSatisfy { xgPrograms.contains($0.patch.program) }
        var order: [(Preset, Int)] = presets.enumerated().map { ($1, $0) }
        order.sort { a, b in
            let p = a.0.patch, q = b.0.patch
            if p.isDrumKit != q.isDrumKit { return q.isDrumKit }
            return (p.program, p.bankMSB, p.bankLSB, a.1) < (q.program, q.bankMSB, q.bankLSB, b.1)
        }
        presets = order.map(\.0)
        for (i, p) in presets.enumerated() {
            p.index = i
            p.isDrum = p.patch.isDrumKit || (isXG && Self.isXGDrumBank(p.patch.bankMSB))
        }
        guard !presets.isEmpty else { throw SoundFontError.notSF2 }
    }

    static func isXGDrumBank(_ msb: Int) -> Bool { msb == 120 || msb == 127 }

    /// Decode modulators, applying what SpessaSynth changes for SF2 files: a stronger scale for effect sends (their
    /// amounts were written for hardware with 1/5 of the depth) and the modulation depth RPN on mod wheel vibrato.
    private static func modulators(_ r: Reader, _ chunk: Range<Int>, _ range: Range<Int>) -> [Modulator] {
        range.compactMap { i in
            let at = chunk.lowerBound + i * 10
            let dest = r.u16(at + 2), transform = r.u16(at + 8)
            guard let source = ModSource(sf2: r.u16(at)), var by = ModSource(sf2: r.u16(at + 6)), transform == 0 || transform == 2,
                  dest < Gen.end, Gen.limits[dest] != nil else { return nil }
            var amount = Double(Int16(truncatingIfNeeded: r.u16(at + 4)))
            if source.isCC, source.index == 1, by.isNone, dest == Gen.modLfoToPitch || dest == Gen.vibLfoToPitch, abs(amount) <= 1023 {
                by.index = ModSource.modulationDepth
                amount *= 32
            }
            if transform == 0, by.isNone, (source == ModSource(91, cc: true) && dest == Gen.reverbSend) || (source == ModSource(93, cc: true) && dest == Gen.chorusSend) {
                amount = max(-32_768, min(1000, amount * 5))
            }
            return Modulator(source, by, to: dest, amount, absolute: transform == 2)
        }
    }

    /// An instrument that handles CC 71 itself doesn't get the default resonance modulator on top.
    private static func ownResonance(_ zone: Zone) -> Zone {
        guard zone.modulators.contains(where: { $0.destination == Gen.filterQ && $0.source.isCC && $0.source.index == 71 }) else { return zone }
        var z = zone
        z.modulators.append(Modulator(Modulator.resonance, Modulator.resonanceAmount, to: Gen.filterQOffset, 0))
        return z
    }

    // MARK: notes

    /// The layers a note plays (built on first use, then cached).
    func layers(_ preset: Preset, note: Int, velocity: Int) -> [NoteLayer] {
        let key = preset.index << 14 | note << 7 | velocity
        lock.lock()
        if let hit = cache[key] { lock.unlock(); return hit }
        lock.unlock()
        let made = makeLayers(preset, note: note, velocity: velocity)
        lock.lock()
        cache[key] = made
        lock.unlock()
        return made
    }

    /// Read the samples of `layers` once, so playing them doesn't wait for the disk.
    static func pageIn(_ layers: [NoteLayer]) {
        var sum: Int16 = 0
        for l in layers { for i in stride(from: 0, to: l.sampleCount, by: 2048) { sum &+= l.samples[i] } }
        withExtendedLifetime(sum) {}
    }

    private func makeLayers(_ preset: Preset, note: Int, velocity: Int) -> [NoteLayer] {
        func hit(_ z: Zone, _ global: Zone) -> Bool {
            (z.keys ?? global.keys)?.contains(note) ?? true && (z.velocities ?? global.velocities)?.contains(velocity) ?? true
        }
        let defaults = Gen.limits.map { $0?.def ?? 0 }
        var out: [NoteLayer] = []
        let presetGlobal = preset.zones.global
        for pz in preset.zones.zones where hit(pz, presetGlobal) {
            var add = [Int32](repeating: 0, count: Gen.count)
            for g in presetGlobal.generators + pz.generators where !Gen.instrumentOnly.contains(g.type) { add[g.type] = g.value }
            func usable(_ z: Zone) -> [Modulator] { Modulator.latestOnly(z.modulators.filter { !Gen.instrumentOnly.contains($0.destination) }) }
            var presetMods = usable(pz)
            Modulator.addMissing(&presetMods, usable(presetGlobal))
            let inst = instruments[pz.target]
            let globalMods = Modulator.latestOnly(inst.global.modulators)
            for iz in inst.zones where hit(iz, inst.global) {
                let sample = samples[iz.target]
                guard sample.rate > 0, sample.count >= 2 else { continue }
                var mods = Modulator.latestOnly(iz.modulators)
                Modulator.addMissing(&mods, globalMods)
                Modulator.addMissing(&mods, defaultModulators)
                for m in presetMods {
                    if let i = mods.firstIndex(where: { $0.isSameKind(m) }) { mods[i].amount += m.amount } else { mods.append(m) }
                }
                var gens = defaults
                for g in inst.global.generators + iz.generators { gens[g.type] = g.value }
                for i in 0..<Gen.count { gens[i] = max(-32_768, min(32_767, gens[i] + add[i])) }
                out.append(NoteLayer(sample, base, generators: gens, modulators: mods, note: note, velocity: velocity, sampleRate: sampleRate))
            }
        }
        return out
    }

    // MARK: instrument selection

    /// The preset for a patch, or the closest one the bank has (SpessaSynth's rules). `xg`: XG / GM2 bank numbering.
    func preset(for wanted: Patch, system: MidiSystem, channel10: Bool) -> Preset {
        let xg = system.usesXGBanks
        var w = wanted
        if w.isDrumKit, xg { w = Patch(program: w.program, bankMSB: system.drumBank, bankLSB: 0, isDrumKit: false) }
        let xgDrums = xg && Self.isXGDrumBank(w.bankMSB)
        if let p = presets.first(where: { $0.patch == w }), !xgDrums || p.isXGDrum { return p }
        func anyDrums(preferXG: Bool) -> Preset {
            presets.first { preferXG ? $0.isXGDrum : $0.patch.isDrumKit } ?? presets.first(where: \.isDrum) ?? presets[0]
        }
        if w.isDrumKit {
            return presets.first { $0.patch.isDrumKit && $0.patch.program == w.program && $0.patch.bankLSB == w.bankLSB }
                ?? presets.first { $0.patch.isDrumKit && $0.patch.program == w.program }
                ?? presets.first { $0.isDrum && $0.patch.program == w.program && (w.program < 49 || $0.patch.bankMSB == 120) }
                ?? anyDrums(preferXG: false)
        }
        if xgDrums || (channel10 && system == .xg && w.bankMSB == 126) {
            if let p = presets.first(where: { $0.isXGDrum && $0.patch.program == w.program }) { return p }
            if let p = presets.first(where: { $0.isDrum && $0.patch.program == w.program }), p.patch.program < 49 || system == .gm2 { return p }
            return anyDrums(preferXG: true)
        }
        let same = presets.filter { $0.patch.program == w.program && !$0.isDrum }
        guard let first = same.first else { return presets[0] }
        func find(_ msb: Int?, _ lsb: Int?) -> Preset? { same.first { (msb == nil || $0.patch.bankMSB == msb) && (lsb == nil || $0.patch.bankLSB == lsb) } }
        if xg {
            // XG variations are bank LSBs; SF2 banks usually hold them as plain bank numbers
            let variation = w.bankMSB == 0 && ![48, 64, 126].contains(w.bankLSB) && !same.contains { $0.patch.bankMSB == 0 && $0.patch.bankLSB != 0 }
            if variation, let p = find(w.bankLSB, 0) { return p }
            if w.bankMSB == 64 || w.bankMSB == 126, let p = find(w.bankMSB, 0) { return p }
            if let p = find(system.defaultBank, 0) ?? find(0, 0) ?? find(nil, w.bankLSB) { return p }
        } else if let p = find(0, w.bankLSB) ?? find(w.bankMSB, nil) {
            return p
        }
        let bank = max(w.bankMSB, w.bankLSB)
        if w.bankLSB != 64 || !xg, let p = same.first(where: { $0.patch.bankLSB == bank || $0.patch.bankMSB == bank }) { return p }
        return first
    }
}

/// Which MIDI standard the file asked for with a reset message (GS until told otherwise, like the web player).
enum MidiSystem {
    case gm, gs, gm2, xg

    var usesXGBanks: Bool { self == .gm2 || self == .xg }
    var defaultBank: Int { self == .gm2 ? 121 : 0 }
    var drumBank: Int { self == .gm2 ? 120 : 127 }
}

/// Little-endian access to a RIFF file.
private struct Reader {
    let p: UnsafeRawPointer
    let count: Int

    init(_ d: NSData) { p = d.bytes; count = d.length }

    func u8(_ i: Int) -> UInt8 { i >= 0 && i < count ? p.load(fromByteOffset: i, as: UInt8.self) : 0 }
    func u16(_ i: Int) -> Int { Int(u8(i)) | Int(u8(i + 1)) << 8 }
    func u32(_ i: Int) -> Int { u16(i) | u16(i + 2) << 16 }
    func tag(_ i: Int) -> String { String(decoding: (0..<4).map { u8(i + $0) }, as: UTF8.self) }
    func string(_ i: Int, _ n: Int) -> String { String(decoding: (0..<n).map { u8(i + $0) }.prefix { $0 != 0 }, as: UTF8.self) }

    func chunks(_ range: Range<Int>) -> [(id: String, body: Range<Int>)] {
        var out: [(String, Range<Int>)] = [], at = range.lowerBound
        while at + 8 <= range.upperBound {
            let size = u32(at + 4), end = min(range.upperBound, at + 8 + size)
            out.append((tag(at), at + 8..<end))
            at += 8 + size + (size & 1)
        }
        return out
    }
}
