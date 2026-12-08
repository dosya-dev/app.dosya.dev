// /album/people and /album/people/setup: the Album People tab, inside the
// Album shell (tabs stay). The same Personas body as /personas
// (pages/personas/people.tsx): the Personas onboarding until Personas is
// ready, then the people grid; /album/people/setup is its step page
// (pages/personas/setup.tsx). Persona links open /personas/:personaId.
import { PersonasPeople } from '@/pages/personas/people';
import { PersonasSetup } from '@/pages/personas/setup';

export default function AlbumPeoplePage({ setup = false }: { setup?: boolean }) {
  return setup ? <PersonasSetup base="/album/people" /> : <PersonasPeople base="/album/people" />;
}
