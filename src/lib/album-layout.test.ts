import { describe, it, expect } from 'vitest';
import { ALBUM_LAYOUTS, layoutOf, storyDayKey } from './album-layout';

describe('album-layout', () => {
  it('lists the four layouts', () => {
    expect(ALBUM_LAYOUTS).toEqual(['gallery', 'trip', 'story', 'board']);
  });
  it('layoutOf falls back to gallery for missing or unknown values', () => {
    expect(layoutOf({})).toBe('gallery');
    expect(layoutOf({ layout: null })).toBe('gallery');
    expect(layoutOf({ layout: 'x' })).toBe('gallery');
    expect(layoutOf({ layout: 'board' })).toBe('board');
    expect(layoutOf({ layout: 'trip' })).toBe('trip');
  });
  it('storyDayKey is the UTC date of a unix-seconds timestamp', () => {
    expect(storyDayKey(0)).toBe('1970-01-01');
    expect(storyDayKey(1700000000)).toBe('2023-11-14');
    expect(storyDayKey(86399)).toBe('1970-01-01');
    expect(storyDayKey(86400)).toBe('1970-01-02');
  });
});
