/**
 * The frame shared by the sign-in and sign-up pages: the brand panel on the
 * left (wide screens), and on the right a top bar, the centred form and the
 * legal footer. Both pages render their form as `children`, so the two can't
 * drift apart.
 *
 * Built to fit one laptop screen (down to ~700 px tall) without scrolling:
 * the `short:` variant (index.css) tightens spacing below 860 px.
 */

import { useState, type ReactNode } from 'react';
import { Sun, Moon, ArrowRight } from 'lucide-react';
import { useSessionAccount, type SessionAccount } from '@/hooks/use-session-probe';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/brand/logo';
import { LanguageMenu } from '@/components/language-menu';
import { AuthBrandPanel } from '@/components/auth/auth-brand-panel';
import { TERMS_URL, PRIVACY_URL } from '@/components/legal-notice';
import { withThemeSweep } from '@/lib/theme';
import { useT } from '@/lib/i18n';

/** Text field on the auth pages: the mockup's white field with a firmer border. */
export const AUTH_FIELD = 'h-[46px] short:h-10 rounded-xl bg-white px-3.5 text-[15px] border-[#d9d9d9] placeholder:text-[#737373] dark:bg-card dark:border-input dark:placeholder:text-muted-foreground';
/** Added to a field that is wrong. */
export const AUTH_FIELD_ERROR = 'border-red-600 ring-[3px] ring-red-600/15 dark:border-red-500';
/** Secondary text: darker than the app's muted grey, as in the mockup. */
export const AUTH_MUTED = 'text-[#5c5c5c] dark:text-muted-foreground';
const SOCIAL = 'h-[46px] short:h-10 w-full rounded-xl text-sm font-semibold gap-2.5';
/** Outline buttons (Google, passkey). */
export const AUTH_OUTLINE_BUTTON = `${SOCIAL} border-[#d9d9d9] bg-white text-[#181818] hover:bg-[#f4f4f4] dark:border-input dark:bg-transparent dark:text-foreground dark:hover:bg-muted`;
const BRAND_DARK = `${SOCIAL} border-0 bg-black text-white hover:bg-black/85 hover:text-white dark:bg-white dark:text-black dark:hover:bg-white/90 dark:hover:text-black`;

function ThemeToggle() {
  const t = useT();
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );
  const toggle = () => {
    withThemeSweep(() => {
      const isDark = document.documentElement.classList.toggle('dark');
      localStorage.setItem('theme', isDark ? 'dark' : 'light');
      setDark(isDark);
    });
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={t('common.action.toggleTheme')}
      title={t('common.action.toggleTheme')}
      className="flex size-10 items-center justify-center rounded-lg text-[#5c5c5c] transition-colors hover:bg-[#f0f0f0] hover:text-[#181818] dark:text-muted-foreground dark:hover:bg-muted dark:hover:text-foreground"
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

const TOP_LINK = 'inline-flex h-10 items-center rounded-xl border border-[#d9d9d9] bg-white px-4 text-sm font-semibold text-[#181818] transition-colors hover:bg-[#f4f4f4] dark:border-input dark:bg-card dark:text-foreground dark:hover:bg-muted';

/** Primary action button on the auth pages (Sign in, Create account, Send link...). */
export const AUTH_SUBMIT = 'mt-1 h-12 short:h-11 w-full rounded-xl text-[15px] font-bold';

const WIDTHS = {
  /** Sign-in, sign-up and other single forms. */
  form: 'max-w-[380px]',
  /** Permission and confirmation screens with a little more to say. */
  wide: 'max-w-[440px]',
  /** Large flows (redeem) that bring their own layout. */
  full: 'max-w-4xl',
} as const;

export function AuthShell({
  switchLine,
  switchHref,
  switchLabel,
  width = 'form',
  panel = true,
  account,
  children,
}: {
  /**
   * The session probe the page already ran (login, sign-up), so the shell
   * doesn't ask GET /api/me a second time. Other pages leave it out and the
   * shell probes itself, like the old PublicNav did.
   */
  account?: SessionAccount;
  /** "Don't have an account? {link}" - the sentence, with its link in place. Optional. */
  switchLine?: ReactNode;
  /** Where the other page is, for the bare button on phones. */
  switchHref?: string;
  switchLabel?: string;
  width?: keyof typeof WIDTHS;
  /** The dark brand panel on the left. Off for pages that need the whole width. */
  panel?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  // Only pages that offer Sign in / Sign up need to know: a signed-in visitor
  // gets "Open dashboard" there instead. Connect and TV pages are reached
  // signed in and show no link, so they don't ask. Called unconditionally
  // (hook rules); `enabled` is what skips the request.
  const wantsSession = Boolean(switchLine || switchHref);
  const probed = useSessionAccount(account === undefined && wantsSession);
  const session = wantsSession ? ((account ?? probed)?.status ?? 'out') : 'out';
  return (
    <div className="min-h-dvh bg-background flex">
      {panel && <AuthBrandPanel />}

      <div className="flex min-w-0 flex-1 flex-col bg-[#fafafa] text-[#181818] dark:bg-background dark:text-foreground px-5 pt-5 pb-5 sm:px-10 sm:pt-6 short:pt-4 short:pb-3">
        <header className="flex items-center justify-between gap-3">
          {/* The brand panel carries the logo on wide screens; below that it is hidden, so the logo moves here. */}
          <a href="https://dosya.dev/" className={`inline-flex items-center gap-2 font-mono text-lg font-bold italic ${panel ? 'lg:invisible' : ''}`} aria-label="dosya.dev">
            <Logo className="h-7 w-7" />
            <span className="hidden min-[380px]:inline">dosya.dev</span>
          </a>
          <div className="flex items-center gap-1 sm:gap-3">
            {session === 'in' ? (
              <a href="/" className={`${TOP_LINK} gap-1.5`}>
                {t('common.action.openDashboard')}
                <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </a>
            ) : (<>
            {switchLine && <span className={`hidden text-sm sm:inline ${AUTH_MUTED} [&_a]:ms-2 [&_a]:inline-flex [&_a]:h-10 [&_a]:items-center [&_a]:rounded-xl [&_a]:border [&_a]:border-[#d9d9d9] [&_a]:bg-white [&_a]:px-4 [&_a]:font-semibold [&_a]:text-[#181818] [&_a]:transition-colors [&_a:hover]:bg-[#f4f4f4] dark:[&_a]:border-input dark:[&_a]:bg-card dark:[&_a]:text-foreground dark:[&_a:hover]:bg-muted`}>
              {switchLine}
            </span>}
            {switchHref && switchLabel && <a href={switchHref} className={`${TOP_LINK} ${switchLine ? 'sm:hidden' : ''}`}>{switchLabel}</a>}
            </>)}
            <LanguageMenu align="end" />
            <ThemeToggle />
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center py-8 short:py-3">
          <div className={`w-full ${WIDTHS[width]} flex flex-col gap-[22px] short:gap-3.5`}>{children}</div>
        </main>

        <footer className={`flex flex-col-reverse items-center justify-between gap-1.5 text-xs 2xl:flex-row 2xl:gap-3 ${AUTH_MUTED}`}>
          <span>© {new Date().getFullYear()} DOSYA PTY LTD · ABN 27 700 842 235</span>
          <nav aria-label={t('sign-in.label.legal')} className="flex flex-wrap justify-center gap-x-4 gap-y-1">
            <a href={TERMS_URL} target="_blank" rel="noreferrer noopener" className="hover:text-[#181818] hover:underline dark:hover:text-foreground">{t('common.action.termsOfService')}</a>
            <a href={PRIVACY_URL} target="_blank" rel="noreferrer noopener" className="hover:text-[#181818] hover:underline dark:hover:text-foreground">{t('common.action.privacyPolicy')}</a>
            <a href="https://dosya.dev/cookie-policy/" target="_blank" rel="noreferrer noopener" className="hover:text-[#181818] hover:underline dark:hover:text-foreground">{t('sign-in.action.cookiePolicy')}</a>
            <a href="https://dosya.dev/contact/" target="_blank" rel="noreferrer noopener" className="hover:text-[#181818] hover:underline dark:hover:text-foreground">{t('common.label.contact')}</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}

/** Page heading and the line under it. */
export function AuthHeading({ title, subtitle, icon }: { title: ReactNode; subtitle?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 short:gap-1">
      {icon && <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border border-[#d9d9d9] bg-white text-[#181818] dark:border-input dark:bg-card dark:text-foreground">{icon}</div>}
      <h1 className="text-[32px] short:text-[26px] font-bold leading-tight tracking-[-0.025em]">{title}</h1>
      {subtitle && <p className={`text-[15px] ${AUTH_MUTED}`}>{subtitle}</p>}
    </div>
  );
}

/** "or with email" between the provider buttons and the form. */
export function AuthDivider({ label }: { label: string }) {
  return (
    <div className={`flex items-center gap-3 text-xs ${AUTH_MUTED}`}>
      <span className="h-px flex-1 bg-[#e2e2e2] dark:bg-border" />
      {label}
      <span className="h-px flex-1 bg-[#e2e2e2] dark:bg-border" />
    </div>
  );
}

/** Wraps the shared LegalNotice so it takes this page's darker grey. */
export function AuthLegal({ children }: { children: ReactNode }) {
  return (
    <div className="[&_p]:!text-[#5c5c5c] [&_a]:!text-[#181818] dark:[&_p]:!text-muted-foreground dark:[&_a]:!text-foreground">{children}</div>
  );
}

const GOOGLE_ICON = (
  <svg className="size-[18px]" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 6.54541V9.6436H12.3054C12.1164 10.64 11.549 11.4836 10.6981 12.0509L13.2945 14.0655C14.8072 12.6691 15.68 10.6182 15.68 8.18185C15.68 7.61459 15.6291 7.06908 15.5345 6.5455L8 6.54541Z" fill="#4285F4"/><path d="M3.51576 9.52246L2.93018 9.97071L0.857422 11.5852C2.17378 14.1961 4.87176 15.9998 7.99901 15.9998C10.159 15.9998 11.9698 15.287 13.2935 14.0653L10.6972 12.0507C9.98443 12.5307 9.07533 12.8216 7.99901 12.8216C5.91902 12.8216 4.1518 11.418 3.51903 9.52708L3.51576 9.52246Z" fill="#34A853"/><path d="M0.858119 4.41455C0.312695 5.49087 0 6.70543 0 7.99996C0 9.29448 0.312695 10.509 0.858119 11.5854C0.858119 11.5926 3.51998 9.51991 3.51998 9.51991C3.35998 9.03991 3.26541 8.53085 3.26541 7.99987C3.26541 7.46889 3.35998 6.95984 3.51998 6.47984L0.858119 4.41455Z" fill="#FBBC05"/><path d="M7.99918 3.18545C9.17737 3.18545 10.2246 3.59271 11.061 4.37818L13.3519 2.0873C11.9628 0.792777 10.1592 0 7.99918 0C4.87193 0 2.17378 1.79636 0.857422 4.41455L3.5192 6.48001C4.15189 4.58908 5.91919 3.18545 7.99918 3.18545Z" fill="#EA4335"/></svg>
);
const GITHUB_ICON = (
  <svg className="size-[18px]" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" clipRule="evenodd" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
);
const APPLE_ICON = (
  <svg className="size-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>
);

/**
 * Google full width, then GitHub and Apple side by side. GitHub and Apple show
 * the brand alone (no translation can overflow a half-width button) and carry
 * the full "Continue with ..." as their accessible name.
 */
export function AuthProviderButtons({
  onGoogle,
  onGithub,
  onApple,
  lastUsed,
  children,
}: {
  onGoogle: () => void;
  onGithub: () => void;
  onApple: () => void;
  /** Which provider this browser used last, for the "Last used" tag. */
  lastUsed: string | null;
  /** Extra buttons under the row (the passkey button on sign-in). */
  children?: ReactNode;
}) {
  const t = useT();
  const tag = (
    <span className="absolute -top-2.5 end-3 z-10 whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold leading-none text-primary-foreground">
      {t('common.label.lastUsed')}
    </span>
  );
  return (
    <div className="flex flex-col gap-2.5 short:gap-2">
      <div className="relative">
        <Button type="button" variant="outline" className={AUTH_OUTLINE_BUTTON} onClick={onGoogle}>
          {GOOGLE_ICON}
          {t('common.action.continueWithGoogle')}
        </Button>
        {lastUsed === 'google' && tag}
      </div>
      <div className="grid grid-cols-2 gap-2.5 short:gap-2">
        <div className="relative">
          <Button type="button" variant="outline" aria-label={t('common.action.continueWithGitHub')} className={BRAND_DARK} onClick={onGithub}>
            {GITHUB_ICON}
            GitHub
          </Button>
          {lastUsed === 'github' && tag}
        </div>
        <div className="relative">
          <Button type="button" variant="outline" aria-label={t('common.action.continueWithApple')} className={BRAND_DARK} onClick={onApple}>
            {APPLE_ICON}
            Apple
          </Button>
          {lastUsed === 'apple' && tag}
        </div>
      </div>
      {children}
    </div>
  );
}

/** A short line under the form ("Remembered it? Back to sign in"). */
export function AuthFootnote({ children }: { children: ReactNode }) {
  return (
    <p className={`text-center text-sm ${AUTH_MUTED} [&_a]:font-semibold [&_a]:text-[#181818] [&_a]:underline [&_a]:underline-offset-4 dark:[&_a]:text-foreground`}>{children}</p>
  );
}
