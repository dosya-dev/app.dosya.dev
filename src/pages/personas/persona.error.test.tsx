import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

// The fake host, with a photo listing this file can make fail.
const photoRows = vi.fn();
vi.mock('@/lib/personas-device/engine-host', async () => {
  const fake = await import('@/lib/personas-device/__fixtures__/fake-host');
  return { ...fake, personasPhotoRows: (ws: string) => photoRows(ws) };
});
vi.mock('@/components/file-viewer', () => ({ FileViewer: () => null }));

const { fakeHost, card, photoRow } = await import('@/lib/personas-device/__fixtures__/fake-host');
const { PersonaView } = await import('./persona');
type Engine = import('@dosya-dev/personas-engine').PersonasEngine;

const BOX = { x: 0.2, y: 0.2, w: 0.3, h: 0.3 };
const OCT = Date.UTC(2026, 9, 15, 12) / 1000;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  fakeHost.reset();
  fakeHost.engine.personas = [card('p1', 'Emma', { photo_count: 1 })];
  fakeHost.engine.photos.set('p1', [{ file_id: 'a', face_id: 'fa', box: BOX }]);
  photoRows.mockReset();
  photoRows.mockResolvedValue(new Map([['a', photoRow('a', { name: 'IMG_a.jpg', taken_at: OCT })]]));
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  document.body.innerHTML = '';
});

const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); };
const text = () => document.body.textContent ?? '';
const tryAgain = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'));

async function mount(pid = 'p1') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[`/personas/${pid}`]}>
        <Routes>
          <Route path="/personas/:personaId" element={<PersonaView wsId="ws1" personaId={pid} engine={fakeHost.engine as unknown as Engine} />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await flush();
}

describe('PersonaView: failed loads', () => {
  it('a failed photo listing shows the error with Try again, not "No photos", and Try again refetches', async () => {
    photoRows.mockRejectedValueOnce(new Error('offline'));
    await mount();
    expect(document.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(text()).not.toContain('No photos of this person to show.');

    await act(async () => { tryAgain()!.click(); });
    await flush();
    expect(photoRows).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(document.querySelectorAll('[aria-label="Photo options"]')).toHaveLength(1);
  });

  it('an engine failure other than not_found shows the error with Try again, not "no longer here", and Try again reads again', async () => {
    const real = fakeHost.engine.personaPhotos.getMockImplementation()!;
    fakeHost.engine.personaPhotos.mockImplementationOnce(() => { throw new Error('storage broke'); });
    await mount();
    expect(document.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(text()).not.toContain('This persona is no longer here.');

    fakeHost.engine.personaPhotos.mockImplementation(real);
    await act(async () => { tryAgain()!.click(); });
    await flush();
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(document.querySelector('h1')!.textContent).toBe('Emma');
  });

  it('not_found keeps "no longer here", without Try again', async () => {
    await mount('nobody');
    expect(text()).toContain('This persona is no longer here.');
    expect(document.querySelector('[data-testid="error-state"]')).toBeNull();
  });
});
