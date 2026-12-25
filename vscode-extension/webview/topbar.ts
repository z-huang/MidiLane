/**
 * The top bar's items (setting `midilane.topBar`) and the dialog that puts them together by dragging, like the macOS
 * app's TopBarEditor. The library is only imported for types: main.ts passes in what an item looks like.
 */
import type { TransportItem } from "../../src/index";

/** The items to choose from. "status" isn't one: it only shows while loading or on an error. */
const NAMES = {
  sidebar: "Track Sidebar",
  rewind: "Back to Start",
  play: "Play",
  stop: "Stop",
  time: "Time",
  position: "Bar and Beat",
  tempo: "Tempo",
  title: "Song Title",
  metronome: "Metronome",
  abLoop: "A–B Loop",
  follow: "Follow",
  zoomToggle: "Zoom",
  spacer: "Flexible Space",
} satisfies Partial<Record<TransportItem, string>>;
export type TopBarItem = keyof typeof NAMES;
export const TOP_BAR_ITEMS = Object.keys(NAMES) as TopBarItem[];

/** Same as the default of `midilane.topBar` in package.json. */
export const DEFAULT_TOP_BAR: TopBarItem[] = ["play", "stop", "time", "position", "tempo", "spacer", "metronome", "follow", "zoomToggle"];

const MAX_SPACES = 3;
const canAdd = (row: TopBarItem[], item: TopBarItem) => (item === "spacer" ? row.filter((i) => i === item).length < MAX_SPACES : !row.includes(item));
const same = (a: TopBarItem[], b: TopBarItem[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The setting as typed by the user: unknown items and repeats are left out; not a list = default. */
export function topBarOf(setting: unknown): TopBarItem[] {
  if (!Array.isArray(setting)) return DEFAULT_TOP_BAR;
  const row: TopBarItem[] = [];
  for (const i of setting) if (TOP_BAR_ITEMS.includes(i) && canAdd(row, i)) row.push(i);
  return row;
}

/** What the transport gets: the status goes after the title, else after the first space, else last. */
export function transportItems(row: TopBarItem[]): TransportItem[] {
  const items: TransportItem[] = [...row];
  const at = row.includes("title") ? row.indexOf("title") : row.indexOf("spacer");
  items.splice(at < 0 ? items.length : at + 1, 0, "status");
  return items;
}

const CSS = `
.tb-dialog{box-sizing:border-box;width:min(760px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;padding:16px;border:1px solid var(--ml-border);border-radius:10px;background:var(--ml-panel);color:var(--ml-text);font:var(--ml-font-size)/1.4 var(--ml-font);box-shadow:0 12px 40px rgba(0,0,0,.35)}
.tb-dialog::backdrop{background:rgba(0,0,0,.35)}
.tb-dialog h2{margin:0 0 12px;font-size:1.1em;font-weight:600}
.tb-dialog p{margin:8px 0 12px;color:var(--ml-text-dim);font-size:.92em}
.tb-bar{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:48px;box-sizing:border-box;padding:7px 10px;border:1px solid var(--ml-border);border-radius:8px;background:var(--ml-background)}
.tb-bar:empty::before{content:"Drag items here";flex:1;text-align:center;color:var(--ml-text-dim)}
.tb-chip,.tb-tile{touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab;color:inherit;font:inherit}
.tb-chip{display:flex;align-items:center;height:32px;border-radius:var(--ml-radius);white-space:nowrap}
.tb-chip[data-item=title],.tb-chip[data-item=spacer]{flex:1 1 40px}
.tb-chip:focus-visible,.tb-tile:focus-visible,.tb-foot button:focus-visible{outline:2px solid var(--ml-accent);outline-offset:1px}
@media (hover:hover){.tb-chip:hover,.tb-tile:hover{background:var(--ml-hover)}}
.tb-gap{background:color-mix(in srgb,var(--ml-accent) 20%,transparent)!important}
.tb-gap>*{visibility:hidden}
.tb-held{position:fixed;left:0;top:0;z-index:1;pointer-events:none;background:var(--ml-selected);box-shadow:0 4px 14px rgba(0,0,0,.3)}
.tb-held.tb-out{opacity:.5}
.tb-look{display:flex;align-items:center;justify-content:center;height:32px;pointer-events:none;padding:0 6px}
.tb-look .ml-btn{pointer-events:none}
.tb-look:has(.ml-btn){padding:0}
.tb-space{flex:1;min-width:20px;height:22px;padding:0;margin:0 2px;border:1px dashed var(--ml-text-dim);border-radius:4px;opacity:.7;box-sizing:border-box}
.tb-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:4px}
.tb-tile{display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0;padding:6px 2px;border:0;border-radius:var(--ml-radius);background:transparent}
.tb-tile .tb-space{flex:none;width:40px;margin:5px 0}
.tb-tile .ml-btn{background:var(--ml-control)}
.tb-tile .tb-name{color:var(--ml-text-dim);font-size:.88em}
.tb-tile[aria-pressed=true]>*{opacity:.35}
.tb-foot{display:flex;justify-content:space-between;margin-top:14px}
.tb-foot button{height:28px;padding:0 14px;border:0;border-radius:var(--ml-radius);background:var(--ml-control);color:inherit;font:inherit;cursor:pointer}
.tb-foot button:disabled{opacity:.4;cursor:default}
.tb-foot .tb-done{background:var(--vscode-button-background,var(--ml-accent));color:var(--vscode-button-foreground,#fff)}
`;

export interface TopBarEditorOptions {
  /** What an item looks like in the bar (not called for "spacer"). */
  look: (item: TopBarItem) => HTMLElement;
  /** The user changed the bar; null = back to the default. */
  onChange: (items: TopBarItem[] | null) => void;
  onClose?: () => void;
}

/** The dialog: the bar on top, every item below. Drag items into the bar, along it, or out of it. */
export class TopBarEditor {
  readonly el = document.createElement("dialog");
  private bar = div("tb-bar");
  private tiles = div("tb-tiles");
  private reset = button("Reset to Default");
  private row: TopBarItem[];
  private drag: {
    id: number;
    item: TopBarItem;
    x: number;
    y: number;
    /** Index in the bar it was picked up from; -1 = from below. */
    from: number;
    /** Set once the pointer moved: the row without the item, where it would land, and what follows the pointer. */
    held?: { rest: TopBarItem[]; was: number; at: number; el: HTMLElement; dx: number; dy: number; centers: DOMRect[] };
  } | null = null;

  constructor(items: TopBarItem[], private opts: TopBarEditorOptions) {
    this.row = [...items];
    const { el, bar } = this;
    el.className = "tb-dialog";
    el.setAttribute("aria-labelledby", "tb-title");
    const style = document.createElement("style");
    style.textContent = CSS;
    const title = document.createElement("h2");
    title.id = "tb-title";
    title.textContent = "Customize Top Bar";
    const help = document.createElement("p");
    help.textContent = "Drag items into the bar, drag them along it, or drag them out to remove them. Clicking an item below adds or removes it.";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Top bar");
    const done = button("Done");
    done.className = "tb-done";
    done.autofocus = true;
    const foot = div("tb-foot");
    foot.append(this.reset, done);
    el.append(style, title, bar, help, this.tiles, foot);

    this.reset.addEventListener("click", () => this.change([...DEFAULT_TOP_BAR]));
    done.addEventListener("click", () => el.close());
    el.addEventListener("close", () => {
      this.endDrag();
      el.remove();
      opts.onClose?.();
    });
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointercancel", () => this.endDrag());
    el.addEventListener("click", (e) => {
      const t = (e.target as Element).closest<HTMLElement>(".tb-tile");
      if (t && e.detail === 0) this.toggle(t.dataset.item as TopBarItem); // from the keyboard; onUp has the pointer's
    });
    bar.addEventListener("keydown", this.onKey);
    this.renderTiles();
    this.render();
  }

  get items(): TopBarItem[] {
    return [...this.row];
  }

  /** Show other items (e.g. the setting was edited by hand). Ignored during a drag; doesn't call `onChange`. */
  setItems(items: TopBarItem[]): void {
    if (this.drag?.held || same(items, this.row)) return;
    this.row = [...items];
    this.render();
  }

  open(): void {
    document.body.append(this.el);
    this.el.showModal();
  }

  private look(item: TopBarItem): HTMLElement {
    if (item === "spacer") return div("tb-look tb-space");
    const d = div("tb-look");
    d.append(this.opts.look(item));
    d.inert = true; // the picture of a button, not a button
    return d;
  }

  private chip(item: TopBarItem): HTMLElement {
    const c = div("tb-chip");
    c.dataset.item = item;
    c.title = NAMES[item];
    c.tabIndex = 0;
    c.setAttribute("role", "button");
    c.setAttribute("aria-label", `${NAMES[item]}: arrow keys move it, Delete removes it`);
    c.append(this.look(item));
    return c;
  }

  private renderTiles() {
    for (const item of TOP_BAR_ITEMS) {
      const t = button("");
      t.className = "tb-tile";
      t.dataset.item = item;
      const name = document.createElement("span");
      name.className = "tb-name";
      name.textContent = NAMES[item];
      t.append(this.look(item), name);
      this.tiles.append(t);
    }
  }

  private render() {
    const held = this.drag?.held;
    const chips = (held ? held.rest : this.row).map((i) => this.chip(i));
    if (held && held.at >= 0) {
      const gap = this.chip(this.drag!.item);
      gap.classList.add("tb-gap");
      chips.splice(held.at, 0, gap);
    }
    this.bar.replaceChildren(...chips);
    for (const t of this.tiles.children as HTMLCollectionOf<HTMLElement>) {
      t.setAttribute("aria-pressed", String(t.dataset.item !== "spacer" && this.row.includes(t.dataset.item as TopBarItem)));
    }
    this.reset.disabled = same(this.row, DEFAULT_TOP_BAR);
  }

  private change(row: TopBarItem[]) {
    const changed = !same(row, this.row);
    this.row = row;
    this.render();
    if (changed) this.opts.onChange(same(row, DEFAULT_TOP_BAR) ? null : this.items);
  }

  private toggle(item: TopBarItem) {
    if (canAdd(this.row, item)) this.change([...this.row, item]);
    else this.change(this.row.filter((_, i) => i !== this.row.lastIndexOf(item)));
  }

  private onKey = (e: KeyboardEvent) => {
    const i = [...this.bar.children].indexOf(e.target as Element);
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const row = this.items;
    const [item] = row.splice(i, 1);
    let to: number;
    if (e.key === "ArrowLeft") row.splice((to = Math.max(0, i - 1)), 0, item);
    else if (e.key === "ArrowRight") row.splice((to = Math.min(row.length, i + 1)), 0, item);
    else if (e.key === "Delete" || e.key === "Backspace") to = Math.min(i, row.length - 1);
    else return;
    e.preventDefault();
    this.change(row);
    (this.bar.children[to] as HTMLElement | undefined)?.focus();
  };

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.drag) return;
    const src = (e.target as Element).closest<HTMLElement>(".tb-chip,.tb-tile");
    if (!src) return;
    const from = [...this.bar.children].indexOf(src);
    this.drag = { id: e.pointerId, item: src.dataset.item as TopBarItem, x: e.clientX, y: e.clientY, from };
    this.el.setPointerCapture?.(e.pointerId); // the chip under the pointer is replaced while it is dragged
  };

  private onMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.held) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
      // an item from below that is already in the bar moves the one there
      const was = d.from >= 0 ? d.from : d.item === "spacer" ? -1 : this.row.indexOf(d.item);
      if (was < 0 && !canAdd(this.row, d.item)) return;
      const src = d.from >= 0 ? this.bar.children[d.from].getBoundingClientRect() : null;
      const rest = this.row.filter((_, i) => i !== was);
      const el = this.chip(d.item);
      el.classList.add("tb-held");
      d.held = { rest, was, at: -1, el, dx: 0, dy: 16, centers: [] };
      this.render(); // without the item: where the others are decides where it lands
      d.held.centers = [...this.bar.children].map((c) => c.getBoundingClientRect());
      this.el.append(el);
      const w = el.offsetWidth;
      d.held.dx = src ? Math.min(d.x - src.left, Math.max(6, w - 6)) : w / 2;
    }
    const h = d.held;
    h.el.style.transform = `translate(${e.clientX - h.dx}px, ${e.clientY - h.dy}px)`;
    const b = this.bar.getBoundingClientRect();
    const over = e.clientX > b.left - 20 && e.clientX < b.right + 20 && e.clientY > b.top - 16 && e.clientY < b.bottom + 16;
    // the bar wraps when it is narrow: count the items in rows above, and those to the left in this one
    const y = Math.max(b.top + 10, Math.min(b.bottom - 10, e.clientY));
    const before = (r: DOMRect) => (y > r.bottom + 3 ? true : y < r.top - 3 ? false : r.left + r.width / 2 < e.clientX);
    const at = over ? h.centers.filter(before).length : -1;
    h.el.classList.toggle("tb-out", at < 0 && d.from >= 0);
    if (at === h.at && this.bar.childElementCount === h.rest.length + (at >= 0 ? 1 : 0)) return;
    h.at = at;
    this.render();
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const h = d.held;
    this.endDrag();
    if (!h) {
      if (d.from < 0) this.toggle(d.item);
      return;
    }
    // an item from below that missed the bar changes nothing
    const at = h.at >= 0 ? h.at : d.from < 0 ? h.was : -1;
    const row = [...h.rest];
    if (at >= 0) row.splice(at, 0, d.item);
    this.change(row);
  };

  private endDrag() {
    const h = this.drag?.held;
    this.drag = null;
    if (!h) return;
    h.el.remove();
    this.render();
  }
}

function div(className: string): HTMLElement {
  const d = document.createElement("div");
  d.className = className;
  return d;
}
function button(text: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  return b;
}
