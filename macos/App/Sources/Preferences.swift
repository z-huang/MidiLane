import AppKit
import MidiLaneCore
import MidiLaneUI

/// User settings (UserDefaults). Changes are broadcast with `Preferences.didChange`.
final class Preferences {
    static let shared = Preferences()
    static let didChange = Notification.Name("MidiLanePreferencesDidChange")

    enum Bank: String, CaseIterable {
        /// GeneralUser GS, the web player's sounds (bundled with the app).
        case bundled
        /// An SF2 file the user picked.
        case custom
    }

    private let d: UserDefaults

    init(defaults: UserDefaults = .standard) { d = defaults }

    private func set(_ value: Any?, _ key: String) {
        d.set(value, forKey: key)
        NotificationCenter.default.post(name: Self.didChange, object: self, userInfo: ["key": key])
    }

    var themeMode: ThemeMode {
        get { ThemeMode(rawValue: d.string(forKey: "theme") ?? "") ?? .auto }
        set { set(newValue.rawValue, "theme") }
    }

    var layout: CanvasLayout {
        get { CanvasLayout(rawValue: d.string(forKey: "layout") ?? "") ?? .tracks }
        set { set(newValue.rawValue, "layout") }
    }

    var clipMode: ClipMode {
        get { ClipMode(rawValue: d.string(forKey: "clipMode") ?? "") ?? .none }
        set { set(newValue.rawValue, "clipMode") }
    }

    var showPedals: Bool {
        get { d.object(forKey: "showPedals") as? Bool ?? false }
        set { set(newValue, "showPedals") }
    }

    var velocityOpacity: Bool {
        get { d.object(forKey: "velocityOpacity") as? Bool ?? true }
        set { set(newValue, "velocityOpacity") }
    }

    /// Height of the piano roll below the tracks. Read when a window opens; not broadcast (each window keeps its own).
    var rollHeight: Double {
        get { d.object(forKey: "rollHeight") as? Double ?? Double(MidiLaneView.defaultDetailHeight) }
        set { d.set(newValue, forKey: "rollHeight") }
    }

    var splitMode: SplitMode {
        get { SplitMode(rawValue: d.string(forKey: "splitBy") ?? "") ?? .auto }
        set { set(newValue.rawValue, "splitBy") }
    }

    var bank: Bank {
        get { Bank(rawValue: d.string(forKey: "soundBank") ?? "") ?? .bundled }
        set { set(newValue.rawValue, "soundBank") }
    }

    var customBankURL: URL? {
        get { d.url(forKey: "customBank") }
        set { set(newValue, "customBank") }
    }

    /// In the Quick Look extension, which plays with it too: its sandbox can't read the app's own resources.
    static var bundledBankURL: URL? {
        Bundle.main.builtInPlugInsURL.map { $0.appendingPathComponent("MidiLaneQuickLook.appex") }
            .flatMap(Bundle.init(url:))?.url(forResource: "GeneralUserGS", withExtension: "sf2")
    }

    /// The sound bank to use, falling back to the bundled one when the chosen file is missing.
    var soundBank: URL? {
        if bank == .custom, let u = customBankURL, FileManager.default.isReadableFile(atPath: u.path) { return u }
        return Self.bundledBankURL
    }
}
