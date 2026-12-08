// The Personas onboarding, for each engine state that is not ready yet. It
// shows on /personas and on the Album People tab (/album/people) every visit
// until Personas is ready: there is no "seen" flag, because the Vault step
// can not be skipped. Built like the Vault intro (components/e2ee/vault-intro.tsx):
//
// 1. Hero: "Private to you", what Personas does, the main button, and the art (the Vault lock among sample faces).
// 2. Two explainers: faces are read on this device and only a locked result
//    is stored; only the user's Vault passphrase opens the names. Each card
//    carries the "End-to-end encrypted" badge on its art.
//
// The main button opens the step on its own page, <base>/setup (setup.tsx),
// the way the Vault intro hands over to its setup card; Back returns here.
// Nothing is stored about having seen it: the page is back on every visit
// until Personas is ready.
//
// The sample faces are the Open Peeps drawings (CC0) also on dosya.dev/personas/.
// Their names come from the catalog (personas.example.nameA/B/C), so every
// language shows names native to it.
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, KeyRound, Lock, Server, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { PERSONAS_PRIVACY_URL } from '@/lib/personas';

// The art panels sit on the card colour, the chips on the page colour (as in the Vault intro).
const PANEL = 'border bg-card';
const CHIP = 'border bg-background';
const LINE = 'rounded-full bg-border';

type Face = 'sam' | 'taylor' | 'alex' | 'jordan' | 'morgan';

// Each drawing's own background tone.
const TONE: Record<Face, string> = {
  sam: 'bg-sky-100',
  taylor: 'bg-rose-100',
  alex: 'bg-emerald-100',
  jordan: 'bg-amber-100',
  morgan: 'bg-violet-100',
};

function FaceImg({ face, className }: { face: Face; className: string }) {
  return <img src={`/personas/${face}.svg`} alt="" data-personas-face={face} className={`rounded-full ${TONE[face]} ${className}`} />;
}

// The named sample people, each name drawn under its portrait: taylor and
// jordan are women, morgan is a man (the catalog contexts say so).
const NAMED: { face: Face; name: MessageKey }[] = [
  { face: 'taylor', name: 'personas.example.nameA' },
  { face: 'morgan', name: 'personas.example.nameB' },
  { face: 'jordan', name: 'personas.example.nameC' },
];

// The faces around the lock in the hero art: size and spot, in logical sides for RTL.
const RING: { face: Face; size: string; at: string }[] = [
  { face: 'taylor', size: 'size-14', at: 'start-[8%] top-8' },
  { face: 'sam', size: 'size-12', at: 'start-[11%] bottom-6' },
  { face: 'jordan', size: 'size-11', at: 'start-[30%] bottom-3' },
  { face: 'alex', size: 'size-14', at: 'end-[8%] top-7' },
  { face: 'morgan', size: 'size-[60px]', at: 'end-[6%] bottom-5' },
];

export type FirstRunState = 'off' | 'needs_identity' | 'needs_unlock';

const MAIN_ACTION: Record<FirstRunState | 'loading', MessageKey> = {
  loading: 'personas.heading.getStarted',
  off: 'personas.heading.getStarted',
  needs_identity: 'personas.action.setUpVaultPassphrase',
  needs_unlock: 'personas.heading.unlockYourVault',
};

/**
 * `loading`: the engine has not answered yet; the page shows in full and the
 * main button still opens the setup page, which waits for the engine.
 * `base`: where the People page lives (/album/people or /personas).
 */
export function FirstRun({ state, base }: { state: FirstRunState | 'loading'; base: string }) {
  const t = useT();
  const navigate = useNavigate();

  const privacyLink = (
    <a
      href={PERSONAS_PRIVACY_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-primary-text underline underline-offset-2 hover:opacity-80"
    >
      {t('personas.action.howPersonasProtectsYourPrivacy')}
    </a>
  );

  return (
    <div className="px-4 py-6 sm:px-6 sm:py-8 lg:px-10" data-personas-onboarding>
      <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-7">
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-2">
          <div className="flex flex-col items-start gap-4">
            <span className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--brand-text)] ${CHIP}`}>
              <ShieldCheck size={14} aria-hidden />
              {t('personas.label.privateToYou')}
            </span>
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-foreground text-balance">
              {t('personas.heading.knowWhosInYourPhotosAndKeepItToYourself')}
            </h1>
            <p className="max-w-[430px] text-sm leading-relaxed text-muted-foreground">
              {t('personas.description.personasGroupsPhotosOfTheSamePersonFacesAreReadOnYourDevice')}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Button className="h-10 px-5" onClick={() => navigate(`${base}/setup`)} data-personas-continue>
                {t(MAIN_ACTION[state])}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {state === 'needs_identity' && <>{t('vault.description.twoStepsChooseAPassphraseThenSaveYourRecoveryKey')}{' '}</>}
              {privacyLink}
            </p>
          </div>
          <FacesBehindTheLockArt />
        </section>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Explainer
            art={<OnYourDeviceArt finds={t('personas.label.thisDeviceFindsFaces')} stores={t('vault.label.whatDosyaStores')} noFaces={t('personas.label.noFacesNoNames')} />}
            title={t('personas.heading.readOnYourDeviceNotOnOurs')}
            body={t('personas.description.yourBrowserFindsTheFacesAndGroupsThemOnlyALockedResultReachesUs')}
            note={t('personas.description.faceDataNeverLeavesThisDeviceUnencryptedOnlyYouCanReadIt')}
          />
          <Explainer
            art={<OnlyYourKeyArt />}
            title={t('vault.heading.onlyYouHoldTheKey')}
            body={t('personas.description.theNamesYouGiveAreSealedWithYourVaultPassphraseNobodyCanResetIt')}
          />
        </section>

      </div>
    </div>
  );
}

function Explainer(props: { art: ReactNode; title: string; body: string; note?: string }) {
  const t = useT();
  return (
    <article className="flex flex-col gap-4">
      {/* The badge sits on the art but is real text, so screen readers get it too. */}
      <div className="relative">
        {props.art}
        <span
          className={`absolute start-3 top-3 inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--brand-text)] ${CHIP}`}
          data-personas-e2ee-badge
        >
          <ShieldCheck size={14} aria-hidden />
          {t('vault.label.endToEndEncrypted')}
        </span>
      </div>
      <div className="flex flex-col gap-1.5 px-1">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{props.title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{props.body}</p>
        {props.note && (
          <p className="flex items-start gap-1.5 text-sm font-medium leading-relaxed text-foreground">
            <Lock size={14} className="mt-[3px] shrink-0 text-[var(--brand-text)]" aria-hidden />
            {props.note}
          </p>
        )}
      </div>
    </article>
  );
}

// The pictures are decoration: the headings and text carry the meaning, so
// each panel is hidden from screen readers.

/** The Vault lock with sample faces around it, each with a name bar. */
function FacesBehindTheLockArt() {
  return (
    <div aria-hidden className={`relative h-[270px] overflow-hidden rounded-3xl ${PANEL}`} data-personas-hero-art>
      {RING.map((f) => (
        <div key={f.face} className={`absolute flex flex-col items-center gap-1.5 ${f.at}`}>
          <FaceImg face={f.face} className={`${f.size} border`} />
          <span className={`h-1.5 w-10 ${LINE}`} />
        </div>
      ))}
      <div className="absolute inset-x-0 top-[71px] mx-auto flex h-32 w-32 items-center justify-center rounded-[32px] bg-primary text-primary-foreground shadow-[0_14px_30px_rgba(0,0,0,0.22)]">
        <div className="absolute inset-2 rounded-[25px] border border-primary-foreground/20" />
        <Lock size={50} strokeWidth={1.6} />
      </div>
    </div>
  );
}

/** Faces boxed in a browser window here; a locked block without faces or names on the server. */
function OnYourDeviceArt(props: { finds: string; stores: string; noFaces: string }) {
  return (
    <div aria-hidden className={`flex h-[232px] items-center justify-between rounded-[20px] px-4 pt-10 sm:px-7 ${PANEL}`}>
      <div className="flex flex-col items-center gap-2.5">
        {/* A browser window: a title bar with its three dots, a photo with two faces found. */}
        <div className={`flex h-[104px] w-[120px] flex-col overflow-hidden rounded-xl sm:w-[140px] ${CHIP}`}>
          <div className="flex h-5 shrink-0 items-center gap-1 border-b bg-muted px-2">
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />
          </div>
          <div className="flex flex-1 items-center justify-center gap-3 bg-muted/50">
            {(['jordan', 'sam'] as const).map((face) => (
              <span key={face} className="rounded-md border-2 border-[var(--brand-text)] p-0.5">
                <FaceImg face={face} className="size-8" />
              </span>
            ))}
          </div>
        </div>
        <span className="max-w-[140px] text-center text-xs font-medium text-muted-foreground">{props.finds}</span>
      </div>

      <div className="flex flex-col items-center gap-1.5 pb-7 text-muted-foreground">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Lock size={17} strokeWidth={2.2} />
        </div>
        <ArrowRight size={20} className="rtl:-scale-x-100" />
      </div>

      <div className="flex flex-col items-center gap-2.5">
        <div className="flex h-[120px] w-[120px] flex-col gap-1.5 rounded-2xl bg-primary px-3.5 py-3 text-primary-foreground sm:w-[140px]">
          <Server size={16} />
          {/* Hex is the same in every language and every direction. */}
          <span dir="ltr" className="font-mono text-[10.5px] leading-normal opacity-70">3c91 e7b2 0d4e 60a5 f92b ce17 d3b8 48f3</span>
          <span className="mt-auto text-[11.5px] font-semibold leading-tight">{props.noFaces}</span>
        </div>
        <span className="max-w-[140px] text-center text-xs font-medium text-muted-foreground">{props.stores}</span>
      </div>
    </div>
  );
}

/** The Vault passphrase over the named people: only it opens the names. */
function OnlyYourKeyArt() {
  const t = useT();
  return (
    <div aria-hidden className={`flex min-h-[232px] flex-col justify-center gap-2.5 rounded-[20px] px-4 pb-4 pt-12 sm:px-7 ${PANEL}`}>
      <div className={`flex flex-col gap-2 rounded-[14px] px-3 py-2.5 ${CHIP}`}>
        <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium">
          <span className="truncate text-muted-foreground">{t('personas.label.yourVaultPassphrase')}</span>
          <span className="truncate text-[var(--brand-text)]">{t('personas.label.unlocksYourPeople')}</span>
        </div>
        <div className="flex h-[34px] items-center gap-2.5 rounded-[9px] border bg-card px-3 text-foreground">
          <KeyRound size={16} />
          <span className="text-base tracking-[3px]">••••••••••••</span>
        </div>
      </div>
      <ul className="flex flex-wrap justify-center gap-2" data-personas-named>
        {NAMED.map((n) => (
          <li key={n.face} className={`inline-flex h-[30px] items-center gap-1.5 rounded-full pe-2.5 ps-1 text-xs text-foreground ${CHIP}`}>
            <FaceImg face={n.face} className="size-[22px]" />
            {t(n.name)}
          </li>
        ))}
      </ul>
      <span className="inline-flex h-7 max-w-full items-center gap-1.5 self-center rounded-full bg-background px-2.5 text-[11px] font-medium text-muted-foreground">
        <Lock size={12} className="shrink-0" />
        <span className="truncate">{t('personas.label.namesOnlyOpenWithYourKey')}</span>
      </span>
    </div>
  );
}
