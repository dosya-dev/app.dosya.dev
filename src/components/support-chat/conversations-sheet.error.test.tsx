import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const fetchConversations = vi.fn();
vi.mock('@/api/support-chat', async (orig) => ({
  ...(await orig<typeof import('@/api/support-chat')>()),
  fetchConversations: (...a: unknown[]) => fetchConversations(...a),
}));

const { ConversationsSheet } = await import('./conversations-sheet');
const { useSupportChat } = await import('@/stores/support-chat');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => { fetchConversations.mockReset(); useSupportChat.getState().__reset(); });
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

describe('conversations sheet: a failed load', () => {
  it('shows the error, not "No conversations yet", and Try again refetches', async () => {
    fetchConversations.mockRejectedValueOnce(new Error('offline'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<ConversationsSheet onClose={() => {}} />); });
    await flush();
    expect(container.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(container.textContent).not.toContain('No conversations yet');

    fetchConversations.mockResolvedValueOnce([]);
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    await flush();
    expect(fetchConversations).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(container.textContent).toContain('No conversations yet');
  });
});
