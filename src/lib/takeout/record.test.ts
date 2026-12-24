import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPlan, type PlanItem } from './plan';
import { browserStorage, destinationsOnRecord, dropStaleRecords, ImportRecord, KEEP_DAYS, resumeKey } from './record';

/** What an import leaves in the browser's storage, and how it goes away. The import itself: import-again.test.ts. */
const DAY = 24 * 60 * 60 * 1000;
const dated = (daysAgo: number) => JSON.stringify({ at: Date.now() - daysAgo * DAY, done: {}, zips: [] });
const FROM_BEFORE = JSON.stringify(['takeout-20261101T122519Z-1-001.zip|123|Takeout/Drive/a.txt']);

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T09:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

describe('records nobody comes back to', () => {
  const later = (days: number) => { vi.setSystemTime(Date.now() + days * DAY); dropStaleRecords(); };

  it(`go when the app is opened ${KEEP_DAYS} days after the last import, and nothing else does`, () => {
    localStorage.setItem(resumeKey('w1', null), dated(KEEP_DAYS + 1));
    localStorage.setItem(resumeKey('w1', 'fld_1'), dated(KEEP_DAYS - 1));
    localStorage.setItem('dosya.theme', 'dark');
    dropStaleRecords();
    expect(Object.keys(localStorage).sort()).toEqual([resumeKey('w1', 'fld_1'), 'dosya.theme'].sort());
  });

  it('go as well when they are from before records had a date, the same time after they were first seen', () => {
    localStorage.setItem(resumeKey('w1', null), FROM_BEFORE);
    dropStaleRecords();
    later(KEEP_DAYS - 1);
    expect(localStorage.getItem(resumeKey('w1', null))).toBe(FROM_BEFORE);
    later(2);
    expect(localStorage.getItem(resumeKey('w1', null))).toBeNull();
    // Nothing of it is left behind.
    later(0);
    expect(localStorage).toHaveLength(0);
  });

  it('do not trouble a browser that keeps nothing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    localStorage[resumeKey('w1', null)] = FROM_BEFORE;
    expect(dropStaleRecords).not.toThrow();
  });
});

describe('the destinations with a record', () => {
  it('are those of this workspace only', () => {
    localStorage.setItem(resumeKey('w1', null), dated(0));
    localStorage.setItem(resumeKey('w1', 'fld_1'), FROM_BEFORE);
    localStorage.setItem(resumeKey('w10', 'fld_2'), dated(0));
    expect(destinationsOnRecord('w1').sort()).toEqual(['fld_1', null].sort());
    expect(destinationsOnRecord('w2')).toEqual([]);
  });
});

describe('two tabs that import into one folder', () => {
  const key = resumeKey('w1', null);
  const record = () => new ImportRecord(localStorage, key);
  const file = (name: string): PlanItem => buildPlan([{ file: { name: 'a.zip', size: 1 } as File, entries: [
    { name: `Takeout/Drive/${name}`, isDir: false, size: 1, storedSize: 1, method: 0, localHeaderOffset: 0, crc32: 7, encrypted: false, mtime: null },
  ] }]).items[0];

  it.each([
    ['has written', true],
    ['has not written yet', false],
  ])('both count, when the first ends and the second %s', (_, wrote) => {
    const first = record();
    first.begin(['one.zip']);
    first.add(file('1.txt'), 'fld_1');
    first.save();
    const second = record();
    second.begin(['two.zip']);
    if (wrote) second.save();
    first.finish(['one.zip']);
    // The second one is still at it, and what it did counts if it stops here.
    second.add(file('2.txt'), 'fld_1');
    second.save();
    expect(record().zips).toEqual(['one.zip']);
    expect(record().has(file('2.txt'))).toBe(true);
    second.finish(['two.zip']);
    const after = record();
    expect([file('1.txt'), file('2.txt')].map((item) => after.has(item))).toEqual([true, true]);
    expect(after.zips.sort()).toEqual(['one.zip', 'two.zip']);
  });

  it('do not mix up the folders they put files into', async () => {
    const first = record();
    first.add(file('1.txt'), 'fld_gone');
    const second = record();
    second.add(file('2.txt'), 'fld_new');
    first.save();
    second.save();
    first.save();
    const next = record();
    const items = [file('1.txt'), file('2.txt')];
    expect(await next.dropDeleted(items, async (id) => id === 'fld_gone')).toEqual([items[0]]);
    expect(items.map((i) => next.has(i))).toEqual([false, true]);
  });
});

describe('a browser that has no room', () => {
  const key = resumeKey('w1', null);

  it('keeps the record in the tab, until there is room again', () => {
    localStorage.setItem(key, 'older');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    browserStorage.setItem(key, 'newer');
    expect(browserStorage.getItem(key)).toBe('newer');
    expect(destinationsOnRecord('w1')).toEqual([null]);
    full.mockRestore();
    browserStorage.setItem(key, 'newest');
    expect(localStorage.getItem(key)).toBe('newest');
    expect(browserStorage.getItem(key)).toBe('newest');
  });

  it('forgets it in both places', () => {
    localStorage.setItem(key, 'older');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    browserStorage.setItem(key, 'newer');
    full.mockRestore();
    browserStorage.removeItem(key);
    expect(browserStorage.getItem(key)).toBeNull();
    expect(destinationsOnRecord('w1')).toEqual([]);
  });
});
