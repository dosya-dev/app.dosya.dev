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

import type { CSSProperties } from 'react';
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
                  className={`w-auto h-24 short:h-[72px] ${b.rounded ? 'rounded-[10px]' : ''}`}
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
                className="flex h-16 short:h-14 items-center justify-between gap-2.5 rounded-[14px] border px-3.5 transition-colors hover:brightness-125"
                style={{ borderColor: 'rgb(255 255 255 / 0.1)', backgroundColor: 'rgb(255 255 255 / 0.05)' }}
              >
                <img src={s.src} alt={s.name} width={s.width} height={36} className="h-9 w-auto" loading="lazy" decoding="async" />
                <span className="whitespace-nowrap text-lg font-bold" aria-label={t('sign-in.label.scoreOutOf5', { score: s.score })}>
                  {s.score} <span className="text-amber-400" aria-hidden="true">★</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
