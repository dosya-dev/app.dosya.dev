// /personas, /personas/setup and /personas/:personaId, for every signed-in member.
//
// Personas runs on this device (lib/personas-device/engine-host.ts); the body
// (people.tsx) is the same one the Album People tab renders: the first run
// until the engine is ready, then the grid or one persona. The Files sections
// sidebar stays, as on /map and /file-requests, with Personas lit.
import { useNavigate, useParams } from 'react-router-dom';
import { FilesSidebar } from '@/components/files-sidebar';
import { filterNavParams, groupNavParams } from '@/lib/files-params';
import { PersonasPeople } from './people';
import { PersonasSetup } from './setup';

export default function PersonasPage({ setup = false }: { setup?: boolean }) {
  const navigate = useNavigate();
  const { personaId } = useParams();

  return (
    <div className="flex h-full overflow-hidden">
      <FilesSidebar
        onFilterChange={(filter) => navigate(`/files?${filterNavParams(new URLSearchParams(), filter)}`)}
        onFavouriteClick={() => navigate('/files')}
        onGroupClick={(groupId) => navigate(`/files?${groupNavParams(new URLSearchParams(), groupId)}`)}
      />
      <div className="flex-1 min-w-0 overflow-y-auto">
        {setup ? <PersonasSetup base="/personas" /> : <PersonasPeople personaId={personaId} />}
      </div>
    </div>
  );
}
