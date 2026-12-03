import Foundation

/// Cancels a `Signal` subscription when released (or on `cancel()`).
public final class Subscription {
    private var onCancel: (() -> Void)?

    public init(_ onCancel: @escaping () -> Void) { self.onCancel = onCancel }

    public func cancel() {
        onCancel?()
        onCancel = nil
    }

    deinit { cancel() }
}

/// A minimal event channel (main thread). Subscribers keep the returned `Subscription` alive.
public final class Signal<T> {
    private var handlers: [(id: Int, fn: (T) -> Void)] = []
    private var nextId = 0

    public init() {}

    public func on(_ fn: @escaping (T) -> Void) -> Subscription {
        let id = nextId
        nextId += 1
        handlers.append((id, fn))
        return Subscription { [weak self] in self?.handlers.removeAll { $0.id == id } }
    }

    public func emit(_ value: T) {
        for h in handlers { h.fn(value) }
    }
}

public extension Signal where T == Void {
    func emit() { emit(()) }
}
