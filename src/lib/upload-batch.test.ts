import { describe, expect, it } from 'vitest';
import { createUploadBatchWatcher } from './upload-batch';
import type { UploadItem } from './upload-types';

const item = (id: string, status: UploadItem['status']) => ({ id, status }) as UploadItem;

describe('createUploadBatchWatcher', () => {
  it('reports a batch once, when its last upload settles', () => {
    const watch = createUploadBatchWatcher();
    expect(watch([item('a', 'uploading'), item('b', 'queued')])).toBeNull();
    expect(watch([item('a', 'complete'), item('b', 'uploading')])).toBeNull();
    expect(watch([item('a', 'complete'), item('b', 'error')])).toEqual({ uploaded: 1, failed: 1 });
    expect(watch([item('a', 'complete'), item('b', 'error')])).toBeNull();
  });

  it('counts only the files of this batch, not rows left from an earlier one', () => {
    const watch = createUploadBatchWatcher();
    expect(watch([item('old', 'complete'), item('old2', 'error')])).toBeNull();
    watch([item('old', 'complete'), item('old2', 'error'), item('n', 'uploading')]);
    expect(watch([item('old', 'complete'), item('old2', 'error'), item('n', 'complete')])).toEqual({ uploaded: 1, failed: 0 });
  });

  it('says nothing for a batch that was only canceled', () => {
    const watch = createUploadBatchWatcher();
    watch([item('a', 'uploading')]);
    expect(watch([item('a', 'canceled')])).toBeNull();
  });
});
