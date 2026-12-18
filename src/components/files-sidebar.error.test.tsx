import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { FilesSidebar } = await import('./files-sidebar');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
  try { localStorage.removeItem('dosya_fs_sidebar_collapsed'); } catch { /* none */ }
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  apiMock.mockReset();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const callsTo = (prefix: string) => apiMock.mock.calls.filter(([p]) => String(p).startsWith(prefix)).length;

async function render() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/files']}>
          <FilesSidebar onFilterChange={() => {}} onFavouriteClick={() => {}} onGroupClick={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

describe('FilesSidebar: failed favourites and groups', () => {
  it('shows a compact error for each, not the empty copy, and each Try again refetches only its own list', async () => {
    let fail = true;
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/favourites')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Favourites are down' }));
        return { ok: true, files: [{ file_id: 'f1', file_name: 'starred.pdf' }] };
      }
      if (path.startsWith('/api/groups')) {
        if (fail) throw new ApiError(500, JSON.stringify({ error: 'Groups are down' }));
        return { ok: true, groups: [{ id: 'g1', name: 'Clients', color: '#f00', folders: [], files: [] }] };
      }
      return { ok: true };
    });
    await render();
    const errors = container!.querySelectorAll('[data-testid="error-state"]');
    expect(errors.length).toBe(2);
    expect(container!.textContent).toContain('Favourites are down');
    expect(container!.textContent).toContain("Couldn't load your groups.");
    expect(container!.textContent).toContain('Groups are down');
    expect(container!.textContent).not.toContain('No favourites yet');
    expect(container!.textContent).not.toContain('No groups yet');

    fail = false;
    const favBefore = callsTo('/api/favourites');
    const groupsBefore = callsTo('/api/groups');
    const retries = () => [...container!.querySelectorAll('[data-testid="error-state"] button')] as HTMLButtonElement[];
    await act(async () => { retries()[0].click(); });
    await flush();
    expect(callsTo('/api/favourites')).toBe(favBefore + 1);
    expect(callsTo('/api/groups')).toBe(groupsBefore);
    expect(container!.textContent).toContain('starred.pdf');

    await act(async () => { retries()[0].click(); });
    await flush();
    expect(callsTo('/api/groups')).toBe(groupsBefore + 1);
    expect(container!.textContent).toContain('Clients');
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
  });

  it('empty sections start closed with a count of 0, and open to a one-line hint', async () => {
    // Option B of the 2026-12-18 sidebar redesign: no full empty state in
    // the rail; an empty section is one header row until it is opened.
    try {
      localStorage.removeItem('dosya_fs_section_favourites_open');
      localStorage.removeItem('dosya_fs_section_groups_open');
    } catch { /* none */ }
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/favourites')) return { ok: true, files: [] };
      if (path.startsWith('/api/groups')) return { ok: true, groups: [] };
      return { ok: true };
    });
    await render();
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    const favToggle = container!.querySelector('button[aria-controls="fs-section-favourites"]') as HTMLButtonElement;
    const groupsToggle = container!.querySelector('button[aria-controls="fs-section-groups"]') as HTMLButtonElement;
    expect(favToggle.getAttribute('aria-expanded')).toBe('false');
    expect(groupsToggle.getAttribute('aria-expanded')).toBe('false');
    expect(favToggle.textContent).toContain('0');
    expect(container!.textContent).not.toContain('No favourites yet');
    expect(container!.textContent).not.toContain('Star a file');

    await act(async () => { favToggle.click(); });
    expect(favToggle.getAttribute('aria-expanded')).toBe('true');
    expect(container!.querySelector('#fs-section-favourites')!.textContent).toContain('Star a file');
    // The choice is the person's and outlives the page.
    expect(localStorage.getItem('dosya_fs_section_favourites_open')).toBe('1');
    // New group stays one click away while the section is shut.
    expect(container!.querySelector('button[aria-label="New group"]')).not.toBeNull();
  });
});
