// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { toast } from './toast';
import { resetAnnouncements, subscribeAnnouncements } from './announce';

beforeEach(() => { document.body.innerHTML = ''; vi.useFakeTimers(); resetAnnouncements(); });

const toasts = () => [...document.querySelectorAll('.dosya-toast')];

describe('toast actions', () => {
  it('renders an action button that runs the handler and removes the toast at once', () => {
    const onClick = vi.fn();
    toast.error('Upload failed', 'Could not start upload', { action: { label: 'Report', onClick } });
    const btn = document.querySelector<HTMLButtonElement>('.dosya-toast__action')!;
    expect(btn.textContent).toBe('Report');
    btn.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    // Gone immediately, so a second click cannot open two dialogs.
    expect(document.querySelector('.dosya-toast__action')).toBeNull();
    vi.runAllTimers();
    expect(toasts()).toHaveLength(0);
  });

  it('keeps an action toast until it is closed, however long that takes', () => {
    toast.error('Upload failed', 'x', { action: { label: 'Report', onClick: () => {} } });
    vi.advanceTimersByTime(60_000);
    expect(toasts()).toHaveLength(1);
    document.querySelector<HTMLButtonElement>('.dosya-toast__close')!.click();
    vi.advanceTimersByTime(300 + 200);
    expect(toasts()).toHaveLength(0);
  });

  it('renders no button without an action, exactly as before', () => {
    toast.success('Saved');
    expect(document.querySelector('.dosya-toast__action')).toBeNull();
  });

  // jsdom has no layout, so this reads the stylesheet: the text column may be
  // narrower than its longest word, and that word breaks. Otherwise a long file
  // or folder name in a message pushes the close button off the toast.
  it('has room for a name of 255 characters without growing', () => {
    const css = document.getElementById('dosya-toast-styles')!.textContent!;
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`)).split('}')[0];
    expect(rule('.dosya-toast')).toContain('grid-template-columns: max-content minmax(0, 1fr) max-content');
    expect(rule('.dosya-toast__title')).toContain('overflow-wrap: anywhere');
    expect(rule('.dosya-toast__desc')).toContain('overflow-wrap: anywhere');
  });

  it('a plain toast with no action still dismisses at the normal 4s duration', () => {
    toast.success('Saved');
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(4000 + 300 + 200);
    expect(toasts()).toHaveLength(0);
  });
});

describe('toasts about one matter', () => {
  const said = () => toasts().filter((el) => (el as HTMLElement).dataset.state !== 'leave')
    .map((el) => el.querySelector('.dosya-toast__desc')!.textContent);

  it('has the newest one on screen, next to those about other matters', () => {
    toast.error('Download problem', '1 of 5', { key: 'archive-1', duration: Infinity });
    toast.error('Download problem', '2 of 9', { key: 'archive-2', duration: Infinity });
    toast.info('Heads up', 'no matter');
    toast.error('Download problem', '3 of 5', { key: 'archive-1', duration: Infinity });
    expect(said()).toEqual(['2 of 9', 'no matter', '3 of 5']);
    vi.advanceTimersByTime(60_000);
    expect(toasts()).toHaveLength(2);
    expect(said()).toEqual(['2 of 9', '3 of 5']);
  });

  it('comes back with news after it was closed', () => {
    toast.error('Download problem', '1 of 5', { key: 'archive-1', duration: Infinity });
    document.querySelector<HTMLButtonElement>('.dosya-toast__close')!.click();
    vi.advanceTimersByTime(300 + 200);
    expect(toasts()).toHaveLength(0);
    toast.error('Download problem', '2 of 5', { key: 'archive-1', duration: Infinity });
    expect(said()).toEqual(['2 of 5']);
    // The one that was closed is over: its key must not take the new one away.
    vi.advanceTimersByTime(60_000);
    expect(said()).toEqual(['2 of 5']);
  });

  it('keeps toasts without a key apart, as before', () => {
    toast.success('Saved', 'one');
    toast.success('Saved', 'two');
    expect(said()).toEqual(['one', 'two']);
  });
});

describe('toast accessibility', () => {
  it('has a named close button that dismisses it', () => {
    toast.success('Saved');
    const close = document.querySelector<HTMLButtonElement>('.dosya-toast__close')!;
    expect(close.getAttribute('aria-label')).toBe('Close');
    close.click();
    vi.advanceTimersByTime(300 + 200);
    expect(toasts()).toHaveLength(0);
  });

  it('pauses the countdown while hovered or focused, and resumes with the time left', () => {
    toast.info('Heads up');
    const el = toasts()[0] as HTMLElement;
    vi.advanceTimersByTime(3000);
    el.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(10_000);
    expect(toasts()).toHaveLength(1);
    el.dispatchEvent(new MouseEvent('mouseleave'));
    el.dispatchEvent(new FocusEvent('focusin'));
    vi.advanceTimersByTime(10_000);
    expect(toasts()).toHaveLength(1);
    el.dispatchEvent(new FocusEvent('focusout'));
    vi.advanceTimersByTime(900);
    expect(toasts()).toHaveLength(1);
    vi.advanceTimersByTime(100 + 300 + 200);
    expect(toasts()).toHaveLength(0);
  });

  it('sends successes to the polite region and errors to the assertive one', () => {
    const heard: [string, string][] = [];
    const off = subscribeAnnouncements((text, politeness) => heard.push([text, politeness]));
    toast.success('Folder created', 'Assets');
    toast.error('Upload failed', 'Disk full');
    off();
    expect(heard).toEqual([['Folder created. Assets', 'polite'], ['Upload failed. Disk full', 'assertive']]);
    // The live regions speak, so the toast itself carries no role.
    expect(toasts().every((el) => !el.hasAttribute('role'))).toBe(true);
  });

  it('carries the role itself when no announcer is mounted', () => {
    toast.success('Saved');
    toast.error('Nope');
    expect(toasts().map((el) => el.getAttribute('role'))).toEqual(['status', 'alert']);
  });
});
