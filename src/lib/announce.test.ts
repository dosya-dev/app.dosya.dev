import { afterEach, describe, expect, it } from 'vitest';
import { announce, hasAnnouncer, REPEAT_WINDOW_MS, resetAnnouncements, subscribeAnnouncements } from './announce';

afterEach(() => resetAnnouncements());

describe('announce', () => {
  it('sends to the polite region by default and to the assertive one on request', () => {
    const heard: [string, string][] = [];
    const off = subscribeAnnouncements((m, p) => heard.push([m, p]));
    announce('3 uploaded', 'polite', 0);
    announce('Upload failed', 'assertive', 0);
    announce('  Saved  ', undefined, 0);
    off();
    expect(heard).toEqual([['3 uploaded', 'polite'], ['Upload failed', 'assertive'], ['Saved', 'polite']]);
  });

  it('does not repeat a message in the same region inside the window, but does after it', () => {
    const heard: string[] = [];
    const off = subscribeAnnouncements((m) => heard.push(m));
    announce('Saved', 'polite', 0);
    announce('Saved', 'polite', 100);
    announce('Saved', 'assertive', 100);
    announce('Saved', 'polite', REPEAT_WINDOW_MS + 1);
    off();
    expect(heard).toEqual(['Saved', 'Saved', 'Saved']);
  });

  it('ignores empty messages and knows whether anyone is listening', () => {
    expect(hasAnnouncer()).toBe(false);
    const heard: string[] = [];
    const off = subscribeAnnouncements((m) => heard.push(m));
    expect(hasAnnouncer()).toBe(true);
    announce('   ');
    off();
    expect(heard).toEqual([]);
    expect(hasAnnouncer()).toBe(false);
  });
});
