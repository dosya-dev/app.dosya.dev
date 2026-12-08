import type { ReactNode } from 'react';
import { ArrowRight, Ban, FileText, Image as ImageIcon, Globe, KeyRound, Lock, Server, ShieldCheck } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { Button } from '@/components/ui/button';

// The art panels sit on the card colour, the chips on the page colour.
const PANEL = 'border bg-card';
const CHIP = 'border bg-background';
const LINE = 'rounded-full bg-border';

/**
 * What the Vault is, before anyone is asked for a passphrase. The web
 * counterpart of the mobile app's three-slide intro (and the desktop app's
 * VaultIntro): a browser window has the room to show all three ideas at once, so it is one page with the button in reach.
 *
 * Shown on the first visit to the Vault page in each workspace, and to anyone
 * without a Vault until they set one up: when the
 * intro has not been seen in this workspace. The main button counts as seen;
 * "Not now" does not, so someone who leaves meets it again.
 */
/**
 * `setup`: no Vault yet, the button starts setup. `unlock`: the person has a
 * Vault and this workspace is new to them, the button leads to the unlock
 * card. `open`: already unlocked, the button goes into the Vault.
 */
export type VaultIntroMode = 'setup' | 'unlock' | 'open';

export function VaultIntro(props: { mode: VaultIntroMode; onContinue: () => void; onNotNow: () => void }) {
  const t = useT();
  return (
    <div className="h-full overflow-y-auto" data-testid="vault-intro">
      <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-7 px-0 py-2 sm:px-6 sm:py-8 lg:px-10">
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2">
          <div className="flex flex-col items-start gap-4">
            <span className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--brand-text)] ${CHIP}`}>
              <ShieldCheck size={14} aria-hidden />
              {t('vault.label.endToEndEncrypted')}
            </span>
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-foreground">
              {t('vault.heading.aPrivateRoomInsideDosya')}
            </h1>
            <p className="max-w-[420px] text-sm leading-relaxed text-muted-foreground">
              {t('vault.description.forTheFilesThatShouldOnlyEverBeYoursIdsContractsMedical')}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Button className="h-10 px-5" onClick={props.onContinue} data-testid="vault-intro-continue">
                {props.mode === 'setup' ? t('vault.action.setUpVault') : props.mode === 'unlock' ? t('common.action.unlock') : t('common.continue')}
              </Button>
              <Button variant="ghost" className="h-10 text-muted-foreground" onClick={props.onNotNow} data-testid="vault-intro-not-now">
                {t('vault.action.notNow')}
              </Button>
            </div>
            {props.mode === 'setup' ? (
              <p className="text-xs text-muted-foreground">
                {t('vault.description.twoStepsChooseAPassphraseThenSaveYourRecoveryKey')}{' '}
                <a
                  href="https://dosya.dev/vault/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-primary-text underline underline-offset-2 hover:opacity-80"
                >
                  {t('vault.action.whatIsVaultLearnMore')}
                </a>
              </p>
            ) : (
              <a
                href="https://dosya.dev/vault/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-primary-text underline underline-offset-2 hover:opacity-80"
              >
                {t('vault.action.whatIsVaultLearnMore')}
              </a>
            )}
          </div>
          <PrivateRoomArt />
        </section>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Explainer
            art={<EncryptedHereArt thisBrowser={t('vault.label.thisBrowser')} stores={t('vault.label.whatDosyaStores')} noKey={t('vault.label.noKeyHere')} />}
            title={t('vault.heading.lockedBeforeItLeavesYourBrowser')}
            body={t('vault.description.eachFileIsEncryptedInThisBrowserFirstDosyaOnlyEverStores')}
          />
          <Explainer
            art={<OnlyYouArt />}
            title={t('vault.heading.onlyYouHoldTheKey')}
            body={t('vault.description.yourPassphraseNeverLeavesYourDeviceSoNobodyCanResetIt')}
          />
        </section>
      </div>
    </div>
  );
}

function Explainer(props: { art: ReactNode; title: string; body: string }) {
  return (
    <article className="flex flex-col gap-4">
      {props.art}
      <div className="flex flex-col gap-1.5 px-1">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{props.title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{props.body}</p>
      </div>
    </article>
  );
}

function FileChip(props: { icon: ReactNode; className: string }) {
  return (
    <div className={`absolute flex w-32 flex-col gap-2.5 rounded-2xl p-3 ${CHIP} ${props.className}`}>
      <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">
        {props.icon}
      </div>
      <div className={`h-1.5 w-full ${LINE}`} />
      <div className={`h-1.5 w-3/5 ${LINE}`} />
    </div>
  );
}

// The pictures are decoration: the headings and text carry the meaning, so
// each panel is hidden from screen readers.

/** The files that belong in a Vault, tucked behind its lock. */
function PrivateRoomArt() {
  return (
    <div aria-hidden className={`relative h-[270px] overflow-hidden rounded-3xl ${PANEL}`}>
      <FileChip icon={<ImageIcon size={20} />} className="start-8 top-[52px] -rotate-[9deg]" />
      <FileChip icon={<FileText size={20} />} className="end-7 top-10 rotate-[8deg]" />
      <div className="absolute inset-x-0 top-[71px] mx-auto flex h-32 w-32 items-center justify-center rounded-[32px] bg-primary text-primary-foreground shadow-[0_14px_30px_rgba(0,0,0,0.22)]">
        <div className="absolute inset-2 rounded-[25px] border border-primary-foreground/20" />
        <Lock size={50} strokeWidth={1.6} />
      </div>
    </div>
  );
}

/** A readable file in this browser, scrambled bytes on the server. */
function EncryptedHereArt(props: { thisBrowser: string; stores: string; noKey: string }) {
  return (
    <div aria-hidden className={`flex h-[200px] items-center justify-between rounded-[20px] px-4 sm:px-7 ${PANEL}`}>
      <div className="flex flex-col items-center gap-2.5">
        {/* A browser window: a title bar with its three dots, the file inside. */}
        <div className={`flex h-[104px] w-[120px] flex-col overflow-hidden sm:w-[140px] rounded-xl ${CHIP}`}>
          <div className="flex h-5 shrink-0 items-center gap-1 border-b bg-muted px-2">
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />
          </div>
          <div className="flex flex-1 items-start gap-2.5 p-3">
            <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <FileText size={16} />
            </div>
            <div className="flex flex-1 flex-col gap-1.5 pt-1">
              <div className={`h-[5px] w-full ${LINE}`} />
              <div className={`h-[5px] w-4/5 ${LINE}`} />
              <div className={`h-[5px] w-[55%] ${LINE}`} />
            </div>
          </div>
        </div>
        <span className="text-xs font-medium text-muted-foreground">{props.thisBrowser}</span>
      </div>

      <div className="flex flex-col items-center gap-1.5 pb-7 text-muted-foreground">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Lock size={17} strokeWidth={2.2} />
        </div>
        <ArrowRight size={20} className="rtl:-scale-x-100" />
      </div>

      <div className="flex flex-col items-center gap-2.5">
        <div className="flex h-[120px] w-[120px] flex-col gap-1.5 sm:w-[140px] rounded-2xl bg-primary px-3.5 py-3 text-primary-foreground">
          <Server size={16} />
          {/* Hex is the same in every language and every direction. */}
          <span dir="ltr" className="font-mono text-[10.5px] leading-normal opacity-70">8f3a c91e 7b20 d4e6 0a5f 92bc e17d 3b84</span>
          <span className="mt-auto flex items-center gap-1 text-[11.5px] font-medium">
            <Lock size={11} strokeWidth={2.4} />
            {props.noKey}
          </span>
        </div>
        <span className="text-xs font-medium text-muted-foreground">{props.stores}</span>
      </div>
    </div>
  );
}

/** The passphrase stays here, the recovery key is the spare, nobody resets it. */
function OnlyYouArt() {
  const t = useT();
  return (
    <div aria-hidden className={`flex h-[200px] flex-col justify-center gap-2.5 rounded-[20px] px-4 sm:px-7 ${PANEL}`}>
      <div className={`flex flex-col gap-2 rounded-[14px] px-3 py-2.5 ${CHIP}`}>
        <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium">
          <span className="text-muted-foreground">{t('vault.label.yourPassphrase')}</span>
          <span className="flex items-center gap-1 text-[var(--brand-text)]">
            <Globe size={12} />
            {t('vault.label.staysInThisBrowser')}
          </span>
        </div>
        <div className="flex h-[34px] items-center gap-2.5 rounded-[9px] border bg-card px-3 text-foreground">
          <KeyRound size={16} />
          <span className="text-base tracking-[3px]">••••••••••••</span>
        </div>
      </div>
      <div className="flex items-center gap-2.5 rounded-[14px] border border-dashed border-muted-foreground/50 px-3 py-2">
        <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-foreground ${CHIP}`}>
          <KeyRound size={14} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[12.5px] font-semibold text-foreground">{t('vault.label.recoveryKey')}</span>
          <span className="truncate text-[11px] text-muted-foreground">{t('vault.label.yourSpareKeptByYou')}</span>
        </div>
      </div>
      <span className="inline-flex h-7 max-w-full items-center gap-1.5 self-center rounded-full bg-background px-2.5 text-[11px] font-medium text-muted-foreground">
        <Ban size={12} className="shrink-0" />
        <span className="truncate">{t('vault.label.noResetsNotEvenByDosya')}</span>
      </span>
    </div>
  );
}
