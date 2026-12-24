// Auto share links (workspace_settings.auto_share_link) for web uploads.
//
// Upload init, and the door that takes a small file in one request, answer
// `auto_share_link: true` when the workspace makes a share link for each
// uploaded file and this uploader may make one. Once such a file lands, the
// runner asks the ordinary share door - POST /api/files/:id/share
// with an empty body, the same door a manual share uses - so every share rule
// (permission, confinement, hidden and lock state, disable_share_links,
// force_share_password, the workspace default expiry and expiry ceiling, the
// free-plan cap) is judged in one place on the server. See the API's
// lib/share/auto-share.ts for why the link is not made inside the upload
// completion routes.
//
// One toast per batch, not per file: results are collected while uploads are
// still running and summarised once the queue is quiet.

import { api, apiErrorBody } from '@/api/client';
import { takeTurns } from '@/lib/bulk-run';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

export type AutoShareResult =
  | { kind: 'created'; url: string; fileName: string }
  /** The workspace forces a password on every link, so none was made. */
  | { kind: 'password_required' }
  /** A refusal worth telling the uploader about, in the server's words. */
  | { kind: 'refused'; message: string }
  /** No link, and nothing to say (no permission, sharing off, a network blip). */
  | { kind: 'skipped' };

/** Refusals whose server sentence the uploader should see. Everything else is skipped quietly. */
const SHOWN_REFUSALS = new Set(['share_free_link_limit']);

// Small files can land faster than the API takes these requests.
const inTurn = takeTurns();

export async function requestAutoShareLink(fileId: string, fileName: string, expiresInDays?: number): Promise<AutoShareResult> {
  try {
    // The expiry the server chose (the workspace default, else 7 days, like
    // the Share dialog's pre-fill); everything else is the server's default
    // for a share that names nothing (no password, public).
    const body = typeof expiresInDays === 'number' && expiresInDays > 0 ? { expires_in_days: expiresInDays } : {};
    const data = await inTurn(() => api<{ ok: boolean; link?: { url: string } }>(
      `/api/files/${encodeURIComponent(fileId)}/share`,
      { method: 'POST', body: JSON.stringify(body) },
    ));
    if (data.ok && data.link?.url) return { kind: 'created', url: data.link.url, fileName };
    return { kind: 'skipped' };
  } catch (err) {
    const body = apiErrorBody(err);
    const code = typeof body?.code === 'string' ? body.code : null;
    if (code === 'share_password_required') return { kind: 'password_required' };
    if (code && SHOWN_REFUSALS.has(code) && typeof body?.error === 'string') {
      return { kind: 'refused', message: body.error };
    }
    return { kind: 'skipped' };
  }
}

export type AutoShareToast =
  | { kind: 'success'; title: string; description: string; action: { label: string; copy: string } | { label: string; openShared: true } }
  | { kind: 'info'; title: string; description: string };

/**
 * The toasts one finished batch raises. Pure, so the copy rules are testable:
 *
 *   - one link: "Share link created", the file's name, and Copy link;
 *   - several: "N share links created" and View in Shared - never N toasts;
 *   - a forced password: one note that no link was made and why;
 *   - a shown refusal (the free-plan cap): its sentence, once.
 */
export function autoShareToasts(results: AutoShareResult[]): AutoShareToast[] {
  const out: AutoShareToast[] = [];
  const created = results.filter((r): r is Extract<AutoShareResult, { kind: 'created' }> => r.kind === 'created');
  if (created.length === 1) {
    out.push({
      kind: 'success',
      title: t('sharing.label.shareLinkCreated'),
      description: created[0].fileName,
      action: { label: t('common.action.copyLink'), copy: created[0].url },
    });
  } else if (created.length > 1) {
    out.push({
      kind: 'success',
      title: t('common.feedback.autoShareLinksCreated', { count: created.length }),
      description: '',
      action: { label: t('common.action.viewInShared'), openShared: true },
    });
  }
  if (results.some((r) => r.kind === 'password_required')) {
    out.push({ kind: 'info', title: t('common.error.passwordRequired'), description: t('common.description.autoShareNeedsAPassword') });
  }
  const refused = results.find((r): r is Extract<AutoShareResult, { kind: 'refused' }> => r.kind === 'refused');
  if (refused) out.push({ kind: 'info', title: t('common.label.notice'), description: refused.message });
  return out;
}

function raise(spec: AutoShareToast): void {
  if (spec.kind === 'info') {
    toast.info(spec.title, spec.description);
    return;
  }
  const { action } = spec;
  const onClick = 'copy' in action
    ? () => {
      navigator.clipboard.writeText(action.copy).then(
        () => toast.success(t('common.feedback.linkCopied'), action.copy),
        () => toast.error(t('teams.error.theLinkCouldNotBeCopied')),
      );
    }
    // Loaded on click: the router imports the pages, and a page imports the
    // upload runner that imports this module.
    : () => { void import('@/router').then((m) => m.router.navigate('/shared')); };
  toast.success(spec.title, spec.description, { action: { label: action.label, onClick } });
}

/**
 * Collects results while a batch is running and raises its toasts once the
 * queue is quiet: no share request in flight and `isBusy()` (uploads still
 * queued or running) false. Checked again `settleMs` after each result, so a
 * file finishing just after another does not split the summary.
 */
export function createAutoShareBatcher(deps: {
  isBusy: () => boolean;
  request?: (fileId: string, fileName: string, expiresInDays?: number) => Promise<AutoShareResult>;
  emit?: (spec: AutoShareToast) => void;
  settleMs?: number;
}) {
  const request = deps.request ?? requestAutoShareLink;
  const emit = deps.emit ?? raise;
  const settleMs = deps.settleMs ?? 600;
  let results: AutoShareResult[] = [];
  let inFlight = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    if (inFlight > 0) return; // the last request to settle schedules again
    if (deps.isBusy()) { schedule(); return; }
    const batch = results;
    results = [];
    for (const spec of autoShareToasts(batch)) emit(spec);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, settleMs);
  };

  return {
    /** Ask for a link for one landed file. Never throws. */
    async add(fileId: string, fileName: string, expiresInDays?: number): Promise<void> {
      inFlight++;
      try {
        results.push(await request(fileId, fileName, expiresInDays));
      } catch {
        results.push({ kind: 'skipped' });
      } finally {
        inFlight--;
        schedule();
      }
    },
  };
}
