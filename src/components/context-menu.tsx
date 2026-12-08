import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useDir } from '@/lib/i18n';

export interface ContextMenuItem {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
  separator?: boolean;
  /** A non-interactive group label ("New") above the items that follow it. */
  heading?: boolean;
  disabled?: boolean;
}

/** Where the menu opens. `keyboard` (from menuPoint) puts focus on the first item instead of the menu. */
export type ContextMenuPosition = { x: number; y: number; keyboard?: boolean };

interface ContextMenuProps {
  items: ContextMenuItem[];
  position: ContextMenuPosition | null;
  onClose: () => void;
  /** The menu's accessible name, e.g. "Actions for report.pdf". */
  label?: string;
}

/**
 * The right-click menu of the Files page, the library and the upload dock.
 * Its keyboard behaviour is the desktop app's components/ui/Menu.tsx:
 *
 * - role="menu" with role="menuitem" items, each out of the Tab order.
 * - Opened from the keyboard (Shift+F10, the menu key; see lib/menu-point),
 *   focus goes to the first item; opened with the pointer, to the menu
 *   itself, so the keys work without painting a focus ring.
 * - Up/Down wrap, Home/End jump, a letter jumps to the next item starting
 *   with it. Escape closes; Tab closes and moves on from the opener.
 * - Focus returns to the element that had it when the menu opened.
 */
export function ContextMenu({ items, position, onClose, label }: ContextMenuProps) {
  if (!position) return null;
  return <MenuPanel items={items} position={position} onClose={onClose} label={label} />;
}

const ITEM = '[role=menuitem]';

function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(ITEM)).filter(
    (el) => el.getAttribute('aria-disabled') !== 'true' && !(el as HTMLButtonElement).disabled,
  );
}

function MenuPanel({ items, position, onClose, label }: ContextMenuProps & { position: ContextMenuPosition }) {
  const menuRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const rtl = useDir() === 'rtl';

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) closeRef.current();
    };
    // A fallback for an Escape while focus is somewhere else (the menu's own
    // handler stops the ones that start inside it).
    const keyHandler = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', keyHandler);
    return () => { document.removeEventListener('mousedown', handler); document.removeEventListener('keydown', keyHandler); };
  }, []);

  // Keep the menu fully inside the viewport: shift up/left only as far as
  // needed (never past the top/left edge). A full flip (y - height) could push
  // a tall menu above the viewport where it can't be scrolled to. In
  // right-to-left the menu opens with its right edge at the cursor instead.
  useEffect(() => {
    if (!menuRef.current) return;
    const menu = menuRef.current;
    const rect = menu.getBoundingClientRect();
    const pad = 8;
    const y = Math.max(pad, Math.min(position.y, window.innerHeight - rect.height - pad));
    if (rtl) {
      // rtl-ok: pointer coordinates, the menu opens where the cursor is
      menu.style.right = `${Math.max(pad, Math.min(window.innerWidth - position.x, window.innerWidth - rect.width - pad))}px`;
    } else {
      // rtl-ok: pointer coordinates, the menu opens where the cursor is
      menu.style.left = `${Math.max(pad, Math.min(position.x, window.innerWidth - rect.width - pad))}px`;
    }
    menu.style.top = `${y}px`;
  }, [position, rtl]);

  const visibleItems = items.filter((i) => !i.hidden);

  return createPortal(
    <KeyboardMenu
      menuRef={menuRef}
      onClose={onClose}
      initialFocus={position.keyboard ? 'first' : 'menu'}
      aria-label={label}
      // A right click inside the menu must not open the browser's menu over it.
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[9000] bg-popover text-popover-foreground border rounded-xl shadow-xl py-1.5 min-w-45 max-h-[calc(100vh-16px)] overflow-y-auto animate-in fade-in zoom-in-95 duration-100"
      // rtl-ok: pointer coordinates, the menu opens where the cursor is
      style={rtl ? { right: window.innerWidth - position.x, top: position.y } : { left: position.x, top: position.y }}
    >
      {visibleItems.map((item, i) =>
        item.separator ? (
          <div key={`sep-${i}`} role="separator" className="h-px bg-border mx-2 my-1" />
        ) : item.heading ? (
          <div key={`heading-${i}`} role="presentation" className="px-3 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground">{item.label}</div>
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={item.disabled}
            onClick={() => { if (item.disabled) return; item.onClick(); onClose(); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-start text-xs font-medium transition-colors outline-none ${item.disabled ? 'opacity-50 pointer-events-none' : item.danger ? 'text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10' : 'text-foreground hover:bg-muted/50 focus-visible:bg-muted/50'}`}
          >
            {item.icon && <span className="shrink-0 [&>svg]:size-3.5">{item.icon}</span>}
            {item.label}
          </button>
        )
      )}
    </KeyboardMenu>,
    document.body
  );
}

export interface KeyboardMenuProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role'> {
  onClose: () => void;
  /** 'first' when opened from the keyboard, 'menu' for the pointer (the keys work, no ring is painted). */
  initialFocus?: 'first' | 'menu';
  menuRef?: RefObject<HTMLDivElement | null>;
}

/**
 * The behaviour of an accessible popup menu, the desktop app's
 * components/ui/Menu.tsx: role="menu", focus in on open, arrows, Home, End
 * and typeahead over the descendants with role="menuitem" (give them
 * tabIndex={-1}), Escape and Tab close, focus back to the element that had
 * it when the menu opened. The caller keeps its own classes and position,
 * so every menu looks as it did.
 */
export function KeyboardMenu({ onClose, initialFocus = 'menu', menuRef, onKeyDown, className, children, ...rest }: KeyboardMenuProps) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = menuRef ?? ownRef;
  const opener = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  // Mount-only: where focus lands is decided once, when the menu opens.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    if (initialFocus === 'first') (menuItems(menu)[0] ?? menu).focus({ preventScroll: true });
    else menu.focus({ preventScroll: true });
    return () => {
      // Runs before the menu leaves the page, so focus can still be inside it.
      const now = document.activeElement;
      const lost = !now || now === document.body || menu.contains(now);
      const back = opener.current;
      if (lost && back?.isConnected) back.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusBack = () => {
    const back = opener.current;
    if (back?.isConnected) back.focus({ preventScroll: true });
  };

  const handleKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    const menu = ref.current;
    if (!menu) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      focusBack();
      closeRef.current();
      return;
    }
    if (e.key === 'Tab') {
      // Not prevented: focus goes back to the opener first, and the Tab
      // itself then moves on from there.
      focusBack();
      closeRef.current();
      return;
    }
    const list = menuItems(menu);
    if (list.length === 0) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % list.length;
    else if (e.key === 'ArrowUp') next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ch = e.key.toLocaleLowerCase();
      for (let step = 1; step <= list.length; step++) {
        const i = (Math.max(at, -1) + step) % list.length;
        if ((list[i].textContent ?? '').trim().toLocaleLowerCase().startsWith(ch)) { next = i; break; }
      }
    }
    // Every other key stays in the menu too: the arrows and letters must not
    // reach a surface's own shortcuts behind it.
    e.stopPropagation();
    if (next < 0) return;
    e.preventDefault();
    list[next].focus();
  };

  return (
    // The panel itself takes focus only so the keys work after a pointer open; it never shows a ring.
    <div ref={ref} role="menu" tabIndex={-1} onKeyDown={handleKey} className={`${className ?? ''} outline-none`} {...rest}>
      {children}
    </div>
  );
}
