// The now-playing equaliser beside Music in the sidebar: bouncing bars while a
// song plays, still muted bars while it is paused, nothing when no song is
// loaded. The motion is CSS (index.css), gated on prefers-reduced-motion.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useMusicPlayer, type QueueTrack } from '@/stores/music-player';
import { NowPlayingBars } from './now-playing-bars';

const track = { fileId: 'f1', name: 'a.mp3', title: 'Neon Tunnels', artist: 'Kaya Rivers', durationMs: 252_000 } as unknown as QueueTrack;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let renders = 0;

beforeEach(() => {
  renders = 0;
  useMusicPlayer.setState({ queue: [], index: 0, playing: false, position: 0, duration: 0 });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<Profiler id="bars" onRender={() => { renders += 1; }}><NowPlayingBars /></Profiler>);
  });
}
const bars = () => container!.querySelector<HTMLElement>('[data-testid="now-playing-bars"]');

describe('NowPlayingBars', () => {
  it('shows nothing while no song is loaded', async () => {
    await mount();
    expect(bars()).toBeNull();
    expect(container!.textContent).toBe('');
  });

  it('shows three animated bars in the primary colour while playing, with hidden "Playing"', async () => {
    useMusicPlayer.setState({ queue: [track], index: 0, playing: true });
    await mount();
    expect(bars()!.dataset.state).toBe('playing');
    const lines = bars()!.querySelectorAll('.now-playing-bar');
    expect(lines).toHaveLength(3);
    lines.forEach((l) => {
      expect(l.className).toContain('bg-primary-text');
      expect(l.className).toContain('w-0.5');
      expect(l.className).toContain('rounded-full');
    });
    // Decoration to assistive tech; the words carry the meaning.
    expect(lines[0].parentElement!.getAttribute('aria-hidden')).toBe('true');
    expect(bars()!.querySelector('.sr-only')!.textContent).toBe('Playing');
  });

  it('shows still, muted bars while paused, and says nothing', async () => {
    useMusicPlayer.setState({ queue: [track], index: 0, playing: false });
    await mount();
    expect(bars()!.dataset.state).toBe('paused');
    bars()!.querySelectorAll('.now-playing-bar').forEach((l) => {
      expect(l.className).toContain('bg-muted-foreground');
      expect(l.className).not.toContain('bg-primary-text');
    });
    expect(bars()!.querySelector('.sr-only')).toBeNull();
  });

  it('follows play, pause and clear', async () => {
    await mount();
    await act(async () => { useMusicPlayer.setState({ queue: [track], index: 0, playing: true }); });
    expect(bars()!.dataset.state).toBe('playing');
    await act(async () => { useMusicPlayer.setState({ playing: false }); });
    expect(bars()!.dataset.state).toBe('paused');
    await act(async () => { useMusicPlayer.setState({ queue: [], index: 0, playing: false }); });
    expect(bars()).toBeNull();
  });

  it('does not re-render on position and duration updates', async () => {
    useMusicPlayer.setState({ queue: [track], index: 0, playing: true });
    await mount();
    const after = renders;
    await act(async () => {
      for (let i = 1; i <= 50; i++) useMusicPlayer.setState({ position: i, duration: 252 });
    });
    expect(renders).toBe(after);
  });

  it('bounces only under prefers-reduced-motion: no-preference, so reduced motion gets the static bars', () => {
    const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8');
    // The keyframes are used in exactly one rule, inside the no-preference block.
    const uses = css.split('\n').filter((l) => l.includes('now-playing-bounce') && !l.includes('@keyframes'));
    expect(uses).toHaveLength(1);
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'));
    expect(block.indexOf('now-playing-bounce')).toBeGreaterThan(-1);
    expect(block.indexOf('now-playing-bounce')).toBeLessThan(block.indexOf('}\n}'));
    expect(block).toMatch(/\.now-playing\[data-state="playing"\] \.now-playing-bar \{\s*animation: now-playing-bounce/);
    // Grows from the bottom, rests at mixed heights.
    expect(css).toMatch(/\.now-playing-bar \{ transform-origin: bottom; transform: scaleY\(var\(--np-rest\)\); \}/);
  });
});
