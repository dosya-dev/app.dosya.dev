// <base>/setup: the Personas step on its own page, opened by the onboarding's
// main button (first-run.tsx), the way the Vault intro hands over to its setup
// card. <base> is /album/people (inside the Album shell) or /personas. It shows
// the step for the engine's state, centred, with a link back to the onboarding:
//
// - loading (engine not answered yet): a small loading indicator.
// - off: "Start reading on this device" (engine.turnOn). Free on every plan;
//   nobody else has to agree.
// - needs_identity: the Vault setup form (components/e2ee/unlock-gate.tsx). The
//   new Vault identity seals the user's personas key.
// - needs_unlock: the Vault unlock form (passphrase or recovery key). When the
//   Vault is already unlocked in this tab there is nothing to type and Personas
//   opens at once.
// - ready: back to the people grid (<base>), replacing this entry. A direct
//   visit while ready lands there too. After a fresh Vault setup it waits until
//   the one-time recovery key dialog is dismissed.
//
// After a Vault setup or unlock, unlockPersonas(wsId) hands the identity to the
// engine, which opens (or creates) the personas key and caches it on this
// device; the page then moves on through the engine's status.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ChevronLeft, Loader2, ScanFace } from 'lucide-react';
import type { PersonasEngine } from '@dosya-dev/personas-engine';
import { RecoveryKeyDialog, SetupCard, UnlockCard } from '@/components/e2ee/unlock-gate';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { unlockPersonas, usePersonasEngine } from '@/lib/personas-device/engine-host';
import { errorText, useE2ee } from '@/stores/e2ee';
import { useWorkspace } from '@/stores/workspace';
import type { FirstRunState } from './first-run';

const STEP_HEADING: Record<FirstRunState | 'loading', MessageKey> = {
  loading: 'personas.heading.getStarted',
  off: 'personas.heading.getStarted',
  needs_identity: 'personas.heading.setYourVaultPassphrase',
  needs_unlock: 'personas.heading.unlockYourVault',
};

export function PersonasSetup({ base }: { base: string }) {
  const t = useT();
  const wsId = useWorkspace((s) => s.activeId);
  const { engine, status, error, refresh } = usePersonasEngine(wsId);
  const recoveryKeyShowing = useE2ee((s) => !!s.recoveryKeyOnce);

  if (engine && !status && error) {
    return (
      <EmptyState
        icon={ScanFace}
        title={t('personas.error.couldNotLoadPersonas')}
        actions={<Button variant="outline" size="sm" onClick={refresh}>{t('common.action.tryAgain')}</Button>}
      />
    );
  }
  if (status?.state === 'ready' && !recoveryKeyShowing) return <Navigate to={base} replace />;
  const state: FirstRunState | 'loading' = !engine || !status ? 'loading' : status.state === 'ready' ? 'needs_identity' : status.state;
  return <SetupStep key={wsId} wsId={wsId} base={base} state={state} engine={engine} />;
}

/** The centred step for `state`, under a link back to the onboarding. */
export function SetupStep({ wsId, base, state, engine }: {
  wsId: string;
  base: string;
  state: FirstRunState | 'loading';
  engine: Pick<PersonasEngine, 'turnOn'> | null;
}) {
  const t = useT();
  return (
    <div className="px-4 py-6 sm:px-6 sm:py-8" data-personas-setup>
      <div className="mx-auto flex w-full max-w-md flex-col gap-6">
        <Link to={base} className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
          {t('common.action.goBack')}
        </Link>
        <section className="flex flex-col items-center gap-4 rounded-3xl border bg-card px-4 py-8 sm:px-8">
          <h1 className="text-xl font-semibold tracking-tight text-foreground text-center">{t(STEP_HEADING[state])}</h1>
          <div className="flex w-full flex-col items-center" data-personas-step={state}>
            {state === 'loading' && (
              <div className="flex justify-center py-6" role="status" aria-label={t('common.status.loading')}>
                <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
              </div>
            )}
            {state === 'off' && engine && <StartReading engine={engine} />}
            {state === 'needs_identity' && <VaultStep wsId={wsId} mode="setup" />}
            {state === 'needs_unlock' && <VaultStep wsId={wsId} mode="unlock" />}
          </div>
        </section>
      </div>
      {/* Setup shows the one-time recovery key here (the /vault page is not mounted). */}
      <RecoveryKeyDialog />
    </div>
  );
}

function StartReading({ engine }: { engine: Pick<PersonasEngine, 'turnOn'> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const start = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await engine.turnOn();
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <div className="flex flex-col items-center gap-3">
      <Button size="lg" disabled={busy} onClick={() => void start()}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        {t('personas.action.startReadingOnThisDevice')}
      </Button>
      {failed && <p role="alert" className="text-sm text-destructive">{t('personas.error.somethingWentWrongTryAgain')}</p>}
    </div>
  );
}

/**
 * The Vault setup or unlock form, then the hand-over to Personas: as soon as
 * the Vault is unlocked in this tab (just now, or already), unlockPersonas
 * runs once. A failure says so with a retry; the Vault stays unlocked.
 */
function VaultStep({ wsId, mode }: { wsId: string; mode: 'setup' | 'unlock' }) {
  const t = useT();
  const vaultStatus = useE2ee((s) => s.status);
  const error = useE2ee((s) => errorText(s, t));
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  const open = useCallback(async () => {
    setOpening(true);
    setFailed(false);
    try {
      await unlockPersonas(wsId);
    } catch {
      setFailed(true);
    }
    setOpening(false);
  }, [wsId]);

  useEffect(() => {
    if (vaultStatus !== 'unlocked' || started.current) return;
    started.current = true;
    void open();
  }, [vaultStatus, open]);

  const unlocked = vaultStatus === 'unlocked';
  return (
    <div className="w-full max-w-sm flex flex-col items-stretch gap-4 text-start">
      <p className="text-sm leading-normal text-muted-foreground text-center">
        {mode === 'setup' ? t('personas.description.personasUsesYourVaultPassphrase') : t('personas.description.unlockWithYourVaultPassphrase')}
      </p>
      {!unlocked && (mode === 'setup' ? <SetupCard error={error} /> : <UnlockCard error={error} />)}
      {unlocked && opening && (
        <div className="flex justify-center py-4" role="status" aria-label={t('common.status.loading')}>
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      )}
      {unlocked && failed && (
        <div className="flex flex-col items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{t('personas.error.somethingWentWrongTryAgain')}</p>
          <Button variant="outline" size="sm" onClick={() => void open()}>{t('common.action.tryAgain')}</Button>
        </div>
      )}
    </div>
  );
}
