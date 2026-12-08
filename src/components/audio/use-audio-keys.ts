import { useEffect, useRef, type RefObject } from 'react';

interface Handlers {
  toggle(): void;
  seekBy(delta: number): void;
  nextTrack(dir: number): void;
  toggleMute(): void;
}

/** Controls that own their keys: typing, sliders and roving widgets. */
const OWNS_KEYS =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], ' +
  '[role=slider], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], ' +
  '[role=tab], [role=option], [role=listbox], [role=combobox], [role=textbox], [role=spinbutton], [role=gridcell]';
/** Controls Space activates (and Enter); arrows on them are left alone too. */
const ACTIVATES = 'button, a[href], [role=button], [role=link], [role=checkbox], [role=switch], [role=radio], summary';
const FOCUSABLE = `${OWNS_KEYS}, ${ACTIVATES}, [tabindex]:not([tabindex="-1"])`;

/**
 * Which shortcut keys an event may use, by where focus is.
 *
 * - Focus on a control that owns keys (a field, a slider, a menu, a tab
 *   list): none, it needs them all.
 * - Focus on a button or link: no Space and no arrows (Space presses the
 *   button). Letters still work when the button is inside the player.
 * - Letters (j/k/l/m) only fire while focus is inside the player, or nowhere
 *   in particular (the page or the viewer's own container), never while
 *   another control elsewhere on the page has focus.
 */
export function audioKeyScope(target: Element | null, root: Element | null): { keys: boolean; letters: boolean } {
  const el = target instanceof Element ? target : null;
  if (el?.closest(OWNS_KEYS) || (el instanceof HTMLElement && el.isContentEditable)) return { keys: false, letters: false };
  const onControl = !!el?.closest(ACTIVATES);
  const inside = !!(el && root?.contains(el));
  const nowhere = !el || el === document.body || el === document.documentElement || !el.matches(FOCUSABLE);
  return { keys: !onControl, letters: inside || (nowhere && !onControl) };
}

/**
 * In audio mode the arrows seek. The viewer's own Left/Right file navigation
 * keeps its header buttons but loses its shortcut here, because a listener
 * pressing Right means "skip forward a few seconds", not "open the next
 * file". Shift + arrow moves between tracks.
 *
 * Bound in the capture phase so it wins over the viewer's own handler, and
 * held in a ref so a re-render does not detach and reattach the listener on
 * every position tick. `root` is the player, for the letter shortcuts.
 *
 * `enabled`, when given, is asked on every key: false leaves the key alone
 * entirely (no handler, no preventDefault, no stopPropagation), so a player
 * that is not in charge right now does not swallow keys another surface needs.
 */
export function useAudioKeys(handlers: Handlers, root?: RefObject<HTMLElement | null>, enabled?: () => boolean) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (enabledRef.current && !enabledRef.current()) return;
      const scope = audioKeyScope(e.target as Element | null, root?.current ?? null);

      const h = ref.current;
      switch (e.key) {
        case ' ':
          if (!scope.keys) return;
          h.toggle(); e.preventDefault(); e.stopPropagation(); break;
        case 'k':
        case 'K':
          if (!scope.letters) return;
          h.toggle(); e.preventDefault(); e.stopPropagation(); break;
        case 'ArrowLeft':
          if (!scope.keys) return;
          if (e.shiftKey) h.nextTrack(-1); else h.seekBy(-5);
          e.preventDefault(); e.stopPropagation(); break;
        case 'ArrowRight':
          if (!scope.keys) return;
          if (e.shiftKey) h.nextTrack(1); else h.seekBy(5);
          e.preventDefault(); e.stopPropagation(); break;
        case 'j': case 'J': if (scope.letters) h.seekBy(-15); break;
        case 'l': case 'L': if (scope.letters) h.seekBy(15); break;
        case 'm': case 'M': if (scope.letters) h.toggleMute(); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [root]);
}
