export type UploadStatus =
  | 'queued'
  | 'uploading'
  | 'complete'
  | 'error'
  | 'interrupted'
  | 'canceled';

export interface UploadItem {
  id: string;
  session_id: string | null;
  fileName: string;
  fileSize: number;
  /** `File.lastModified`: tells an edited file from the one first picked. Absent on rows saved before it existed. */
  fileModified?: number;
  mimeType: string;
  workspace_id: string;
  folder_id: string | null;
  /** Set when this upload replaces an existing file's contents (new version). */
  file_id?: string | null;
  /**
   * Group this upload was started from, if any. A group is a flat collection
   * rather than a real folder, so the file still lands in `folder_id`; this is
   * what lets the runner enrol it into the group once it completes, so it shows
   * up in the view the user actually dropped it on.
   */
  group_id?: string | null;
  /**
   * Folder path inside a folder upload ("Photos/2024"), only for showing the
   * queue as a tree. Absent for loose files and for rows saved before it existed.
   */
  relativePath?: string;
  /**
   * Names a one-request upload (a UUID) on every try, so that repeating one
   * whose answer got lost cannot store the file twice. Here as long as a try
   * may have got through unheard; see uploadInOne in upload-runner.ts.
   */
  idempotency_key?: string;
  /**
   * The server said the workspace makes a share link for each uploaded file
   * (workspace_settings.auto_share_link) and this uploader may make one. The
   * runner asks the share door for the link once the file lands; see
   * lib/auto-share.ts. Absent on rows saved before it existed.
   */
  auto_share?: boolean;
  /** The expiry, in days, the server said the automatic link should get. */
  auto_share_days?: number;
  status: UploadStatus;
  progress: number;        // 0..100
  bytesUploaded: number;
  part_size: number | null;
  total_parts: number | null;
  uploaded_parts: number[];
  speedBps?: number;       // current upload speed, bytes/sec (smoothed); transient
  fileId?: string;         // id of the created file, set once the upload completes
  error?: string;
}

export interface UploadInput {
  workspace_id: string;
  folder_id: string | null;
  /** Set to upload a new version of an existing file instead of creating one. */
  file_id?: string | null;
  /** Set when uploading from a group view, to enrol the result into that group. */
  group_id?: string | null;
}
