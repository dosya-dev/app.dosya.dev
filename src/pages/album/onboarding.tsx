// Album's first-visit screen on web (canvas board OnbWeb): what Album is, how
// many photos are already in Files, and three ways to bring more in - the
// phone app, the Google Photos (Takeout) import, and an upload from this
// computer. "Show them in Album" (or "Continue" while there are no photos or
// the count is loading) and the close button all mark it seen for this
// workspace (layout.tsx owns the flag).
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Images, Smartphone, Upload, X, ArrowRight } from 'lucide-react';
import { api } from '@/api/client';
import { Button, buttonVariants } from '@/components/ui/button';
import { usePermissions } from '@/hooks/use-permissions';
import { useT } from '@/lib/i18n';
import { uploadFromPicker } from '@/lib/upload-drop';

// The same listings checkout-success links (App Store iPhone app, Google Play).
const STORE_BADGES = [
  { src: '/badges/appstore.svg', altKey: 'checkout-success.label.downloadOnTheAppStore', href: 'https://apps.apple.com/app/id6796702157', width: 114 },
  { src: '/badges/googleplay.svg', altKey: 'checkout-success.label.getItOnGooglePlay', href: 'https://play.google.com/store/apps/details?id=dev.dosya', width: 129 },
] as const;

// /app/ sends each phone to its own store, so one code serves iPhone and Android.
export const APP_QR_URL = 'https://dosya.dev/app/';

export function AlbumOnboarding({ wsId, onShow, onDismiss }: { wsId: string; onShow: () => void; onDismiss: () => void }) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const { rootFolderId } = usePermissions();
  const [qrSvg, setQrSvg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // Dark on white with a quiet zone, so phones read it in dark mode too.
    QRCode.toString(APP_QR_URL, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#181818', light: '#ffffff' } })
      .then((svg) => { if (alive) setQrSvg(svg); })
      .catch(() => { if (alive) setQrSvg(null); });
    return () => { alive = false; };
  }, []);

  // `total` rides on the first page; ten rows is the smallest honest ask.
  const { data: total } = useQuery({
    queryKey: ['album-onboarding-total', wsId],
    queryFn: async () => {
      const params = new URLSearchParams({ workspace_id: wsId, kind: 'photos', limit: '10' });
      const data = await api<{ ok: boolean; total?: number }>(`/api/library?${params}`);
      return data.total ?? 0;
    },
    enabled: !!wsId,
  });

  const pick = (files: FileList | null) => {
    if (!files || files.length === 0 || !wsId) return;
    // A member confined to one folder uploads into it; everyone else into the top level.
    void uploadFromPicker(Array.from(files), { workspace_id: wsId, folder_id: rootFolderId ?? null });
  };

  return (
    <div className="p-6 sm:p-10 max-w-4xl mx-auto space-y-6 animate-in fade-in duration-300">
      <div className="flex items-start gap-4">
        <div className="flex-1 space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t('album.heading.yourPhotosGetAHome')}</h1>
          <p className="text-sm sm:text-base text-muted-foreground max-w-2xl">
            {t('album.description.albumShowsEveryPhotoInThisWorkspaceByDatePersonAndPlace')}
          </p>
        </div>
        <Button variant="ghost" size="icon" onClick={onDismiss} aria-label={t('common.action.dismiss')} title={t('common.action.dismiss')}>
          <X className="size-4" />
        </Button>
      </div>

      {!!total && total > 0 ? (
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-2xl border bg-muted/40 p-5">
          <Images className="size-6 text-primary shrink-0" aria-hidden="true" />
          <p className="flex-1 text-base font-semibold">{t('album.label.weFoundCountPhotosAlreadyInYourFiles', { count: total })}</p>
          <Button onClick={onShow}>
            {t('album.action.showThemInAlbum')}
            <ArrowRight className="size-4 ms-1.5 rtl:-scale-x-100" aria-hidden="true" />
          </Button>
        </div>
      ) : (
        // No photos yet, or the count is still on its way: there is still a way into Album.
        <div className="flex justify-end">
          <Button variant="outline" onClick={onShow} data-action="album-continue">
            {t('common.continue')}
            <ArrowRight className="size-4 ms-1.5 rtl:-scale-x-100" aria-hidden="true" />
          </Button>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
          <Smartphone className="size-5 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-lg font-semibold tracking-tight">{t('album.heading.backUpYourPhone')}</h2>
          <p className="text-sm text-muted-foreground flex-1">{t('album.description.getTheDosyaAppForIphoneOrAndroidAndTurnOnPhotoBackup')}</p>
          <div className="flex items-center gap-3">
            <div
              role="img"
              aria-label={t('album.alternative.qrCodeToDownloadTheDosyaApp')}
              data-testid="album-app-qr"
              className="size-[104px] shrink-0 rounded-xl border bg-white p-1 [&>svg]:size-full"
              dangerouslySetInnerHTML={qrSvg ? { __html: qrSvg } : undefined}
            />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{t('album.label.scanWithYourPhoneCameraToGetTheDosyaApp')}</p>
              <p className="text-xs text-muted-foreground">{t('album.label.iphoneAndAndroid')}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {STORE_BADGES.map((b) => (
              <a key={b.href} href={b.href} target="_blank" rel="noreferrer" className="transition-opacity hover:opacity-80">
                <img src={b.src} alt={t(b.altKey)} width={b.width} height={32} className="h-8 w-auto" loading="lazy" />
              </a>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
          <Images className="size-5 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-lg font-semibold tracking-tight">{t('album.heading.moveFromGooglePhotos')}</h2>
          <p className="text-sm text-muted-foreground flex-1">{t('album.description.photosKeepTheDateTheyWereTakenAlbumsComeAlong')}</p>
          <Link to="/integrations/google-takeout" className={buttonVariants({ variant: 'outline' })}>
            {t('album.action.startTheMove')}
          </Link>
        </section>

        <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
          <Upload className="size-5 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-lg font-semibold tracking-tight">{t('album.heading.uploadFromThisComputer')}</h2>
          <p className="text-sm text-muted-foreground flex-1">{t('album.description.choosePhotosAndVideosHeicIncluded')}</p>
          <Button variant="outline" onClick={() => inputRef.current?.click()}>{t('album.action.chooseFiles')}</Button>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*,video/*,.heic,.heif"
            className="hidden"
            onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
          />
        </section>
      </div>
    </div>
  );
}
