import { useEffect, useRef, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Focus a heading or region that is not normally focusable (ported from the
 * desktop AppShell). It becomes focusable only until focus leaves it, so a
 * later click on the page does not park focus there, and it never shows a
 * ring: it is a landmark for assistive tech, not a control.
 */
export function focusLandmark(el: HTMLElement): void {
  if (!el.hasAttribute('tabindex')) {
    el.setAttribute('tabindex', '-1');
    const outline = el.style.outline;
    el.style.outline = 'none';
    el.addEventListener('blur', () => { el.removeAttribute('tabindex'); el.style.outline = outline; }, { once: true });
  }
  el.focus({ preventScroll: true });
}

/**
 * After a navigation, focus moves to the new page's heading (or the main
 * region) instead of staying on a sidebar link, so a screen reader starts
 * reading the page that just opened. Not on the first render: arriving on a
 * page is the browser's job. A page that already put focus inside itself (an
 * autoFocus field) keeps it.
 */
export function useRouteFocus(main: RefObject<HTMLElement | null>): void {
  const { pathname } = useLocation();
  const first = useRef(true);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const el = main.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      if (el.contains(document.activeElement) && document.activeElement !== el) return;
      focusLandmark(el.querySelector<HTMLElement>('h1') ?? el);
    });
    return () => cancelAnimationFrame(raf);
  }, [pathname, main]);
}
