// Album's first-visit screen on web, in the Vault intro's style (VaultIntro in
// components/e2ee/vault-intro.tsx) so the Vault, Music and Album intros read as
// siblings: a hero (how many photos are already in Files, what Album is, the
// way in and an upload), then two explainers anchored at the bottom - the phone
// app (QR + store badges) and the Google Photos (Takeout) move.
//
// It fits the content pane without scrolling: the hero takes the free height
// and centres itself, the pictures size with the window height, and below
// about 680px tall the explainer pictures drop out (their titles and text
// stay). Only a pane shorter than the content itself scrolls (the layout's
// pane does that).
//
// "Show my photos" (or "Continue" while there are no photos or the count is
// loading) marks it seen for this workspace (layout.tsx owns the flag).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Images, Upload } from 'lucide-react';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/use-permissions';
import { useT } from '@/lib/i18n';
import { uploadFromPicker } from '@/lib/upload-drop';

// The same tokens as VaultIntro: art panels on the card colour, chips on the page colour.
const PANEL = 'border bg-card';
const CHIP = 'border bg-background';
const LINE = 'rounded-full bg-border';

// Picture heights follow the window height, so the page fits on a laptop and
// still breathes on a tall screen. Below 680px tall the explainer pictures go.
const HERO_ART_H = 'h-[clamp(220px,38vh,360px)]';
const EXPLAINER_ART_H = 'h-[clamp(140px,24vh,240px)] [@media(max-height:679px)]:hidden';

// The same listings checkout-success links (App Store iPhone app, Google Play).
const STORE_BADGES = [
  { src: '/badges/appstore.svg', altKey: 'checkout-success.label.downloadOnTheAppStore', href: 'https://apps.apple.com/app/id6796702157', width: 114 },
  { src: '/badges/googleplay.svg', altKey: 'checkout-success.label.getItOnGooglePlay', href: 'https://play.google.com/store/apps/details?id=dev.dosya', width: 129 },
] as const;

// /app/ sends each phone to its own store, so one code serves iPhone and Android.
export const APP_QR_URL = 'https://dosya.dev/app/';

export function AlbumOnboarding({ wsId, onShow }: { wsId: string; onShow: () => void }) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const { can, rootFolderId } = usePermissions();
  const canUpload = can('upload_files');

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
  const found = !!total && total > 0;

  const pick = (files: FileList | null) => {
    if (!files || files.length === 0 || !wsId) return;
    // A member confined to one folder uploads into it; everyone else into the top level.
    void uploadFromPicker(Array.from(files), { workspace_id: wsId, folder_id: rootFolderId ?? null });
  };

  return (
    <div className="flex min-h-full flex-col animate-in fade-in duration-300" data-testid="album-intro">
      <div className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-7 px-4 py-4 sm:px-6 sm:py-6 lg:px-10">
        <section className="grid flex-1 grid-cols-1 content-center items-center gap-10 lg:grid-cols-2" data-testid="album-intro-hero">
          <div className="flex flex-col items-start gap-4">
            <span
              className={`inline-flex min-h-7 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-[var(--brand-text)] ${CHIP}`}
              data-testid="album-intro-count"
            >
              <Images size={14} aria-hidden className="shrink-0" />
              {found
                ? t('album.label.weFoundCountPhotosAlreadyInYourFiles', { count: total ?? 0 })
                : t('album.label.photosFromYourFiles')}
            </span>
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-foreground">
              {t('album.heading.yourPhotosGetAHome')}
            </h1>
            <p className="max-w-[420px] text-sm leading-relaxed text-muted-foreground">
              {t('album.description.albumShowsEveryPhotoInThisWorkspaceByDatePersonAndPlace')}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Button className="h-10 px-5" onClick={onShow} data-testid="album-intro-show">
                {found ? t('album.action.showMyPhotos') : t('common.continue')}
                <ArrowRight className="size-4 ms-1.5 rtl:-scale-x-100" aria-hidden="true" />
              </Button>
              {canUpload ? (
                <Button variant="outline" className="h-10" onClick={() => inputRef.current?.click()} data-testid="album-intro-upload">
                  <Upload className="size-4 me-1.5" aria-hidden="true" />
                  {t('album.action.uploadPhotos')}
                </Button>
              ) : null}
            </div>
            {canUpload ? (
              <>
                <p className="text-xs text-muted-foreground">{t('album.description.choosePhotosAndVideosHeicIncluded')}</p>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*,.heic,.heif"
                  className="hidden"
                  onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
                />
              </>
            ) : null}
          </div>
          <PhotosHomeArt />
        </section>

        <section className="grid shrink-0 grid-cols-1 gap-6 lg:grid-cols-2" data-testid="album-intro-explainers">
          <Explainer
            art={<PhoneAppArt />}
            title={t('album.heading.backUpYourPhone')}
            body={t('album.description.getTheDosyaAppForIphoneOrAndroidAndTurnOnPhotoBackup')}
          />
          <Explainer
            art={<GooglePhotosMoveArt />}
            title={t('album.heading.moveFromGooglePhotos')}
            body={t('album.description.photosKeepTheDateTheyWereTakenAlbumsComeAlong')}
          >
            <Link
              to="/integrations/google-takeout"
              className="inline-flex items-center gap-1 text-sm font-medium text-primary-text underline underline-offset-2 hover:opacity-80"
            >
              {t('album.action.startTheMove')}
              <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </Explainer>
        </section>
      </div>
    </div>
  );
}

function Explainer(props: { art: ReactNode; title: string; body: string; children?: ReactNode }) {
  return (
    <article className="flex flex-col gap-4">
      {props.art}
      <div className="flex flex-col items-start gap-1.5 px-1">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{props.title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{props.body}</p>
        {props.children}
      </div>
    </article>
  );
}

/** A coloured stand-in for a photo: a gradient with a sun and a hill. */
function PhotoSwatch(props: { tone: string; className?: string }) {
  return (
    <div className={`relative overflow-hidden ${props.tone} ${props.className ?? ''}`}>
      <span className="absolute end-[18%] top-[18%] size-[22%] rounded-full bg-white/70" />
      <span className="absolute -bottom-[30%] -start-[10%] h-[70%] w-[80%] rounded-[50%] bg-black/15" />
    </div>
  );
}

const TONES = [
  'bg-gradient-to-br from-amber-300 to-rose-400',
  'bg-gradient-to-br from-sky-300 to-indigo-400',
  'bg-gradient-to-br from-emerald-300 to-teal-500',
  'bg-gradient-to-br from-fuchsia-300 to-orange-300',
] as const;

function PhotoCard(props: { tone: string; className: string }) {
  return (
    <div className={`absolute flex w-32 flex-col gap-2.5 rounded-2xl p-2.5 ${CHIP} ${props.className}`}>
      <PhotoSwatch tone={props.tone} className="h-20 w-full rounded-[10px]" />
      <div className={`h-1.5 w-3/5 ${LINE}`} />
    </div>
  );
}

// The pictures are decoration: the headings and text carry the meaning, so
// each panel is hidden from screen readers.

/** Two photos leaning on Album's tile. */
function PhotosHomeArt() {
  return (
    <div aria-hidden data-testid="album-intro-art" className={`relative overflow-hidden rounded-3xl ${HERO_ART_H} ${PANEL}`}>
      <PhotoCard tone={TONES[0]} className="start-8 top-[18%] -rotate-[9deg]" />
      <PhotoCard tone={TONES[1]} className="end-7 top-[14%] rotate-[8deg]" />
      <div className="absolute inset-0 flex items-center justify-center pt-[6%]">
        <div className="relative flex h-32 w-32 items-center justify-center rounded-[32px] bg-primary text-primary-foreground shadow-[0_14px_30px_rgba(0,0,0,0.22)]">
          <div className="absolute inset-2 rounded-[25px] border border-primary-foreground/20" />
          <Images size={50} strokeWidth={1.6} />
        </div>
      </div>
    </div>
  );
}

/** The real QR to the app page, beside the two store badges. */
function PhoneAppArt() {
  const t = useT();
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    // Dark on white with a quiet zone, so phones read it in dark mode too.
    QRCode.toString(APP_QR_URL, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#181818', light: '#ffffff' } })
      .then((svg) => { if (alive) setQrSvg(svg); })
      .catch(() => { if (alive) setQrSvg(null); });
    return () => { alive = false; };
  }, []);

  // Not aria-hidden: the QR is real and named, and the badges are links.
  return (
    <div className={`flex items-center justify-center gap-5 rounded-[20px] px-4 sm:px-7 ${EXPLAINER_ART_H} ${PANEL}`} data-testid="album-intro-phone-art">
      <div
        role="img"
        aria-label={t('album.alternative.qrCodeToDownloadTheDosyaApp')}
        data-testid="album-app-qr"
        className="aspect-square h-[min(150px,70%)] shrink-0 rounded-xl border bg-white p-1 [&>svg]:size-full"
        dangerouslySetInnerHTML={qrSvg ? { __html: qrSvg } : undefined}
      />
      <div className="flex min-w-0 flex-col items-start gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t('album.label.scanWithYourPhoneCameraToGetTheDosyaApp')}</p>
        {STORE_BADGES.map((b) => (
          <a key={b.href} href={b.href} target="_blank" rel="noreferrer" className="transition-opacity hover:opacity-80">
            <img src={b.src} alt={t(b.altKey)} width={b.width} height={32} className="h-8 w-auto" loading="lazy" />
          </a>
        ))}
      </div>
    </div>
  );
}

/** A grid of loose photos, an arrow, and the album they land in. */
function GooglePhotosMoveArt() {
  return (
    <div aria-hidden data-testid="album-intro-move-art" className={`flex items-center justify-between rounded-[20px] px-4 sm:px-7 ${EXPLAINER_ART_H} ${PANEL}`}>
      <div className={`grid grid-cols-3 gap-1.5 rounded-2xl p-2.5 ${CHIP}`}>
        {Array.from({ length: 9 }, (_, i) => (
          <PhotoSwatch key={i} tone={TONES[i % TONES.length]} className="size-7 rounded-md sm:size-8" />
        ))}
      </div>
      <ArrowRight size={20} className="shrink-0 text-muted-foreground rtl:-scale-x-100" />
      <div className="flex w-[120px] flex-col gap-2 rounded-2xl bg-primary p-2.5 text-primary-foreground sm:w-[136px]">
        <div className="grid grid-cols-2 gap-1">
          <PhotoSwatch tone={TONES[0]} className="col-span-2 h-12 rounded-md" />
          <PhotoSwatch tone={TONES[2]} className="h-8 rounded-md" />
          <PhotoSwatch tone={TONES[3]} className="h-8 rounded-md" />
        </div>
        <div className="flex items-center gap-1.5">
          <Images size={12} />
          <div className="h-1.5 flex-1 rounded-full bg-primary-foreground/40" />
        </div>
      </div>
    </div>
  );
}
