/**
 * Left half of the sign-in page on wide screens: what dosya does to keep files
 * safe, and what independent review sites say about it.
 *
 * The graphite background, dot grid and faded wordmark are the marketing
 * site's menu panel (src/components/Menu.astro, .menu-mm-side), so the two
 * read as one product. Same in both themes, like the menu.
 *
 * Every claim here is one dosya.dev already makes on its home page. The review
 * badges are the sites' own images, served from /badges/reviews/ rather than
 * from the review sites, so opening the sign-in page tells no third party who
 * is visiting it.
 */

import { useId, type CSSProperties } from 'react';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { useT } from '@/lib/i18n';
import { REVIEW_BADGES, STORE_SCORES } from '@/lib/review-badges';

const PANEL_BACKGROUND: CSSProperties = {
  backgroundColor: '#121212',
  backgroundImage: [
    'radial-gradient(circle, rgb(255 255 255 / 0.07) 1px, transparent 1.2px)',
    'radial-gradient(120% 70% at 100% 0%, rgb(255 255 255 / 0.09), transparent 60%)',
    'radial-gradient(90% 60% at 0% 110%, rgb(255 255 255 / 0.06), transparent 70%)',
    'linear-gradient(180deg, #181818, #101010)',
  ].join(', '),
  backgroundSize: '18px 18px, auto, auto, auto',
};

const CARD_STYLE: CSSProperties = { borderColor: 'rgb(255 255 255 / 0.1)', backgroundColor: 'rgb(255 255 255 / 0.05)' };

export function AuthBrandPanel() {
  const t = useT();
  const points = [
    { icon: ShieldCheck, text: t('sign-in.label.aes256EncryptionAtRestTlsInTransit') },
    { icon: Lock, text: t('sign-in.label.zeroKnowledgeVaultFreeOnEveryPlan') },
    { icon: KeyRound, text: t('sign-in.label.passkeysAndTwoFactorSignIn') },
  ];

  return (
    <aside
      className="relative hidden lg:flex lg:w-[44%] xl:w-[640px] shrink-0 flex-col justify-between gap-6 overflow-hidden border-e border-white/5 px-12 xl:px-[72px] pt-14 pb-36 short:pt-9 short:pb-24 text-white"
      style={PANEL_BACKGROUND}
    >
      {/* Faded wordmark along the bottom edge, cut off like the menu's sign-off. Decorative. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute start-9 -bottom-[0.26em] z-0 whitespace-nowrap font-mono text-[160px] short:text-[112px] font-bold italic leading-none tracking-[-0.04em] text-white/[0.07] select-none"
      >
        dosya
      </span>

      <a href="https://dosya.dev/" className="relative z-10 inline-flex items-center gap-2.5 self-start font-mono text-xl font-bold italic tracking-[-0.02em]">
        <Logo className="h-[30px] w-[30px]" />
        dosya.dev
      </a>

      <div className="relative z-10 flex flex-col gap-7 short:gap-4">
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-white/60">{t('sign-in.label.secureSignIn')}</p>
        <h2 className="text-[42px] short:text-[34px] font-bold leading-[1.16] tracking-[-0.03em]">{t('sign-in.heading.yourFilesStayYoursLockedPrivateProtected')}</h2>
        <p className="max-w-[460px] text-[17px] short:text-[15px] leading-[1.75] short:leading-[1.6] text-white/75">{t('sign-in.description.everythingYouStoreIsEncryptedInTransitAndAtRestFilesInYourVault')}</p>
        <ul className="mt-1 flex flex-col gap-4 short:gap-2.5 text-[15px] short:text-sm text-white/90">
          {points.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-2.5">
              <Icon className="size-[18px] shrink-0 text-[#22c55e]" aria-hidden="true" />
              {text}
            </li>
          ))}
        </ul>
      </div>

      <div className="relative z-10 flex flex-col gap-[18px] short:gap-3">
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-white/60">{t('sign-in.label.whatReviewersSay')}</p>
        <ul className="flex flex-wrap items-center gap-3.5">
          {REVIEW_BADGES.map((b) => (
            <li key={b.id}>
              <a href={b.href} target="_blank" rel="noopener noreferrer" className="block rounded-[10px] transition-opacity hover:opacity-90">
                <img
                  src={b.src}
                  alt={t('sign-in.label.dosyaReviewsOnSite', { site: b.site })}
                  width={b.width}
                  height={b.height}
                  className={`w-auto h-[88px] short:h-[72px] ${b.rounded ? 'rounded-[10px]' : ''}`}
                  loading="lazy"
                  decoding="async"
                />
              </a>
            </li>
          ))}
        </ul>
        <ul className="grid grid-cols-2 gap-3">
          {STORE_SCORES.map((s) => (
            <li key={s.id}>
              <a
                href={s.href}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3.5 rounded-[14px] border px-4 py-3.5 short:py-2.5 transition-[filter] hover:brightness-125"
                style={CARD_STYLE}
              >
                <StoreIcon id={s.id} />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="sr-only">{t('sign-in.label.scoreOutOf5', { score: s.score })}</span>
                  <span className="flex items-center gap-2" aria-hidden="true">
                    <span className="text-xl font-bold leading-none">{s.score}</span>
                    <Stars score={Number(s.score)} />
                  </span>
                  <span className="text-xs leading-snug text-white/60">{t('sign-in.label.storeRating', { store: s.name })}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

const STAR_PATH = 'M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.8-6.2 3.8 1.6-7L2 9.2l7.1-.6z';

/** Five stars filled to the real score, so 4.8 shows the last star 80% full. */
function Stars({ score }: { score: number }) {
  const id = useId();
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, score - i));
        const gradient = `${id}-${i}`;
        return (
          <svg key={i} width="13" height="13" viewBox="0 0 24 24">
            {fill > 0 && fill < 1 && (
              <defs>
                <linearGradient id={gradient}>
                  <stop offset={`${fill * 100}%`} stopColor="#fbbf24" />
                  <stop offset={`${fill * 100}%`} stopColor="#4a4a4a" />
                </linearGradient>
              </defs>
            )}
            <path d={STAR_PATH} fill={fill >= 1 ? '#fbbf24' : fill <= 0 ? '#4a4a4a' : `url(#${gradient})`} />
          </svg>
        );
      })}
    </span>
  );
}

/** The store's mark in a small tile: Apple white on black, Play in colour on white. */
function StoreIcon({ id }: { id: 'app-store' | 'google-play' }) {
  if (id === 'app-store') {
    return (
      <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border bg-black" style={{ borderColor: 'rgb(255 255 255 / 0.15)' }} aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24">
          <path
            fill="#ffffff"
            d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"
          />
        </svg>
      </span>
    );
  }
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-white" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24">
        <path fill="#34A853" d="M4 2.8v18.4c0 .5.5.8.9.6L15 12 4.9 2.2c-.4-.2-.9.1-.9.6z" />
        <path fill="#EA4335" d="M15 12l3.3 3.2-11 6.3 7.7-9.5z" />
        <path fill="#4285F4" d="M15 12L7.3 2.5l11 6.3L15 12z" />
        <path fill="#FBBC05" d="M18.3 8.8l2.6 1.5c.9.5.9 1.8 0 2.3l-2.6 1.5L15 12l3.3-3.2z" />
      </svg>
    </span>
  );
}
