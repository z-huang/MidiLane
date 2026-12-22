import AppKit

/// VoiceOver's view of one control that a view draws and hit-tests by hand. Everything is read when asked for, so it is
/// always current; views keep one per control (`AccessibleControls`), so VoiceOver's cursor stays put.
final class AccessibleControl: NSAccessibilityElement {
    struct Spec {
        var role: NSAccessibility.Role
        var label: String
        var help: String?
        /// Bounds in the view.
        var rect: CGRect
        /// On / off, a number or a text.
        var value: Any?
        /// The number of a slider in words.
        var valueText: String?
        var range: ClosedRange<Double>?
        var press: (() -> Void)?
        /// Move a slider by one step: 1 or -1.
        var step: ((Double) -> Void)?

        static func button(_ label: String, _ rect: CGRect, help: String? = nil, _ press: @escaping () -> Void) -> Spec {
            Spec(role: .button, label: label, help: help, rect: rect, press: press)
        }

        static func toggle(_ label: String, _ rect: CGRect, on: Bool, help: String? = nil, role: NSAccessibility.Role = .checkBox, _ press: @escaping () -> Void) -> Spec {
            Spec(role: role, label: label, help: help, rect: rect, value: on ? 1 : 0, press: press)
        }

        static func text(_ label: String, _ value: String, _ rect: CGRect) -> Spec {
            Spec(role: .staticText, label: label, rect: rect, value: value)
        }
    }

    fileprivate(set) var spec: Spec
    private weak var view: NSView?

    fileprivate init(_ spec: Spec, in view: NSView) {
        self.spec = spec
        self.view = view
        super.init()
    }

    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityParent() -> Any? { view }
    override func accessibilityWindow() -> Any? { view?.window }
    override func accessibilityTopLevelUIElement() -> Any? { view?.window }
    override func isAccessibilityEnabled() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { spec.role }
    override func accessibilityRoleDescription() -> String? { spec.role.description(with: nil) }
    override func accessibilityLabel() -> String? { spec.label }
    override func accessibilityHelp() -> String? { spec.help }
    override func accessibilityValue() -> Any? { spec.value }
    override func accessibilityValueDescription() -> String? { spec.valueText }
    override func accessibilityMinValue() -> Any? { spec.range?.lowerBound }
    override func accessibilityMaxValue() -> Any? { spec.range?.upperBound }

    override func accessibilityFrame() -> NSRect {
        guard let view, let window = view.window else { return .zero }
        return window.convertToScreen(view.convert(spec.rect, to: nil))
    }

    override func accessibilityPerformPress() -> Bool {
        guard let press = spec.press else { return false }
        press()
        changed()
        return true
    }

    override func accessibilityPerformIncrement() -> Bool { step(1) }
    override func accessibilityPerformDecrement() -> Bool { step(-1) }

    private func step(_ d: Double) -> Bool {
        guard let step = spec.step else { return false }
        step(d)
        changed()
        return true
    }

    private func changed() {
        _ = view?.accessibilityChildren() // read the new values
        NSAccessibility.post(element: self, notification: .valueChanged)
    }

    /// Offer only the actions this control has.
    override func isAccessibilitySelectorAllowed(_ selector: Selector) -> Bool {
        switch selector {
        case #selector(accessibilityPerformPress): return spec.press != nil
        case #selector(accessibilityPerformIncrement), #selector(accessibilityPerformDecrement): return spec.step != nil
        case #selector(accessibilityValue): return spec.value != nil
        case #selector(accessibilityValueDescription): return spec.valueText != nil
        case #selector(accessibilityMinValue), #selector(accessibilityMaxValue): return spec.range != nil
        default: return super.isAccessibilitySelectorAllowed(selector)
        }
    }
}

/// The controls of a view, kept by name from one query to the next.
struct AccessibleControls {
    private var known: [String: AccessibleControl] = [:]

    mutating func update(_ specs: [(String, AccessibleControl.Spec)], in view: NSView) -> [AccessibleControl] {
        var next: [String: AccessibleControl] = [:]
        let all = specs.map { key, spec -> AccessibleControl in
            let c = known[key] ?? AccessibleControl(spec, in: view)
            c.spec = spec
            next[key] = c
            return c
        }
        known = next
        return all
    }
}
