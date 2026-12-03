import AppKit
import MidiCanvasCore
import MidiCanvasUI

/// User settings (UserDefaults). Changes are broadcast with `Preferences.didChange`.
final class Preferences {
    static let shared = Preferences()
    static let didChange = Notification.Name("MidiCanvasPreferencesDidChange")

    enum Bank: String, CaseIterable {
        /// GeneralUser GS (bundled with the app): richer, ~200 MB of memory.
        case bundled
        /// The macOS GS set: small and quick.
        case system
        /// An SF2 / DLS file the user picked.
        case custom
    }

    private let d = UserDefaults.standard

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
        get { ClipMode(rawValue: d.string(forKey: "clipMode") ?? "") ?? .segments }
        set { set(newValue.rawValue, "clipMode") }
    }

    var showPedals: Bool {
        get { d.object(forKey: "showPedals") as? Bool ?? true }
        set { set(newValue, "showPedals") }
    }

    var velocityOpacity: Bool {
        get { d.bool(forKey: "velocityOpacity") }
        set { set(newValue, "velocityOpacity") }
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

    static var bundledBankURL: URL? { Bundle.main.url(forResource: "GeneralUserGS", withExtension: "sf2") }

    /// The sound bank to use, falling back to the system set when the chosen file is missing.
    var soundBank: SoundBank {
        switch bank {
        case .bundled: return Self.bundledBankURL.map { .file($0) } ?? .system
        case .system: return .system
        case .custom:
            guard let u = customBankURL, FileManager.default.isReadableFile(atPath: u.path) else { return .system }
            return .file(u)
        }
    }
}
