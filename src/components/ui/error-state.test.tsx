import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ErrorState } from './error-state';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('ErrorState', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  function render(node: React.ReactNode) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(node); });
  }

  const tryAgain = () => [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'));

  it('falls back to the generic heading and reason', () => {
    render(<ErrorState onRetry={() => {}} />);
    expect(container!.textContent).toContain("We couldn't load this");
    expect(container!.textContent).toContain('Something went wrong. Please try again.');
    expect(container!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('shows the given title and reason', () => {
    render(<ErrorState title="Couldn't load comments" description="This folder was moved to another workspace." onRetry={() => {}} />);
    expect(container!.textContent).toContain("Couldn't load comments");
    expect(container!.textContent).toContain('This folder was moved to another workspace.');
    expect(container!.textContent).not.toContain("We couldn't load this");
  });

  it('replaces raw server wording with our own sentence', () => {
    for (const raw of ['Internal error', 'Request failed (500)', 'HTTP 502', 'Failed to fetch']) {
      render(<ErrorState title="Nope" description={raw} />);
      expect(container!.textContent).not.toContain(raw);
      expect(container!.textContent).toContain('Something went wrong');
      act(() => root!.unmount()); container!.remove(); root = null; container = null;
    }
  });

  it('drops the reason line when description is null', () => {
    render(<ErrorState title="Nope" description={null} onRetry={() => {}} />);
    expect(container!.textContent).not.toContain('Something went wrong');
  });

  it('calls onRetry from Try again', () => {
    const onRetry = vi.fn();
    render(<ErrorState onRetry={onRetry} />);
    act(() => { tryAgain()!.click(); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders no Try again without onRetry', () => {
    render(<ErrorState />);
    expect(tryAgain()).toBeUndefined();
  });

  it('compact renders the small picture with its own Try again', () => {
    const onRetry = vi.fn();
    render(<ErrorState compact title="Couldn't load groups" onRetry={onRetry} className="extra" />);
    const el = container!.querySelector('[data-testid="error-state"]')!;
    expect(el.className).toContain('extra');
    expect(el.getAttribute('data-size')).toBe('compact');
    expect(el.querySelector('[data-testid="empty-state-art"]')!.getAttribute('data-size')).toBe('compact');
    act(() => { tryAgain()!.click(); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('defaults to the full size with the big picture and Try again as the main pill', () => {
    render(<ErrorState onRetry={() => {}} />);
    const el = container!.querySelector('[data-testid="error-state"]')!;
    expect(el.getAttribute('data-size')).toBe('full');
    expect(el.querySelector('[data-testid="empty-state-art"]')!.getAttribute('data-size')).toBe('full');
    expect(tryAgain()!.className).toContain('bg-primary');
  });

  it('inline renders a row card with a small tile and an outline Try again', () => {
    const onRetry = vi.fn();
    render(<ErrorState inline compact title="Couldn't load sessions" onRetry={onRetry} />);
    const el = container!.querySelector('[data-testid="error-state"]')!;
    expect(el.getAttribute('data-size')).toBe('inline');
    expect(el.querySelector('[data-testid="empty-state-art"]')).toBeNull();
    expect(el.querySelector('[data-testid="empty-state-tile"]')).not.toBeNull();
    expect(tryAgain()!.className).not.toContain('bg-primary');
    act(() => { tryAgain()!.click(); });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('always marks the failure and carries a heading, at every size', () => {
    for (const props of [{}, { compact: true }, { inline: true }]) {
      render(<ErrorState title="Nope" {...props} />);
      const marked = props.inline
        ? container!.querySelector('[data-testid="empty-state-tile"][data-error]')
        : container!.querySelector('[data-testid="empty-state-error-badge"]');
      expect(marked).not.toBeNull();
      expect(container!.querySelector('h2, h3')!.textContent).toBe('Nope');
      act(() => root!.unmount()); container!.remove(); root = null; container = null;
    }
  });

  it('hides the picture from screen readers', () => {
    render(<ErrorState />);
    expect(container!.querySelector('[data-testid="empty-state-art"]')!.getAttribute('aria-hidden')).toBe('true');
  });
});
