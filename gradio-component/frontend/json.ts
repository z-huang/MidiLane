/**
 * JSON with sorted keys, to compare values. Gradio sends a generator's steps as differences, so equal objects can have
 * their keys in another order.
 */
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? "";
