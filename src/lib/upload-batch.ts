import type { UploadItem } from '@/lib/upload-types';

export interface UploadBatchResult { uploaded: number; failed: number }

const isActive = (i: UploadItem) => i.status === 'queued' || i.status === 'uploading';

/**
 * Watches the upload list and reports a batch once, when the last active
 * upload in it settles: how many of the files that were in flight finished
 * and how many failed. Rows restored from an earlier visit were never active
 * here, so they are never counted; a batch that was only canceled reports
 * nothing.
 */
export function createUploadBatchWatcher(): (items: UploadItem[]) => UploadBatchResult | null {
  let batch = new Set<string>();
  let wasActive = false;
  return (items) => {
    const active = items.filter(isActive);
    for (const i of active) batch.add(i.id);
    const nowActive = active.length > 0;
    let result: UploadBatchResult | null = null;
    if (wasActive && !nowActive && batch.size > 0) {
      const settled = items.filter((i) => batch.has(i.id));
      const uploaded = settled.filter((i) => i.status === 'complete').length;
      const failed = settled.filter((i) => i.status === 'error').length;
      if (uploaded + failed > 0) result = { uploaded, failed };
      batch = new Set();
    }
    wasActive = nowActive;
    return result;
  };
}
