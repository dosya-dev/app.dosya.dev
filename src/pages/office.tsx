import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { api, apiErrorMessage } from '@/api/client';
import { isFileIdShape } from '@/lib/file-url';
import { useT } from '@/lib/i18n';
import { officeSite, postToHost, type LaunchResponse } from '@/lib/office-launch';

/**
 * /office/:fileId - opens a file in Microsoft 365 for the web.
 *
 * Asks the API for a WOPI access token (POST /api/files/:id/wopi-launch),
 * then form-POSTs it to the host page at office.dosya.dev, which frames Word,
 * Excel or PowerPoint. A form POST, not a link, so the token never sits in a
 * URL or in history. Office also sends people back here: this route is
 * CheckFileInfo's HostEditUrl/HostViewUrl, with `?action=edit|view` and any
 * wd* parameters Office added, which are passed through to the host page.
 */

export default function OfficePage() {
  const t = useT();
  const { fileId } = useParams();
  const [search] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const action = search.get('action') === 'view' ? 'view' : 'edit';
    // The id comes from the URL, so anyone can link here with any value: only
    // an id-shaped one is sent, and encoded, so it stays one path segment
    // (bounty report 2026-12-19, ct_mzNt).
    if (!isFileIdShape(fileId)) {
      setError(t('common.tooltip.pageNotFound'));
      return;
    }
    api<LaunchResponse>(`/api/files/${encodeURIComponent(fileId)}/wopi-launch`, { method: 'POST', body: JSON.stringify({ action, site: officeSite() }) })
      .then((res) => {
        if (!cancelled) postToHost(res, search).submit();
      })
      .catch((e) => {
        if (!cancelled) setError(apiErrorMessage(e));
      });
    return () => {
      cancelled = true;
    };
    // `search` is read once per attempt; Office's wd* params do not change in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, attempt]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-muted/30 p-6">
      <h1 className="sr-only">{t('common.heading.editor')}</h1>
      {error ? (
        <div role="alert" className="bg-background border rounded-xl p-8 text-center max-w-sm">
          <p className="text-sm text-muted-foreground mb-4">{error}</p>
          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAttempt((a) => a + 1);
              }}
              className="px-4 py-2 rounded-lg bg-foreground text-background text-sm font-semibold hover:opacity-90"
            >
              {t('common.action.tryAgain')}
            </button>
            <Link to="/files" className="text-sm text-muted-foreground hover:text-foreground">
              {t('common.back')}
            </Link>
          </div>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
          <Loader2 className="size-4 animate-spin" /> {t('common.status.opening')}
        </p>
      )}
    </main>
  );
}
