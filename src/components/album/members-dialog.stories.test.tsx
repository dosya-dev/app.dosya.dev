// The two share dialogs against a small server that does not stand still: people join and leave the workspace, another
// window edits the same list, answers come late, out of order or not at all. Whatever happens, a save changes what was
// changed on this screen and nothing else, and nothing that was changed here is lost on the way.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const { MembersDialog, rosterQueryKey } = await import('./members-dialog');
const { ShareDialog } = await import('@/components/music/share-dialog');
const { useAlbum } = await import('@/hooks/use-albums');
const { useWorkspace } = await import('@/stores/workspace');
const { ApiError } = await import('@/api/client');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

type Role = 'viewer' | 'contributor' | 'editor';
/** Who has access, by user id; everyone in the workspace stands under ''. */
type Access = Map<string, Role>;
interface Entry { principal_type: 'user' | 'workspace'; principal_id: string; role: Role }
const ROLES: Role[] = ['viewer', 'contributor', 'editor'];
const PEOPLE = ['ann', 'bea', 'can', 'dee', 'eve'];
const access = (list: Entry[]): Access => new Map(list.map((m) => [m.principal_type === 'workspace' ? '' : m.principal_id, m.role]));
const entries = (a: Access): Entry[] => [...a].map(([id, role]) => (id === '' ? { principal_type: 'workspace', principal_id: 'ws_1', role } : { principal_type: 'user', principal_id: id, role }));
const text = (a: Access) => [...a].map(([id, role]) => `${id || 'everyone'}:${role}`).sort().join(' ');
const random = (seed: number) => { let s = seed; return () => { s = (s * 48271) % 2147483647; return s / 2147483647; }; };

let root: Root | null = null;
let el: HTMLDivElement | null = null;
function close() { if (root) act(() => root!.unmount()); el?.remove(); document.body.innerHTML = ''; root = null; el = null; }
afterEach(close);
const flush = () => act(async () => { for (let i = 0; i < 2; i++) await new Promise((r) => setTimeout(r, 0)); });
const q = <T extends Element>(s: string) => document.body.querySelector<T>(s);
const setValue = async (field: HTMLSelectElement | HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  await flush();
};
const click = async (e: Element) => { await act(async () => { (e as HTMLElement).click(); }); await flush(); };

/** How to read and use each dialog. */
const DIALOGS = {
  album: {
    dialog: '[data-testid="album-members-dialog"]', theSwitch: '[data-testid="album-everyone-switch"]', save: '[data-testid="album-members-save"]',
    everyoneRole: () => q<HTMLSelectElement>('[aria-label="Role for Everyone in this workspace"]'),
    people: () => [...document.body.querySelectorAll<HTMLInputElement>('input[data-user]')].filter((b) => b.checked).map((b) => b.dataset.user!),
    role: (id: string) => q(`input[data-user="${id}"]`)?.closest('li')?.querySelector('select') ?? null,
    add: async (id: string) => { const b = q<HTMLInputElement>(`input[data-user="${id}"]`); if (b && !b.checked) await click(b); },
    remove: async (id: string) => { await click(q(`input[data-user="${id}"]`)!); },
  },
  music: {
    dialog: '[data-testid="share-dialog"]', theSwitch: '[data-testid="share-everyone-switch"]', save: '[data-testid="share-done"]',
    everyoneRole: () => q<HTMLSelectElement>('[data-testid="share-everyone-role"]'),
    people: () => [...document.body.querySelectorAll<HTMLElement>('[data-person]')].map((li) => li.dataset.person!),
    role: (id: string) => q<HTMLSelectElement>(`[data-person="${id}"] select`),
    add: async (id: string) => {
      const field = q<HTMLInputElement>('[data-testid="share-invite-input"]'); // not there while the names could not be read
      if (field) await setValue(field, id);
      const b = q(`[data-invite="${id}"]`);
      if (b) await click(b);
    },
    remove: async (id: string) => { await setValue(q<HTMLSelectElement>(`[data-person="${id}"] select`)!, 'remove'); },
  },
};

describe.each(['album', 'music'] as const)('%s share dialog', (kind) => {
  const ui = DIALOGS[kind];

  it('a save changes what was changed on the screen, and nothing else, in any order of answers', async () => {
    useWorkspace.setState({ activeId: 'ws_1' });
    const seen = { saved: 0, refused: 0, failed: 0 };
    for (let story = 1; story <= 20; story++) {
      const next = random(story * 7919);
      const pick = <T,>(a: readonly T[]) => a[Math.floor(next() * a.length)];
      const log: string[] = [];
      let broken: Error | null = null; // kept, because the dialog takes what the server throws for a failed save
      const check = (got: string, want: string, what: string) => {
        if (got !== want) throw (broken ??= new Error(`story ${story}: ${what}: [${got}] instead of [${want}]\n${log.join('\n')}`));
      };

      // The server. A read is answered with what it held when it was asked or when the answer leaves, a save is carried out when it is answered.
      let stored: Access = new Map([['bea', 'viewer'], ['can', 'editor']]);
      let team = ['u_me', 'ann', 'bea', 'can'];
      const waiting: { what: 'names' | 'list' | 'save'; base: number | null; answer: (ok: boolean) => void }[] = [];
      // What was changed here: how it stood on the screen before, and what it was changed to (null: taken off).
      let changes = new Map<string, { was: Role | undefined; to: Role | null }>();
      let sent: { changes: typeof changes; base: number } | null = null;
      let base = 0; // counts the lists the changes were made on
      let refused: number | null = null; // while a refusal is being answered: the list it was about

      const settle = (body: { members: Entry[]; base: Entry[] }) => {
        const before = access(body.base); const wanted = access(body.members);
        const strangers = [...wanted.keys()].filter((id) => id !== '' && !before.has(id) && !team.includes(id));
        if (strangers.length > 0) {
          seen.refused++;
          log.push(`  refused: ${strangers}`);
          for (const id of strangers) { const c = changes.get(id); if (c) c.to = null; }
          refused = sent!.base;
          throw new ApiError(400, JSON.stringify({ ok: false, error: 'Not a member of this workspace', code: 'not_in_workspace', user_ids: strangers }));
        }
        const expected = new Map(stored);
        for (const [id, { was, to }] of sent!.changes) {
          if (to === (was ?? null)) continue;
          if (to === null) expected.delete(id); else if (was === undefined || expected.has(id)) expected.set(id, to);
        }
        for (const id of before.keys()) if (!wanted.has(id)) stored.delete(id);
        for (const [id, role] of wanted) if (!before.has(id) || (before.get(id) !== role && stored.has(id))) stored.set(id, role);
        for (const id of stored.keys()) if (id !== '' && !team.includes(id)) { stored.delete(id); expected.delete(id); }
        check(text(stored), text(expected), 'stored after a save');
        seen.saved++;
        return { ok: true, members: entries(stored) };
      };
      apiMock.mockReset();
      apiMock.mockImplementation((url: string, init?: RequestInit) => new Promise((resolve, reject) => {
        const what = init?.method === 'PUT' ? 'save' as const : url.startsWith('/api/team') ? 'names' as const : 'list' as const;
        const asked = { now: entries(stored), names: [...team] }; const late = next() < 0.5;
        const read: (typeof waiting)[number] = { what, base: what === 'list' ? refused : null, answer: (ok) => {
          const { now, names } = late ? { now: entries(stored), names: [...team] } : asked;
          if (!ok) { reject(new Error('offline')); return; }
          if (what === 'save') { try { resolve(settle(JSON.parse(String(init!.body)))); } catch (e) { reject(e); } return; }
          if (what === 'names') { resolve({ ok: true, members: names.map((id) => ({ user_id: id, name: id, email: `${id}@example.com`, avatar_url: null })) }); return; }
          if (read.base !== null && read.base === base) { // the list a refused save goes on from
            base++;
            for (const [id, c] of changes) {
              const is = access(now).get(id);
              // What was put back as it stood is no change, and a new role brings nobody back.
              if (c.to === (c.was ?? null) || (c.to !== null && c.was !== undefined && is === undefined)) changes.delete(id); else c.was = is;
            }
          }
          resolve({ ok: true, access: 'owner', members: now, album: { id: 'alb_1', created_by: 'u_me', title: 'Summer', kind: 'album' } });
        } };
        waiting.push(read);
      }));

      let setOpen: (o: boolean) => void = () => {};
      let isOpen = false;
      const Page = () => {
        const album = useAlbum(kind === 'album' ? 'alb_1' : null);
        const [open, set] = useState(false);
        setOpen = set; isOpen = open;
        if (kind === 'music') return <ShareDialog list={{ id: 'l1', created_by: 'u_me', kind: 'playlist', title: 'Mix' } as never} open={open} onOpenChange={set} />;
        return album.data ? <MembersDialog open={open} onOpenChange={set} albumId="alb_1" ownerId="u_me" members={album.data.members} /> : null;
      };
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } } });
      el = document.createElement('div');
      document.body.appendChild(el);
      root = createRoot(el);
      await act(async () => { root!.render(<QueryClientProvider client={qc}><Page /></QueryClientProvider>); });
      const answer = async (w: (typeof waiting)[number], ok: boolean) => {
        waiting.splice(waiting.indexOf(w), 1);
        log.push(`${w.what} ${ok ? 'arrives' : 'fails'}`);
        const was = seen.saved;
        await act(async () => { w.answer(ok); });
        await flush();
        if (broken) throw broken;
        refused = null;
        if (w.what !== 'save') return;
        sent = null;
        if (!ok) seen.failed++;
        check(String(isOpen), String(seen.saved === was), 'dialog open after a save');
      };
      await flush();
      while (waiting.length > 0) await answer(waiting[0], true);

      /** Whose names this window has. */
      const known = () => (qc.getQueryData<{ user_id: string }[]>(rosterQueryKey('ws_1')) ?? []).map((m) => m.user_id);
      const screen = (): Access => {
        const out: Access = new Map(ui.people().map((id) => [id, ui.role(id)!.value as Role]));
        if (q(ui.theSwitch)!.getAttribute('aria-checked') === 'true') out.set('', ui.everyoneRole()!.value as Role);
        return out;
      };
      /** One change on the screen, by the person in front of it. */
      const change = async (id: string, how: () => Promise<unknown>) => {
        const before = screen();
        await how();
        const after = screen();
        if (text(before) === text(after)) return;
        if (sent) check(text(after), text(before), 'screen while a save runs');
        log.push(`here: ${id || 'everyone'} ${before.get(id) ?? 'off'} -> ${after.get(id) ?? 'off'}`);
        const c = changes.get(id);
        if (c) c.to = after.get(id) ?? null; else changes.set(id, { was: before.get(id), to: after.get(id) ?? null });
      };

      /** As when the person comes back to this window: the list, but not the names. */
      const readAgain = async () => {
        log.push('the list is read again');
        await act(async () => { void qc.invalidateQueries({ queryKey: kind === 'album' ? ['albums', 'ws_1', 'alb_1'] : ['music', 'ws_1'] }); });
        await flush();
      };

      for (let step = 0; step < 40; step++) {
        const x = next();
        if (!isOpen && x < 0.7) {
          log.push('opens');
          base++;
          changes = new Map();
          await act(async () => { setOpen(true); });
          await flush();
        } else if (x < 0.28) {
          if (waiting.length > 0) { const w = pick(waiting); await answer(w, next() < 0.75); }
        } else if (x < 0.3) {
          // Not while a list is on its way for it: what an answer does after the dialog was closed has its own test.
          if (isOpen && !sent && !waiting.some((w) => w.base !== null)) { log.push('closes'); await act(async () => { setOpen(false); }); await flush(); }
        } else if (x < 0.55) {
          if (!q(ui.dialog) || q<HTMLButtonElement>(ui.theSwitch)!.disabled) continue;
          const on = screen(); const addable = known().filter((id) => id !== 'u_me' && !on.has(id));
          const id = pick(addable.length > 0 && next() < 0.5 ? addable : ['', ...PEOPLE]);
          if (id === '' && next() < 0.6) await change('', () => click(q(ui.theSwitch)!));
          else if (id === '') { if (on.has('')) { const role = pick(ROLES); await change('', () => setValue(ui.everyoneRole()!, role)); } }
          else if (!on.has(id)) await change(id, () => ui.add(id));
          else if (next() < 0.5) await change(id, () => ui.remove(id));
          else { const role = pick(ROLES); await change(id, () => setValue(ui.role(id)!, role)); }
        } else if (x < 0.7) {
          const b = q<HTMLButtonElement>(ui.save);
          if (sent || !b || b.disabled) continue;
          const addedHere = [...changes].filter(([id, c]) => c.was === undefined && c.to && team.includes(id)).map(([id]) => id);
          if (addedHere.length > 0 && next() < 0.7) team = team.filter((p) => p !== addedHere[0]); // leaves just before
          log.push(`saves [${text(screen())}] in the workspace: ${team}`);
          sent = { changes: new Map([...changes].map(([id, c]) => [id, { ...c }])), base };
          await click(b);
        } else if (x < 0.78) { // another window
          const id = pick(['', ...PEOPLE.filter((p) => team.includes(p))]);
          stored = new Map(stored);
          if (stored.has(id) && next() < 0.5) stored.delete(id); else stored.set(id, pick(ROLES));
          log.push(`elsewhere: [${text(stored)}]`);
        } else if (x < 0.92) {
          const outside = PEOPLE.filter((p) => !team.includes(p));
          const joins = outside.length > 0 && next() < 0.7;
          const id = pick(joins ? outside : PEOPLE.filter((p) => team.includes(p)));
          stored = new Map(stored);
          const added = joins && next() < 0.6; // and is given access elsewhere
          if (joins) { team = [...team, id]; if (added) stored.set(id, pick(ROLES)); }
          else { team = team.filter((p) => p !== id); if (next() < 0.5) stored.delete(id); } // or their row is left over
          log.push(`in the workspace: ${team}, elsewhere: [${text(stored)}]`);
          if (added && next() < 0.7) await readAgain();
        } else await readAgain();
        if (!isOpen || !q(ui.dialog)) continue;
        const now = screen();
        for (const [id, { was, to }] of changes) {
          if (to !== (was ?? null) && (id === '' || known().includes(id))) check(now.get(id) ?? 'off', to ?? 'off', `${id || 'everyone'} on the screen, changed here`);
        }
      }
      close();
      qc.clear();
    }
    // The stories are worth something only when all of this happens in them.
    expect(Object.values(seen).every((n) => n >= 3), JSON.stringify(seen)).toBe(true);
  }, 120_000);
});
