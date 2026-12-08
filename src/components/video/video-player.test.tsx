import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DosyaVideoProps } from '@dosya-dev/video-player/react';
import type { FileItem } from '@/lib/file-types';

// The real player is covered in packages/video-player and file-viewer.test.tsx;
// here a stub records what the web app hands it. useSidecarCaptions stays real.
const seen: DosyaVideoProps[] = [];
vi.mock('@dosya-dev/video-player/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dosya-dev/video-player/react')>();
  return {
    ...actual,
    DosyaVideo: (props: DosyaVideoProps) => { seen.push(props); return null; },
  };
});

const { VideoPlayer } = await import('./video-player');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, name: string): FileItem => ({ id, name, size_bytes: 100 } as FileItem);
const video = row('v1', 'Trip.mp4');
const last = () => seen[seen.length - 1];

let container: HTMLElement;
let root: Root;
let reduced = false;
let urls = 0;
const fetchMock = vi.fn();

beforeEach(() => {
  seen.length = 0;
  urls = 0;
  reduced = false;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
  if (!('createObjectURL' in URL)) Object.assign(URL, { createObjectURL: () => '', revokeObjectURL: () => {} });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:app/${++urls}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(files: FileItem[]) {
  await act(async () => {
    root.render(createElement(VideoPlayer, { file: video, files, stableRawUrl: 'https://api.test/raw', downloadUrl: 'https://api.test/dl' }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('VideoPlayer captions and autoplay', () => {
  it('autoplays normally, and not when reduced motion is asked for', async () => {
    await show([]);
    expect(last().autoplay).toBe(true);
    act(() => root.unmount());
    root = createRoot(container);
    reduced = true;
    await show([]);
    expect(last().autoplay).toBe(false);
  });

  it('finds the sibling .srt, reads it through the authenticated raw path, and passes a WebVTT track', async () => {
    fetchMock.mockResolvedValue(new Response('1\n00:00:01,000 --> 00:00:02,000\nHello\n'));
    await show([video, row('c1', 'Trip.srt'), row('x', 'Notes.txt')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/files\/c1\/raw$/);
    expect(init).toMatchObject({ credentials: 'include' });
    expect(last().tracks).toEqual([{ src: 'blob:app/1', kind: 'subtitles', label: 'Trip.srt' }]);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/vtt');
    // jsdom's Blob has no text(); read it the old way.
    const text = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(blob); });
    expect(text).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nHello\n');
  });

  it('puts the UI language first among language-tagged files, and revokes the URLs on close', async () => {
    fetchMock.mockImplementation(async () => new Response('WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n'));
    await show([video, row('de', 'Trip.de.vtt'), row('en', 'Trip.en.vtt')]);
    // The test runs in English.
    expect(last().tracks!.map((t) => t.srclang)).toEqual(['en', 'de']);
    expect(last().tracks![0].label).toBe('English');
    act(() => root.render(createElement('div')));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:app/1');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:app/2');
  });

  it('fetches nothing and passes no tracks when there is no caption file', async () => {
    await show([video, row('o', 'Other.vtt')]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(last().tracks).toEqual([]);
  });

  it('labels the CC toggle in the UI language', async () => {
    await show([]);
    expect(last().labels).toMatchObject({ captions: 'Captions' });
  });
});
