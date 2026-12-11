import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Bell } from 'lucide-react';
import { EmptyStateArt, EmptyStateTile } from './empty-state-art';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('EmptyStateArt', () => {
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

  const art = () => container!.querySelector('[data-testid="empty-state-art"]')!;
  const badge = () => container!.querySelector('[data-testid="empty-state-error-badge"]');

  it('is hidden from screen readers', () => {
    render(<EmptyStateArt icon={Bell} />);
    expect(art().getAttribute('aria-hidden')).toBe('true');
  });

  it('defaults to the full size with file cards and no badge', () => {
    render(<EmptyStateArt icon={Bell} />);
    expect(art().getAttribute('data-size')).toBe('full');
    expect(art().getAttribute('data-cards')).toBe('files');
    expect(art().className).toContain('h-[92px]');
    expect(badge()).toBeNull();
  });

  it('compact is the smaller picture', () => {
    render(<EmptyStateArt icon={Bell} size="compact" />);
    expect(art().getAttribute('data-size')).toBe('compact');
    expect(art().className).toContain('h-[72px]');
  });

  it('draws the tile icon on the primary colour', () => {
    render(<EmptyStateArt icon={Bell} />);
    const tile = art().querySelector('.bg-primary')!;
    expect(tile.className).toContain('text-primary-foreground');
    expect(tile.querySelector('svg')).not.toBeNull();
  });

  it('adds the red badge only for an error', () => {
    render(<EmptyStateArt icon={Bell} error />);
    expect(badge()!.textContent).toBe('!');
    expect(badge()!.className).toContain('bg-destructive');
  });

  it('draws two cards for each variant', () => {
    for (const cards of ['photos', 'files', 'rows'] as const) {
      render(<EmptyStateArt icon={Bell} cards={cards} />);
      expect(art().getAttribute('data-cards')).toBe(cards);
      expect(art().querySelectorAll('.rotate-\\[9deg\\], .-rotate-\\[10deg\\]').length).toBe(2);
      act(() => root!.unmount()); container!.remove(); root = null; container = null;
    }
  });

  it('uses logical sides so the picture mirrors in RTL', () => {
    render(<EmptyStateArt icon={Bell} error />);
    const html = art().outerHTML;
    expect(html).not.toMatch(/\b(left|right)-/);
    expect(html).toMatch(/\bstart-/);
    expect(html).toMatch(/\bend-/);
  });
});

describe('EmptyStateTile', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
  });

  it('is hidden from screen readers and turns red only for errors', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(<><EmptyStateTile icon={Bell} /><EmptyStateTile icon={Bell} error /></>); });
    const tiles = container.querySelectorAll('[data-testid="empty-state-tile"]');
    expect(tiles[0].getAttribute('aria-hidden')).toBe('true');
    expect(tiles[0].hasAttribute('data-error')).toBe(false);
    expect(tiles[0].className).toContain('text-muted-foreground');
    expect(tiles[1].hasAttribute('data-error')).toBe(true);
    expect(tiles[1].className).toContain('text-destructive');
  });
});
