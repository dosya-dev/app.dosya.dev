/**
 * Modal dialog behaviour for the hand-built full-screen overlays (the file
 * viewer, the photo editor, the text editor, the detail panel's phone sheet)
 * that keep their own markup instead of Base UI's Dialog. Ported from the
 * desktop app's lib/use-dialog.ts.
 *
 * While the panel is mounted:
 *  - focus moves into it: an element marked `data-autofocus`, else whatever a
 *    child already focused (an `autoFocus` input), else the first control,
 *    else the panel itself (`initialFocus: 'panel'` always picks the panel,
 *    for a large surface whose first control is not where reading starts);
 *  - Tab and Shift+Tab cycle inside it;
 *  - the rest of the page is `inert`, so neither Tab nor a screen reader's
 *    virtual cursor reaches the content behind;
 *  - Escape calls `onClose` (when given) and goes no further;
 *  - with no label of its own, the panel is named by its first heading.
 * When it unmounts, focus goes back to the control that had it before the
 * dialog opened, if focus would otherwise be lost.
 *
 * The return target comes from a short focus history rather than from
 * `document.activeElement` at mount: by the time a panel's ref attaches, an
 * `autoFocus` child has already taken focus, and a dialog opened from a menu
 * item finds that item already gone.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type=hidden])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable=true]',
  "[tabindex]:not([tabindex='-1'])",
].join(',');

/** The controls Tab can reach inside `root`, in document order. */
export function tabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.closest('[hidden],[inert]')) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

// ── Focus history ───────────────────────────────────────────

const history: HTMLElement[] = [];
let listening = false;

function listen(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener(
    'focusin',
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const at = history.indexOf(el);
      if (at >= 0) history.splice(at, 1);
      history.push(el);
      if (history.length > 16) history.shift();
    },
    true,
  );
}

/** Start recording focus now, so the first dialog of a page still finds its opener. */
if (typeof document !== 'undefined') listen();

/** The most recently focused element that is still on the page and outside `panel`. */
function returnTarget(panel: HTMLElement): HTMLElement | null {
  const active = document.activeElement;
  for (let i = history.length - 1; i >= 0; i--) {
    const el = history[i];
    if (el.isConnected && !panel.contains(el) && el !== document.body) return el;
  }
  if (active instanceof HTMLElement && active !== document.body && !panel.contains(active)) return active;
  return null;
}

// ── Inert background ────────────────────────────────────────

/**
 * How many open dialogs made each element inert. Nested dialogs (the text
 * editor over the viewer) share elements, so an element only becomes
 * interactive again once every dialog that hid it has closed.
 */
const inertBy = new Map<Element, number>();

/**
 * Page-level regions that must keep working under a dialog: the toast stack
 * and any live region (announcements would be dropped from an inert subtree).
 */
const KEEP_LIVE = '#toast-root, [aria-live], [role=status], [role=alert], [role=log], [data-live-announcer]';

function keepsLive(el: Element): boolean {
  if (el.matches(KEEP_LIVE)) return true;
  // A body-level container that only exists to hold a live region (an announcer).
  return el.parentElement === document.body && el.querySelector(KEEP_LIVE) !== null && !el.querySelector('main, [data-slot=sidebar]');
}

/** Makes everything outside `panel` inert; the returned function undoes exactly that. */
export function inertOutside(panel: HTMLElement): () => void {
  const touched: Element[] = [];
  let node: HTMLElement | null = panel;
  while (node && node !== document.body && node.parentElement) {
    for (const sib of Array.from(node.parentElement.children)) {
      if (sib === node || sib.tagName === 'SCRIPT' || sib.tagName === 'STYLE' || keepsLive(sib)) continue;
      const count = inertBy.get(sib) ?? 0;
      // Inert for some other reason (a collapsed bar): not ours to undo.
      if (count === 0 && sib.hasAttribute('inert')) continue;
      inertBy.set(sib, count + 1);
      if (count === 0) sib.setAttribute('inert', '');
      touched.push(sib);
    }
    node = node.parentElement;
  }
  return () => {
    for (const sib of touched) {
      const left = (inertBy.get(sib) ?? 1) - 1;
      if (left <= 0) {
        inertBy.delete(sib);
        sib.removeAttribute('inert');
      } else {
        inertBy.set(sib, left);
      }
    }
  };
}

// ── The dialog ──────────────────────────────────────────────

let titleSeq = 0;

export type DialogInitialFocus = 'auto' | 'panel';

/** Wires `panel` up as a modal dialog until the returned cleanup runs (focus in, label, inert, focus back). */
export function attachDialog(panel: HTMLElement, initialFocus: DialogInitialFocus = 'auto'): () => void {
  listen();
  const back = returnTarget(panel);

  if (!panel.hasAttribute('aria-labelledby') && !panel.hasAttribute('aria-label')) {
    const heading = panel.querySelector<HTMLElement>('h1,h2,h3,h4,h5,h6');
    if (heading) {
      if (!heading.id) heading.id = `dialog-title-${++titleSeq}`;
      panel.setAttribute('aria-labelledby', heading.id);
    }
  }

  const restoreInert = inertOutside(panel);

  if (initialFocus === 'panel') {
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  } else if (!panel.contains(document.activeElement)) {
    const marked = panel.querySelector<HTMLElement>('[data-autofocus]');
    const first = marked ?? tabbables(panel)[0] ?? panel;
    first.focus({ preventScroll: true });
  }

  return () => {
    restoreInert();
    const active = document.activeElement;
    const lost = !active || active === document.body || panel.contains(active);
    if (lost && back?.isConnected) back.focus({ preventScroll: true });
  };
}

/** Tab and Shift+Tab stay inside `panel`. Returns true when the key was a Tab it handled. */
export function trapTab(e: KeyboardEvent | ReactKeyboardEvent<HTMLElement>, panel: HTMLElement): boolean {
  if (e.key !== 'Tab') return false;
  const list = tabbables(panel);
  if (list.length === 0) {
    e.preventDefault();
    panel.focus();
    return true;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === panel || !panel.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
    e.preventDefault();
    first.focus();
  }
  return true;
}

/** The panel's key handling: Escape closes (when `onClose` is given), Tab stays inside. */
export function dialogKeyDown(e: ReactKeyboardEvent<HTMLElement>, onClose: (() => void) | undefined): void {
  if (e.key === 'Escape') {
    if (!onClose) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
    return;
  }
  if (trapTab(e, e.currentTarget)) e.stopPropagation();
}

export interface UseDialogOptions {
  /** False renders the panel as ordinary page content (the detail panel beside the list on a wide screen). */
  enabled?: boolean;
  initialFocus?: DialogInitialFocus;
}

/**
 * Props for a hand-built dialog panel: spread them onto the element that
 * holds the dialog's content (not the dimmed backdrop). Without `onClose`,
 * Escape is left to the surface's own handling.
 *
 *   const dialog = useDialog(() => setOpen(false));
 *   {open && <div {...dialog} aria-label={name} className="fixed inset-0 ...">...</div>}
 */
export function useDialog(onClose?: () => void, { enabled = true, initialFocus = 'auto' }: UseDialogOptions = {}) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const [panel, setPanel] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!panel || !enabled) return;
    return attachDialog(panel, initialFocus);
    // initialFocus is read once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, enabled]);

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLElement>) => dialogKeyDown(e, closeRef.current ? () => closeRef.current?.() : undefined),
    [],
  );

  return useMemo(
    () => (enabled
      ? { ref: setPanel, role: 'dialog' as const, 'aria-modal': true as const, tabIndex: -1, onKeyDown }
      : { ref: setPanel }),
    [enabled, onKeyDown],
  );
}

/**
 * True while `query` matches, following changes (a window resized across a
 * breakpoint). Without matchMedia (jsdom) it answers `fallback`.
 */
export function useMediaQuery(query: string, fallback = false): boolean {
  const get = () => (typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? fallback : window.matchMedia(query).matches);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [query]);
  return matches;
}
