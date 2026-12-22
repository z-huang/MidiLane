// Setup shared by the demo pages: one audio engine, the theme switch, and status text.
import { AudioEngine, type MidiLane } from "../src/index";

export type DemoTheme = "dark" | "light";

const THEME_KEY = "midilane-demo-theme";

/** Theme chosen on any demo page (persisted so it carries across pages). */
export function savedTheme(): DemoTheme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** One engine per page, using the locally served soundfont; mirrors its status into #engine-status. */
export function setupEngine(): AudioEngine {
  const engine = AudioEngine.configureShared({ soundFont: "./soundfonts/GeneralUserGS.sf3" });
  const statusEl = document.getElementById("engine-status");
  engine.on("status", ({ status, message }) => {
    if (!statusEl) return;
    statusEl.dataset.status = status;
    statusEl.textContent = status === "ready" ? "Synth ready" : status === "error" ? `Error: ${message}` : message ?? status;
  });
  return engine;
}

/** Wires the #theme-toggle button; `all` is read on every switch, so widgets added later are themed too. */
export function setupThemeSwitch(all: MidiLane[], onChange?: (t: DemoTheme) => void): DemoTheme {
  const button = document.querySelector<HTMLButtonElement>("#theme-toggle");
  // The icon follows <html data-theme> in CSS; here only the label, which names what a click does.
  const apply = (t: DemoTheme) => {
    document.documentElement.dataset.theme = t;
    const label = `Switch to ${t === "light" ? "dark" : "light"} theme`;
    button?.setAttribute("aria-label", label);
    if (button) button.title = label;
  };
  const initial = savedTheme();
  apply(initial);
  if (button)
    button.onclick = () => {
      const t: DemoTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
      try {
        localStorage.setItem(THEME_KEY, t);
      } catch {
        /* private mode: theme just won't persist */
      }
      // Widgets redraw at once in setTheme, so switching all of them (90 canvases on the main page) would hold the
      // fade back: only the ones on screen go into the snapshot, the rest switch once the fade has started.
      const onScreen = (ml: MidiLane) => {
        const r = ml.root.getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight && r.width > 0;
      };
      const now = all.filter(onScreen);
      const later = all.filter((ml) => !now.includes(ml));
      crossFade(
        () => {
          apply(t);
          for (const ml of now) ml.setTheme(t);
          onChange?.(t);
        },
        () => {
          for (const ml of later) ml.setTheme(t);
        },
      );
    };
  return initial;
}

/**
 * Run `update` (a theme switch) as a cross-fade from the old look to the new one, then `after` (work kept out of the
 * snapshot). The widgets draw on canvases, which CSS transitions can't animate, so this snapshots the page with the
 * View Transitions API. Without it (older browsers) or with reduced motion, both just run.
 */
function crossFade(update: () => void, after: () => void): void {
  type ViewTransition = { ready: Promise<void>; finished: Promise<void> };
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => ViewTransition };
  // Elements with their own color transitions (the playground's drop zone, buttons, links) would otherwise ease to the
  // new colors on their own clock, after the rest of the page: turn transitions off for the switch (style.css).
  const root = document.documentElement;
  root.classList.add("theme-switching");
  const done = (): void => void requestAnimationFrame(() => root.classList.remove("theme-switching"));
  if (!doc.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    after();
    return done();
  }
  // setTheme() redraws the widgets before it returns, so the new snapshot already has the new colors. Don't wait for
  // a frame here: while the transition holds rendering none comes, and the page would freeze on the old look first.
  const vt = doc.startViewTransition(async () => update());
  vt.ready.then(after, after); // after the snapshot (rejected when the transition is skipped: still switch)
  vt.finished.finally(done);
}

/**
 * Open / close a modal dialog with an animation both ways (`.dlg-closing` in style.css plays the exit before the
 * dialog is really closed). Wires Esc and a click on the backdrop to the animated close.
 */
export function setupDialog(dlg: HTMLDialogElement): { open: () => void; close: () => void; toggle: () => void } {
  let closing = 0;
  const finish = () => {
    clearTimeout(closing);
    closing = 0;
    dlg.classList.remove("dlg-closing");
    dlg.close();
  };
  const close = () => {
    if (!dlg.open || closing) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return dlg.close();
    dlg.classList.add("dlg-closing");
    closing = window.setTimeout(finish, 300); // safety net if animationend never comes
  };
  const open = () => {
    if (closing) {
      // reopened while closing: stay open
      clearTimeout(closing);
      closing = 0;
      dlg.classList.remove("dlg-closing");
    }
    if (!dlg.open) dlg.showModal();
  };
  dlg.addEventListener("animationend", (e) => {
    if (closing && e.target === dlg && !e.pseudoElement) finish();
  });
  dlg.addEventListener("cancel", (e) => {
    e.preventDefault(); // Esc: animate instead of closing at once
    close();
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) close(); // backdrop
  });
  return { open, close, toggle: () => (dlg.open && !closing ? close() : open()) };
}
