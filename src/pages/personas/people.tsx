// The Personas body, shared by /personas (beside the Files bar) and the Album
// People tab (/album/people, inside the Album shell).
//
// The engine's status picks the screen. Until it answers: the onboarding
// (first-run.tsx), visible from the first frame rather than a blank spinner.
// off / needs_identity / needs_unlock: the first run (first-run.tsx), which
// shows every visit until Personas is ready (there is no "seen" flag: the
// Vault passphrase step can not be skipped); its button opens <base>/setup
// (setup.tsx). ready: the progress card over
// the grid (grid.tsx), or one persona (persona.tsx) when `personaId` is set.
// Persona links go to /personas/:personaId.
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ScanFace, Settings } from 'lucide-react';
import type { PersonasEngine } from '@dosya-dev/personas-engine';
import { PersonasProgressCard } from '@/components/personas/progress-card';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { useT } from '@/lib/i18n';
import { personasReaderSupported, usePersonasEngine } from '@/lib/personas-device/engine-host';
import type { ReadyStatus } from '@/lib/personas-progress';
import { useWorkspace } from '@/stores/workspace';
import { FirstRun } from './first-run';
import { PersonasGrid } from './grid';
import { PersonaView } from './persona';

/** `base`: where this People page lives (/personas or /album/people); its setup page is <base>/setup. */
export function PersonasPeople({ personaId, base = '/personas' }: { personaId?: string; base?: string }) {
  const t = useT();
  const wsId = useWorkspace((s) => s.activeId);
  const { engine, status, error, refresh } = usePersonasEngine(wsId);

  if (!engine || (!status && !error)) return <FirstRun key={wsId} state="loading" base={base} />;
  if (!status) {
    return (
      <ErrorState icon={ScanFace} title={t('personas.error.couldNotLoadPersonas')} onRetry={refresh} />
    );
  }
  if (status.state !== 'ready') return <FirstRun key={wsId} state={status.state} base={base} />;
  if (personaId) return <PersonaView key={`${wsId}:${personaId}`} wsId={wsId} personaId={personaId} engine={engine} status={status} />;
  return <PersonasOn key={wsId} engine={engine} status={status} />;
}

/**
 * Personas ready: the progress card (this device's reading) over the grid,
 * named first. `status` is a new object after every engine change, so the
 * list is read from the engine again then.
 */
function PersonasOn({ engine, status }: { engine: PersonasEngine; status: ReadyStatus }) {
  const t = useT();
  const supported = personasReaderSupported();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- status is the engine's change signal
  const personas = useMemo(() => engine.listPersonas(), [engine, status]);
  const reading = supported && !status.paused && (status.total === null || status.read < status.total);

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="mb-6 flex flex-wrap items-start gap-3">
        <h1 className="flex-1 min-w-0 text-xl font-semibold tracking-tight">{t('common.label.personas')}</h1>
        <Link to="/personas/settings" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          <Settings aria-hidden="true" />
          {t('personas.action.personasSettings')}
        </Link>
      </div>
      <div className="mb-6 empty:hidden">
        <PersonasProgressCard status={status} supported={supported} onPause={(p) => engine.setPaused(p)} />
      </div>
      {personas.length === 0 && !reading && <EmptyState icon={ScanFace} cards="rows" title={t('personas.heading.noPeopleYet')} description={t('personas.empty.whenWeFindFacesInYourPhotosPeopleShowUpHere')} />}
      {(personas.length > 0 || reading) && <PersonasGrid engine={engine} personas={personas} reading={reading} />}
    </div>
  );
}
