import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/hooks/use-permissions', () => ({ usePermissions: () => ({ can: () => true, isResolved: true }) }));
vi.mock('@/hooks/use-integration-ctx', () => ({
  useIntegrationCtx: () => ({ workspaceId: 'ws_AbCdEfGhIjKlMnOpQrStU', workspaceName: 'Acme', email: 'me@example.com' }),
}));

const { default: S3Setup } = await import('./s3');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe('S3Setup - endpoints', () => {
  it('shows the path endpoint and the s3.dosya.dev host, with when to use the host', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MemoryRouter><S3Setup /></MemoryRouter>);
      await Promise.resolve();
    });
    const text = container.textContent ?? '';
    expect(text).toContain('https://api.dosya.dev/s3');
    expect(text).toContain('https://s3.dosya.dev');
    expect(text).toContain('Some backup tools, such as restic, Kopia and NAS backup apps, read the first part of the path as the bucket.');
    // Each endpoint sits in its own code block with a copy button, so the
    // host form can be copied on its own.
    const blocks = [...container.querySelectorAll('pre')].map((p) => p.textContent ?? '');
    expect(blocks).toContain('https://s3.dosya.dev');
  });
});
