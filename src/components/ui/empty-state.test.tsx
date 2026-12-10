import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { FolderOpen } from 'lucide-react';
import { EmptyState } from './empty-state';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('EmptyState', () => {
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

  const state = () => container!.querySelector('[data-testid="empty-state"]')!;

  it('renders the title and description', () => {
    render(<EmptyState icon={FolderOpen} title="This folder is empty" description="Drop files here to get started." />);
    expect(container!.textContent).toContain('This folder is empty');
    expect(container!.textContent).toContain('Drop files here to get started.');
  });

  it('renders actions when given them', () => {
    render(<EmptyState icon={FolderOpen} title="Empty" actions={<button>Upload</button>} />);
    expect(container!.querySelector('[data-testid="empty-state-actions"]')).not.toBeNull();
  });

  it('renders no action row when given none', () => {
    render(<EmptyState icon={FolderOpen} title="Empty" />);
    expect(container!.querySelector('[data-testid="empty-state-actions"]')).toBeNull();
  });

  it('defaults to the full size: an h2 and the big picture', () => {
    render(<EmptyState icon={FolderOpen} title="This folder is empty" />);
    expect(state().getAttribute('data-size')).toBe('full');
    expect(container!.querySelector('h2')!.textContent).toBe('This folder is empty');
    expect(container!.querySelector('[data-testid="empty-state-art"]')!.getAttribute('data-size')).toBe('full');
  });

  it('compact puts the small picture above an h3', () => {
    render(<EmptyState size="compact" icon={FolderOpen} title="Nothing yet" cards="rows" />);
    expect(state().getAttribute('data-size')).toBe('compact');
    const art = container!.querySelector('[data-testid="empty-state-art"]')!;
    expect(art.getAttribute('data-size')).toBe('compact');
    expect(art.getAttribute('data-cards')).toBe('rows');
    expect(container!.querySelector('h3')!.textContent).toBe('Nothing yet');
  });

  it('inline is a row card with a small tile and no picture panel', () => {
    render(<EmptyState size="inline" icon={FolderOpen} title="No groups yet" />);
    expect(state().getAttribute('data-size')).toBe('inline');
    expect(container!.querySelector('[data-testid="empty-state-tile"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="empty-state-art"]')).toBeNull();
  });

  it('honours an explicit heading level', () => {
    render(<EmptyState icon={FolderOpen} title="Empty" headingLevel={3} />);
    expect(container!.querySelector('h2')).toBeNull();
    expect(container!.querySelector('h3')!.textContent).toBe('Empty');
  });

  it('never shows the error badge on an empty state', () => {
    for (const size of ['full', 'compact', 'inline'] as const) {
      render(<EmptyState size={size} icon={FolderOpen} title="Empty" />);
      expect(container!.querySelector('[data-testid="empty-state-error-badge"]')).toBeNull();
      act(() => root!.unmount()); container!.remove(); root = null; container = null;
    }
  });

  it('hides the picture and the tile from screen readers', () => {
    render(<EmptyState icon={FolderOpen} title="Empty" />);
    expect(container!.querySelector('[data-testid="empty-state-art"]')!.getAttribute('aria-hidden')).toBe('true');
    act(() => root!.unmount()); container!.remove();
    render(<EmptyState size="inline" icon={FolderOpen} title="Empty" />);
    expect(container!.querySelector('[data-testid="empty-state-tile"]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws primary as a filled pill button and secondary as an outline pill', () => {
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    render(
      <EmptyState
        icon={FolderOpen}
        title="Empty"
        primary={{ label: 'Upload files', onClick: onPrimary, testId: 'p' }}
        secondary={{ label: 'New folder', onClick: onSecondary, testId: 's' }}
      />,
    );
    const p = container!.querySelector<HTMLButtonElement>('[data-testid="p"]')!;
    const s = container!.querySelector<HTMLButtonElement>('[data-testid="s"]')!;
    expect(p.tagName).toBe('BUTTON');
    expect(p.type).toBe('button');
    expect(p.className).toContain('rounded-full');
    expect(p.className).toContain('bg-primary');
    expect(s.className).toContain('rounded-full');
    expect(s.className).not.toContain('bg-primary ');
    act(() => { p.click(); s.click(); });
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });

  it('renders an action with `to` as a link', () => {
    render(
      <MemoryRouter>
        <EmptyState icon={FolderOpen} title="Empty" primary={{ label: 'Upload files', to: '/uploads' }} />
      </MemoryRouter>,
    );
    const a = container!.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('/uploads');
    expect(a.textContent).toBe('Upload files');
  });

  it('keeps the old actions prop next to primary and secondary', () => {
    render(<EmptyState icon={FolderOpen} title="Empty" primary={{ label: 'One' }} actions={<button>Two</button>} />);
    const row = container!.querySelector('[data-testid="empty-state-actions"]')!;
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['One', 'Two']);
  });
});
