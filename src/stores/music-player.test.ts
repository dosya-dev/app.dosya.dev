import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const recordPlay = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock('@/lib/music-api', () => ({ recordPlay: (...args: unknown[]) => recordPlay(...args) }));

const { useMusicPlayer, musicAudioElement } = await import('./music-player');
const { useWorkspace } = await import('@/stores/workspace');
import type { QueueTrack } from './music-player';

const track = (n: number, over: Partial<QueueTrack> = {}): QueueTrack => ({
  fileId: `f${n}`, name: `song-${n}.mp3`, title: `Song ${n}`, artist: 'Artist', durationMs: 180_000, listId: null, ...over,
});
const tracks = (n: number) => Array.from({ length: n }, (_, i) => track(i + 1));

const playSpy = vi.fn(() => Promise.resolve());
const pauseSpy = vi.fn();

/** jsdom has no media pipeline: set what the element would report, then fire the event it would. */
function emit(type: string, currentTime?: number) {
  const el = musicAudioElement();
  if (!el) throw new Error('no audio element yet');
  if (currentTime !== undefined) Object.defineProperty(el, 'currentTime', { value: currentTime, writable: true, configurable: true });
  el.dispatchEvent(new Event(type));
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(playSpy);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pauseSpy);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  playSpy.mockClear(); pauseSpy.mockClear(); recordPlay.mockClear();
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
  useMusicPlayer.setState({ shuffle: false, repeat: 'off' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('music player store', () => {
  it('playQueue starts at index and plays', () => {
    useMusicPlayer.getState().playQueue(tracks(3), 1);
    const s = useMusicPlayer.getState();
    expect(s.index).toBe(1);
    expect(s.queue.map((t) => t.fileId)).toEqual(['f1', 'f2', 'f3']);
    expect(s.playing).toBe(true);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(musicAudioElement()!.src).toMatch(/\/api\/files\/f2\/raw$/);
    expect(s.duration).toBe(180);
  });

  it('prev restarts after 3s', () => {
    useMusicPlayer.getState().playQueue(tracks(3), 1);
    emit('timeupdate', 5);
    expect(useMusicPlayer.getState().position).toBe(5);
    useMusicPlayer.getState().prev();
    expect(useMusicPlayer.getState().index).toBe(1);
    expect(useMusicPlayer.getState().position).toBe(0);
    expect(musicAudioElement()!.currentTime).toBe(0);

    // Within the first 3 s, prev steps back a track.
    emit('timeupdate', 2);
    useMusicPlayer.getState().prev();
    expect(useMusicPlayer.getState().index).toBe(0);
    expect(musicAudioElement()!.src).toMatch(/\/f1\/raw$/);
  });

  it('next at end stops unless repeat all', () => {
    useMusicPlayer.getState().playQueue(tracks(2), 1);
    useMusicPlayer.getState().next();
    let s = useMusicPlayer.getState();
    expect(s.playing).toBe(false);
    expect(s.index).toBe(1);
    expect(pauseSpy).toHaveBeenCalled();

    useMusicPlayer.setState({ repeat: 'all' });
    useMusicPlayer.getState().playQueue(tracks(2), 1);
    useMusicPlayer.getState().next();
    s = useMusicPlayer.getState();
    expect(s.index).toBe(0);
    expect(s.playing).toBe(true);

    // The same holds when the track runs out on its own.
    useMusicPlayer.setState({ repeat: 'off' });
    useMusicPlayer.getState().playQueue(tracks(2), 1);
    emit('ended');
    expect(useMusicPlayer.getState().playing).toBe(false);
  });

  it('repeat one replays', () => {
    useMusicPlayer.getState().playQueue(tracks(3), 0);
    useMusicPlayer.setState({ repeat: 'one' });
    playSpy.mockClear();
    emit('timeupdate', 179);
    emit('ended');
    const s = useMusicPlayer.getState();
    expect(s.index).toBe(0);
    expect(s.playing).toBe(true);
    expect(s.position).toBe(0);
    expect(musicAudioElement()!.currentTime).toBe(0);
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it('cycleRepeat goes off, all, one, off', () => {
    const { cycleRepeat } = useMusicPlayer.getState();
    cycleRepeat(); expect(useMusicPlayer.getState().repeat).toBe('all');
    cycleRepeat(); expect(useMusicPlayer.getState().repeat).toBe('one');
    cycleRepeat(); expect(useMusicPlayer.getState().repeat).toBe('off');
  });

  it('shuffle keeps current first', () => {
    useMusicPlayer.setState({ shuffle: true });
    const list = tracks(8);
    useMusicPlayer.getState().playQueue(list, 5);
    let s = useMusicPlayer.getState();
    expect(s.index).toBe(0);
    expect(s.queue[0].fileId).toBe('f6');
    expect([...s.queue.map((t) => t.fileId)].sort()).toEqual(list.map((t) => t.fileId).sort());

    // One order per playQueue: wrapping round under repeat all keeps it.
    const order = s.queue.map((t) => t.fileId);
    useMusicPlayer.setState({ repeat: 'all' });
    for (let i = 0; i < 8; i++) useMusicPlayer.getState().next();
    expect(useMusicPlayer.getState().queue.map((t) => t.fileId)).toEqual(order);

    // Turning shuffle off goes back to the list order, still on the same track.
    const current = useMusicPlayer.getState().queue[useMusicPlayer.getState().index].fileId;
    useMusicPlayer.getState().toggleShuffle();
    s = useMusicPlayer.getState();
    expect(s.queue.map((t) => t.fileId)).toEqual(list.map((t) => t.fileId));
    expect(s.queue[s.index].fileId).toBe(current);

    // And on again mid-queue: the playing track moves to the front.
    useMusicPlayer.getState().toggleShuffle();
    s = useMusicPlayer.getState();
    expect(s.index).toBe(0);
    expect(s.queue[0].fileId).toBe(current);
  });

  it('recordPlay once per track after 30s', () => {
    vi.useFakeTimers();
    useMusicPlayer.getState().playQueue([track(1, { listId: 'l1' }), track(2), track(3, { durationMs: 12_000 })], 0);
    // Buffering before the first sound does not count.
    vi.advanceTimersByTime(45_000);
    expect(recordPlay).not.toHaveBeenCalled();
    emit('playing');
    vi.advanceTimersByTime(29_000);
    expect(recordPlay).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_500);
    expect(recordPlay).toHaveBeenCalledTimes(1);
    expect(recordPlay).toHaveBeenCalledWith('ws_1', 'f1', 'l1');
    vi.advanceTimersByTime(120_000);
    expect(recordPlay).toHaveBeenCalledTimes(1);

    // Paused time does not count, nor a stall mid-song.
    useMusicPlayer.getState().next();
    emit('playing');
    vi.advanceTimersByTime(15_000);
    emit('waiting');
    vi.advanceTimersByTime(30_000);
    emit('playing');
    vi.advanceTimersByTime(5_000);
    useMusicPlayer.getState().toggle();
    vi.advanceTimersByTime(60_000);
    expect(recordPlay).toHaveBeenCalledTimes(1);
    useMusicPlayer.getState().toggle();
    emit('playing');
    vi.advanceTimersByTime(10_000);
    expect(recordPlay).toHaveBeenCalledTimes(2);
    expect(recordPlay).toHaveBeenLastCalledWith('ws_1', 'f2', undefined);

    // A track shorter than 30 s counts when it reaches the end.
    useMusicPlayer.getState().next();
    emit('playing');
    vi.advanceTimersByTime(12_000);
    emit('ended');
    expect(recordPlay).toHaveBeenCalledTimes(3);
    expect(recordPlay).toHaveBeenLastCalledWith('ws_1', 'f3', undefined);
  });

  it('a long song dragged to its end does not count', () => {
    vi.useFakeTimers();
    useMusicPlayer.getState().playQueue(tracks(2), 0);
    emit('playing');
    vi.advanceTimersByTime(5_000);
    useMusicPlayer.getState().seek(179);
    emit('ended');
    expect(recordPlay).not.toHaveBeenCalled();
    expect(useMusicPlayer.getState().index).toBe(1);
  });

  it('a pause from outside the store (call, headset) stops the state and the clock', () => {
    vi.useFakeTimers();
    useMusicPlayer.getState().playQueue(tracks(2), 0);
    emit('playing');
    vi.advanceTimersByTime(10_000);
    emit('pause'); // jsdom's element reports paused, as the real one would here
    expect(useMusicPlayer.getState().playing).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(recordPlay).not.toHaveBeenCalled();
    // And a resume from outside picks it back up.
    emit('playing');
    expect(useMusicPlayer.getState().playing).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(recordPlay).toHaveBeenCalledTimes(1);
  });

  it('a stale pause from swapping the source is ignored', () => {
    useMusicPlayer.getState().playQueue(tracks(2), 0);
    const el = musicAudioElement()!;
    Object.defineProperty(el, 'paused', { value: false, configurable: true });
    el.dispatchEvent(new Event('pause'));
    expect(useMusicPlayer.getState().playing).toBe(true);
    delete (el as unknown as Record<string, unknown>).paused;
  });

  it('a song that fails to load skips to the next, and stops at the end', () => {
    useMusicPlayer.getState().playQueue(tracks(2), 0);
    emit('error');
    expect(useMusicPlayer.getState().index).toBe(1);
    expect(useMusicPlayer.getState().playing).toBe(true);
    emit('error');
    expect(useMusicPlayer.getState().index).toBe(1);
    expect(useMusicPlayer.getState().playing).toBe(false);
  });

  it('a refused play shows paused; an unsupported source skips', async () => {
    playSpy.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })));
    useMusicPlayer.getState().playQueue(tracks(3), 0);
    await Promise.resolve(); await Promise.resolve();
    expect(useMusicPlayer.getState().playing).toBe(false);
    expect(useMusicPlayer.getState().index).toBe(0);

    playSpy.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('no'), { name: 'NotSupportedError' })));
    useMusicPlayer.getState().playQueue(tracks(3), 0);
    await Promise.resolve(); await Promise.resolve();
    expect(useMusicPlayer.getState().index).toBe(1);
    expect(useMusicPlayer.getState().playing).toBe(true);
  });

  it('reports the position to the Media Session', () => {
    const setPositionState = vi.fn();
    const session = { metadata: null, playbackState: 'none', setActionHandler() {}, setPositionState };
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
    try {
      useMusicPlayer.getState().playQueue(tracks(1), 0);
      emit('playing');
      expect(session.playbackState).toBe('playing');
      emit('timeupdate', 42);
      expect(setPositionState).toHaveBeenLastCalledWith({ duration: 180, position: 42, playbackRate: 1 });
      emit('pause');
      expect(session.playbackState).toBe('paused');
    } finally {
      delete (navigator as unknown as Record<string, unknown>).mediaSession;
    }
  });

  it('workspace change clears queue', () => {
    useMusicPlayer.getState().playQueue(tracks(3), 0);
    expect(useMusicPlayer.getState().queue).toHaveLength(3);
    useWorkspace.setState({ activeId: 'ws_2' });
    const s = useMusicPlayer.getState();
    expect(s.queue).toEqual([]);
    expect(s.playing).toBe(false);
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('setVolume clamps and unmutes', () => {
    useMusicPlayer.getState().playQueue(tracks(1), 0);
    useMusicPlayer.getState().setVolume(1.7);
    expect(useMusicPlayer.getState().volume).toBe(1);
    useMusicPlayer.getState().toggleMute();
    expect(useMusicPlayer.getState().muted).toBe(true);
    expect(musicAudioElement()!.muted).toBe(true);
    useMusicPlayer.getState().setVolume(0.4);
    expect(useMusicPlayer.getState().muted).toBe(false);
    expect(musicAudioElement()!.volume).toBeCloseTo(0.4);
  });
});
