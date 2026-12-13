import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EmptyTrashDialog, type EmptyTrashState } from './empty-trash-dialog';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('EmptyTrashDialog', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  const ready = (files: number, folders = 0): EmptyTrashState => ({
    phase: 'ready',
    contents: {
      fileIds: Array.from({ length: files }, (_, i) => `f${i}`),
      folderIds: Array.from({ length: folders }, (_, i) => `d${i}`),
      skipped: 0,
    },
  });

  function render(state: EmptyTrashState | null, over: Partial<Parameters<typeof EmptyTrashDialog>[0]> = {}) {
    // The spies keep their mock type: spreading `over` into one object would
    // widen them to the plain prop signatures and hide `.mock`.
    const spies = { onClose: vi.fn(), onRetry: vi.fn(), onConfirm: vi.fn() };
    const props = { state, workspaceName: 'Acme Studio', ...spies, ...over, ...spies };
    if (!container) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    }
    act(() => { root!.render(<EmptyTrashDialog {...props} />); });
    return spies;
  }

  const dialog = () => document.body.querySelector<HTMLElement>('[data-slot="dialog-content"]');
  const input = () => dialog()!.querySelector<HTMLInputElement>('input')!;
  const confirmButton = () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent?.includes('Empty trash'))!;
  const type = (value: string) => act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('renders nothing while closed', () => {
    render(null);
    expect(dialog()).toBeNull();
  });

  it('asks "Are you sure?" and says how many items go, for good', () => {
    render(ready(41, 2));
    expect(dialog()!.textContent).toContain('Are you sure?');
    expect(dialog()!.textContent).toContain('43 items will be removed from storage. This cannot be undone.');
    expect(dialog()!.textContent).toContain('Type Acme Studio to confirm.');
  });

  it('keeps the button off until the workspace name is typed exactly', () => {
    const props = render(ready(3));
    expect(confirmButton().disabled).toBe(true);
    type('acme studio');
    expect(confirmButton().disabled).toBe(true);
    act(() => confirmButton().click());
    expect(props.onConfirm).not.toHaveBeenCalled();
    type('Acme Studio');
    expect(confirmButton().disabled).toBe(false);
    act(() => confirmButton().click());
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    expect(props.onConfirm.mock.calls[0][0].fileIds).toHaveLength(3);
  });

  it('Enter confirms only once the name matches', () => {
    const props = render(ready(1));
    const enter = () => act(() => { input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    type('Acme');
    enter();
    expect(props.onConfirm).not.toHaveBeenCalled();
    type('Acme Studio');
    enter();
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('while counting there is no box to type in and nothing to confirm', () => {
    render({ phase: 'counting' });
    expect(dialog()!.querySelector('input')).toBeNull();
    expect(confirmButton().disabled).toBe(true);
  });

  it('a failed count shows the reason and offers Try again instead of the delete button', () => {
    const props = render({ phase: 'error', message: 'We couldn\'t load the trash' });
    expect(dialog()!.textContent).toContain("We couldn't load the trash");
    expect([...dialog()!.querySelectorAll('button')].some((b) => b.textContent?.includes('Empty trash'))).toBe(false);
    const retry = [...dialog()!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    act(() => retry.click());
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('a trash that turned out empty cannot be confirmed', () => {
    render(ready(0));
    expect(dialog()!.querySelector('input')).toBeNull();
    expect(confirmButton().disabled).toBe(true);
  });

  it('reopening starts with an empty box', () => {
    render(ready(2));
    type('Acme Studio');
    expect(confirmButton().disabled).toBe(false);
    render(null);
    render(ready(2));
    expect(input().value).toBe('');
    expect(confirmButton().disabled).toBe(true);
  });

  it('with no workspace name known, nothing typed can confirm', () => {
    render(ready(2), { workspaceName: '' });
    type('');
    expect(confirmButton().disabled).toBe(true);
  });
});
