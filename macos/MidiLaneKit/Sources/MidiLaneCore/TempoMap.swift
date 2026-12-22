import Foundation

/// A tempo change. `bpm` is quarter notes per minute; `time` (seconds at `tick`) is computed.
public struct TempoEvent: Sendable, Equatable {
    public var tick: Double
    public var bpm: Double
    public var time: Double
}

/// A time signature change, e.g. 3/4 → numerator 3, denominator 4.
public struct TimeSignatureEvent: Sendable, Equatable {
    public var tick: Double
    public var numerator: Int
    public var denominator: Int

    public init(tick: Double, numerator: Int, denominator: Int) {
        self.tick = tick
        self.numerator = numerator
        self.denominator = denominator
    }
}

/// A grid line from `TempoMap.gridLines`.
public struct GridLine: Sendable {
    public var time: Double
    public var tick: Double
    /// 0 = bar, 1 = beat, 2 = subdivision.
    public var level: Int
    /// 1-based bar number.
    public var bar: Int
    /// 1-based beat within the bar.
    public var beat: Int
}

/// Converts between MIDI ticks, seconds and musical positions (bar / beat). Port of `src/core/tempo.ts`.
public final class TempoMap: @unchecked Sendable {
    public let ppq: Double
    public let tempos: [TempoEvent]
    public let timeSignatures: [TimeSignatureEvent]

    public init(ppq: Int = 480, tempos: [(tick: Double, bpm: Double)] = [], timeSignatures: [TimeSignatureEvent] = []) {
        self.ppq = ppq > 0 ? Double(ppq) : 480
        var sorted = tempos.filter { $0.bpm > 0 }.enumerated().sorted { $0.element.tick == $1.element.tick ? $0.offset < $1.offset : $0.element.tick < $1.element.tick }.map(\.element)
        if sorted.isEmpty || sorted[0].tick > 0 { sorted.insert((tick: 0, bpm: sorted.first?.bpm ?? 120), at: 0) }
        var dedup: [(tick: Double, bpm: Double)] = []
        for t in sorted {
            if let last = dedup.last, last.tick == t.tick { dedup[dedup.count - 1] = t } else { dedup.append(t) }
        }
        var time = 0.0
        var out: [TempoEvent] = []
        for (i, t) in dedup.enumerated() {
            if i > 0 {
                let prev = dedup[i - 1]
                time += ((t.tick - prev.tick) / self.ppq) * (60 / prev.bpm)
            }
            out.append(TempoEvent(tick: t.tick, bpm: t.bpm, time: time))
        }
        self.tempos = out

        var ts = timeSignatures.filter { $0.numerator > 0 && $0.denominator > 0 }.sorted { $0.tick < $1.tick }
        if ts.isEmpty || ts[0].tick > 0 {
            ts.insert(TimeSignatureEvent(tick: 0, numerator: ts.first?.numerator ?? 4, denominator: ts.first?.denominator ?? 4), at: 0)
        }
        // snap signature changes onto bar lines of the previous signature (MIDI files are sometimes sloppy)
        var snapped = [ts[0]]
        for i in 1..<ts.count {
            let prev = snapped[snapped.count - 1]
            let barTicks = Double(prev.numerator) * self.ppq * (4 / Double(prev.denominator))
            let bars = ((ts[i].tick - prev.tick) / barTicks).rounded()
            let tick = prev.tick + bars * barTicks
            var e = ts[i]
            e.tick = tick
            if tick == prev.tick { snapped[snapped.count - 1] = e } else { snapped.append(e) }
        }
        self.timeSignatures = snapped
    }

    private func barTicks(_ ts: TimeSignatureEvent) -> Double {
        Double(ts.numerator) * ppq * (4 / Double(ts.denominator))
    }

    private func tempoAtTick(_ tick: Double) -> TempoEvent {
        var lo = 0, hi = tempos.count - 1
        while lo < hi {
            let mid = (lo + hi + 1) >> 1
            if tempos[mid].tick <= tick { lo = mid } else { hi = mid - 1 }
        }
        return tempos[lo]
    }

    private func tempoAtTime(_ time: Double) -> TempoEvent {
        var lo = 0, hi = tempos.count - 1
        while lo < hi {
            let mid = (lo + hi + 1) >> 1
            if tempos[mid].time <= time { lo = mid } else { hi = mid - 1 }
        }
        return tempos[lo]
    }

    public func tickToTime(_ tick: Double) -> Double {
        let t = tempoAtTick(tick)
        return t.time + ((tick - t.tick) / ppq) * (60 / t.bpm)
    }

    public func timeToTick(_ time: Double) -> Double {
        let t = tempoAtTime(time)
        return t.tick + ((time - t.time) * t.bpm * ppq) / 60
    }

    public func bpmAt(_ time: Double) -> Double { tempoAtTime(time).bpm }

    public func timeSignatureAtTick(_ tick: Double) -> TimeSignatureEvent {
        var cur = timeSignatures[0]
        for ts in timeSignatures {
            if ts.tick <= tick { cur = ts } else { break }
        }
        return cur
    }

    /// Musical position; bars and beats are 1-based.
    public func positionAt(_ time: Double) -> (bar: Int, beat: Int, tickInBeat: Int, beatsPerBar: Int) {
        let tick = timeToTick(max(0, time))
        var bar = 1
        for (i, ts) in timeSignatures.enumerated() {
            let next = i + 1 < timeSignatures.count ? timeSignatures[i + 1] : nil
            let bt = barTicks(ts)
            if let next, tick >= next.tick {
                bar += Int(((next.tick - ts.tick) / bt).rounded())
                continue
            }
            let rel = tick - ts.tick
            let barIdx = floor(rel / bt)
            let beatTicks = ppq * (4 / Double(ts.denominator))
            let inBar = rel - barIdx * bt
            let beatIdx = floor(inBar / beatTicks)
            return (bar + Int(barIdx), Int(beatIdx) + 1, Int(inBar - beatIdx * beatTicks), ts.numerator)
        }
        return (1, 1, 0, 4)
    }

    /// Time (seconds) where a 1-based bar starts.
    public func barToTime(_ bar: Int) -> Double {
        var curBar = 1
        for (i, ts) in timeSignatures.enumerated() {
            let bt = barTicks(ts)
            let next = i + 1 < timeSignatures.count ? timeSignatures[i + 1] : nil
            let barsInSeg = next.map { Int((($0.tick - ts.tick) / bt).rounded()) } ?? Int.max
            if barsInSeg == Int.max || bar < curBar + barsInSeg { return tickToTime(ts.tick + Double(bar - curBar) * bt) }
            curBar += barsInSeg
        }
        return 0
    }

    /// Grid lines (bars, beats, subdivisions) between t0 and t1 seconds.
    public func gridLines(_ t0: Double, _ t1: Double, subdivision: Int = 4, barStep: Int = 1, includeBeats: Bool = true) -> [GridLine] {
        var out: [GridLine] = []
        let tick0 = timeToTick(max(0, t0))
        let tick1 = timeToTick(max(0, t1))
        var barNo = 1
        for (i, ts) in timeSignatures.enumerated() {
            let next = i + 1 < timeSignatures.count ? timeSignatures[i + 1] : nil
            let segEnd = next?.tick ?? .infinity
            let bt = barTicks(ts)
            let beatTicks = ppq * (4 / Double(ts.denominator))
            if segEnd <= tick0 {
                barNo += Int(((segEnd - ts.tick) / bt).rounded())
                continue
            }
            var b = max(0, Int(floor((tick0 - ts.tick) / bt)))
            while true {
                let barTick = ts.tick + Double(b) * bt
                if barTick >= segEnd || barTick > tick1 { break }
                let bar = barNo + b
                if (bar - 1) % barStep == 0 {
                    out.append(GridLine(time: tickToTime(barTick), tick: barTick, level: 0, bar: bar, beat: 1))
                }
                b += 1
                if barStep > 1 || !includeBeats { continue }
                for beat in 0..<ts.numerator {
                    let beatTick = barTick + Double(beat) * beatTicks
                    if beatTick > tick1 { break }
                    if beat > 0 && beatTick >= tick0 - beatTicks {
                        out.append(GridLine(time: tickToTime(beatTick), tick: beatTick, level: 1, bar: bar, beat: beat + 1))
                    }
                    if subdivision > 1 {
                        let subTicks = beatTicks / Double(subdivision)
                        for s in 1..<subdivision {
                            let st = beatTick + Double(s) * subTicks
                            if st < tick0 - beatTicks || st > tick1 { continue }
                            out.append(GridLine(time: tickToTime(st), tick: st, level: 2, bar: bar, beat: beat + 1))
                        }
                    }
                }
            }
            if let next, next.tick > tick1 { break }
            barNo += next.map { _ in Int(((segEnd - ts.tick) / bt).rounded()) } ?? 0
        }
        return out
    }

    /// Average seconds per bar near a time (used to pick grid density).
    public func secondsPerBarAt(_ time: Double) -> Double {
        let ts = timeSignatureAtTick(timeToTick(time))
        return (Double(ts.numerator) * (4 / Double(ts.denominator)) * 60) / bpmAt(time)
    }
}
