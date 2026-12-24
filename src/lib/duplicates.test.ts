import { describe, it, expect } from 'vitest';
import {
  allButNewest, deletionPlan, duplicatesQueryKey,
  fullySelectedGroups, selectedBytes, selectedIds, type DuplicateGroup,
} from './duplicates';

function group(hash: string, size: number, ids: string[]): DuplicateGroup {
  return {
    content_hash: hash,
    size_bytes: size,
    count: ids.length,
    wasted_bytes: (ids.length - 1) * size,
    // Server contract: files arrive newest-first (group.ts sorts created_at DESC).
    files: ids.map((id, i) => ({
      id, name: `${id}.bin`, folder_id: null, folder_path: null,
      created_at: 1000 - i, uploaded_by: 'u1', uploader_name: 'U',
      mime_type: 'application/octet-stream', extension: '.bin',
    })),
  };
}

describe('duplicates lib', () => {
  it('duplicatesQueryKey is rooted for workspace-wide invalidation', () => {
    expect(duplicatesQueryKey('ws1')).toEqual(['duplicates', 'ws1']);
  });

  it('allButNewest keeps index 0 of every group', () => {
    const groups = [group('h1', 10, ['n1', 'o1', 'o2']), group('h2', 5, ['n2', 'o3'])];
    expect(allButNewest(groups)).toEqual(['o1', 'o2', 'o3']);
  });

  it('fullySelectedGroups counts groups where every copy is selected', () => {
    const groups = [group('h1', 10, ['a', 'b']), group('h2', 5, ['c', 'd'])];
    expect(fullySelectedGroups(groups, new Set(['a', 'b', 'c']))).toBe(1);
    expect(fullySelectedGroups(groups, new Set(['a', 'c']))).toBe(0);
  });

  it('selectedBytes sums the group size for each selected copy', () => {
    const groups = [group('h1', 10, ['a', 'b']), group('h2', 5, ['c', 'd'])];
    expect(selectedBytes(groups, new Set(['a', 'c', 'd']))).toBe(20);
  });

  it('selectedIds leaves out a selected file that is no longer in the list', () => {
    const groups = [group('h1', 10, ['a', 'b']), group('h2', 5, ['c', 'd'])];
    expect(selectedIds(groups, new Set(['d', 'gone', 'b']))).toEqual(['b', 'd']);
    expect(selectedIds([], new Set(['b']))).toEqual([]);
    expect(selectedIds(groups, new Set())).toEqual([]);
  });

  it('deletionPlan stays the same while the same copies go and the same files keep one', () => {
    const selected = new Set(['b', 'c', 'gone']);
    const before = deletionPlan([group('h1', 10, ['a', 'b']), group('h2', 5, ['c', 'd'])], selected);
    // Another order, a new copy at the top, and a group nobody selected from.
    expect(deletionPlan([group('h3', 9, ['x', 'y']), group('h2', 5, ['e', 'd', 'c']), group('h1', 10, ['b', 'a'])], selected)).toBe(before);
  });

  it('deletionPlan changes when a copy leaves, comes back, changes its content, or becomes the last one', () => {
    const selected = new Set(['b', 'c']);
    const before = deletionPlan([group('h1', 10, ['a', 'b', 'c'])], selected);
    expect(deletionPlan([group('h1', 10, ['a', 'b'])], selected)).not.toBe(before);
    expect(deletionPlan([group('h1', 10, ['b', 'c'])], selected)).not.toBe(before);
    expect(deletionPlan([group('h9', 10, ['a', 'b', 'c'])], selected)).not.toBe(before);
    expect(deletionPlan([], selected)).not.toBe(before);
  });
});
