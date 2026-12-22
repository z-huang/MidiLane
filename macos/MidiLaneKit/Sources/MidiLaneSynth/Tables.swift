import Foundation

// Unit conversions and lookup tables of the synthesizer. Table values are rounded to Float like SpessaSynth's
// (the web player's synthesizer), so both render the same numbers.

/// A lookup table that lives as long as the process (no bounds checks or reference counting on the render thread).
typealias Table = UnsafePointer<Float>

private func makeTable(_ count: Int, _ value: (Int) -> Double) -> Table {
    let p = UnsafeMutablePointer<Float>.allocate(capacity: count)
    for i in 0..<count { p[i] = Float(value(i)) }
    return UnsafePointer(p)
}

/// JavaScript's Math.round (halves go up).
@inline(__always) func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

// MARK: decibels, time, pitch

private let minCentibels = -16_600
private let maxCentibels = 16_000
private let centibelTable = makeTable(maxCentibels - minCentibels + 1) { pow(10, -Double($0 + minCentibels) / 200) }

/// Attenuation in centibels → linear gain.
@inline(__always) func attenuationToGain(_ cb: Double) -> Double {
    if cb >= Double(minCentibels), cb <= Double(maxCentibels) { return Double(centibelTable[Int(cb - Double(minCentibels))]) }
    return cb < 0 ? Double(centibelTable[0]) : 0
}

/// Timecents → seconds without the SoundFont lower limit; -32768 = 0 s.
func rawTimecentsToSeconds(_ tc: Double) -> Double {
    tc <= -32_768 ? 0 : Double(Float(pow(2, tc / 1200)))
}

func timecentsToSeconds(_ tc: Double) -> Double {
    tc <= -32_768 ? 0 : rawTimecentsToSeconds(max(-12_000, tc))
}

func absoluteCentsToHz(_ cents: Double) -> Double {
    Double(Float(440 * pow(2, (cents - 6900) / 1200)))
}

// MARK: panning

/// Constant-power pan gains for -500…500 (index 0…1000).
let panLeftTable = makeTable(1001) { cos(.pi / 2 * Double($0) / 1000) }
let panRightTable = makeTable(1001) { sin(.pi / 2 * Double($0) / 1000) }

// MARK: modulator sources

/// Controller values (0…127, 0…16383) → curve position 0…16384, with the center exactly at 8192.
@inline(__always) func source7(_ v: Int) -> Int {
    v <= 64 ? v * 128 : Int(jsRound(8192 + 8192 * Double(v - 64) / 63))
}

@inline(__always) func source14(_ v: Int) -> Int {
    v <= 8192 ? v : Int(jsRound(8192 + 8192 * Double(v - 8192) / 8191))
}

/// Shape of a modulator source.
enum Curve: UInt8 {
    case linear, concave, convex, toggle
    /// Envelope times on CC 73 / 72 / 75 (SpessaSynth's additions to the SoundFont default modulators).
    case attackTime, decayTime
}

private let resolution = 16_384

/// Concave / convex unipolar curves (SoundFont 2.04 § 9.5.3).
private let concaveTable = makeTable(resolution + 1) { i in
    if i == resolution { return 1 }
    if i == 0 { return 0 }
    return min(1, -400.0 / 960 * log(Double(resolution - i) / Double(resolution)) / M_LN10)
}
private let convexTable = makeTable(resolution + 1) { i in
    if i == resolution { return 1 }
    if i == 0 { return 0 }
    return 1 - min(1, -400.0 / 960 * log(Double(i) / Double(resolution)) / M_LN10)
}

/// Attack curve of the modulation envelope (1000 steps).
let convexAttack = makeTable(1000) { Double(convexTable[Int(Double($0) / 1000 * Double(resolution))]) }

private let attackTimePoints: [(Int, Double)] = [
    (0, 0), (64, 8192), (69, 8192), (70, 8260), (72, 8453), (74, 8661), (77, 8988), (81, 9444), (87, 10_149), (95, 11_112),
    (105, 12_337), (119, 14_075), (127, 15_074),
]
private let decayTimePoints: [(Int, Double)] = [
    (0, 0), (64, 8192), (65, 8263), (66, 8290), (67, 8297), (110, 8297), (111, 8309), (113, 8387), (114, 8434), (115, 8488),
    (116, 8548), (117, 8618), (118, 8697), (119, 8789), (120, 8896), (121, 9023), (122, 9176), (123, 9363), (124, 9601),
    (125, 9919), (126, 10_384), (127, 11_205),
]

private func interpolate(_ points: [(Int, Double)], _ x: Double) -> Double {
    guard let i = points.lastIndex(where: { Double(source7($0.0)) <= x }) else { return points[0].1 }
    if i == points.count - 1 { return points[i].1 }
    let ax = Double(source7(points[i].0)), bx = Double(source7(points[i + 1].0))
    return points[i].1 + (points[i + 1].1 - points[i].1) * (x - ax) / (bx - ax)
}

/// Curve tables by curve × (bipolar 2 | negative 1).
private let curveTables: [Table] = (0..<6).flatMap { kind -> [Table] in
    (0..<4).map { shape in
        let bipolar = shape & 2 != 0, negative = shape & 1 != 0
        let curve = Curve(rawValue: UInt8(kind))!
        return makeTable(resolution + 1) { v in
            switch curve {
            case .toggle:
                let on = (v >= resolution / 2) != negative
                return on ? 1 : (bipolar ? -1 : 0)
            case .attackTime, .decayTime:
                let y = interpolate(curve == .attackTime ? attackTimePoints : decayTimePoints, Double(negative ? resolution - v : v))
                return bipolar ? (y - 8192) / 8192 : y / 16_384
            case .linear, .concave, .convex:
                var x = Double(v) / Double(resolution)
                if negative { x = 1 - x }
                if curve == .linear { return bipolar ? x * 2 - 1 : x }
                let table = curve == .concave ? concaveTable : convexTable
                if bipolar {
                    x = x * 2 - 1
                    if x < 0 { return -Double(table[Int(-x * Double(resolution))]) }
                }
                return Double(table[Int(x * Double(resolution))])
            }
        }
    }
}

func curveTable(_ curve: Curve, bipolar: Bool, negative: Bool) -> Table {
    curveTables[Int(curve.rawValue) * 4 + (bipolar ? 2 : 0) + (negative ? 1 : 0)]
}

// MARK: portamento

private let portamentoRates: [Double] = [
    0, 44_640, 19_840, 12_753, 9920, 7761, 6376, 5578, 4823, 4250, 3880, 3498, 3187, 2976, 2746, 2548, 2383, 2263, 2127, 2008,
    1922, 1824, 1734, 1670, 1596, 1528, 1476, 1418, 1364, 1323, 1276, 1232, 1191, 1123, 1063, 1003, 955, 911, 867, 831, 793, 763,
    735, 705, 681, 659, 635, 615, 595, 561, 529, 501, 477, 455, 433, 414, 396, 380, 366, 352, 340, 328, 316, 306, 296, 280, 264,
    250, 238, 226, 216, 206, 198, 190, 182, 176, 170, 164, 158, 152, 148, 140, 132, 124, 118, 112, 108, 102, 98, 94, 90, 88, 84,
    82, 78, 76, 74, 70, 66, 62, 58, 56, 54, 50, 48, 46, 44, 42, 40, 38, 36, 34, 32, 30, 28, 26, 24, 22, 20, 18, 16, 14, 12, 10,
    8, 6, 4, 2,
]

/// Glide time in seconds for a portamento time controller value and a distance in keys (SC-55 timing).
func portamentoSeconds(time: Int, distance: Int) -> Double {
    time < 1 ? 0 : Double(distance) * 16 / portamentoRates[min(127, time)]
}

/// Build every table now (called off the render thread, which must not do it on first use).
func warmUpTables() {
    _ = attenuationToGain(0)
    _ = (panLeftTable, panRightTable, convexAttack, curveTables, portamentoRates)
}
