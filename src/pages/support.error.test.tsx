import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const fetchTickets = vi.fn();
vi.mock('@/api/support', async (orig) => ({
  ...(await orig<typeof import('@/api/support')>()),
  fetchTickets: (...a: unknown[]) => fetchTickets(...a),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { default: SupportPage } = await import('./support');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => { fetchTickets.mockReset(); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

describe('support tickets: a failed load', () => {
  it('shows the error, not "No open tickets", and Try again refetches', async () => {
    fetchTickets.mockRejectedValueOnce(new Error('offline'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter><SupportPage /></MemoryRouter>); });
    await flush();
    expect(container.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container.textContent).toContain('Could not load tickets');
    expect(container.textContent).not.toContain('No open tickets');

    fetchTickets.mockResolvedValueOnce({ tickets: [], counts: { open: 0, closed: 0 } });
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(fetchTickets).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container.textContent).toContain('No open tickets');
  });
});
