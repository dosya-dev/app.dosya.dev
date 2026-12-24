import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import * as e2eeClient from '@dosya-dev/e2ee-client';
import {
  setupIdentity,
  unlock as engineUnlock,
  createWorkspace as engineCreateWorkspace,
  openWorkspace as engineOpenWorkspace,
  readWorkspaceName as engineReadWorkspaceName,
  renameWorkspace as engineRenameWorkspace,
  uploadFile as engineUploadFile,
  updateFile as engineUpdateFile,
  deleteEntry as engineDeleteEntry,
  downloadFile as engineDownloadFile,
  listFolderAt as engineListFolderAt,
  commitFolderOps as engineCommitFolderOps,
  openHeadSnapshot as engineOpenHeadSnapshot,
  grantAccess as engineGrantAccess,
  revokeAccess as engineRevokeAccess,
  listMembers as engineListMembers,
  createHighWaterPersistence,
  type ApiClient,
  type Session,
  type Workspace,
  type FileDeps,
  type HeadSnapshot,
} from '@dosya-dev/e2ee-client';
import { api as restApi, apiErrorMessage, ApiError } from '@/api/client';
import { buildE2eeClient, normalizeRecoveryKey } from '@/lib/e2ee/client';
import { saveBytes } from '@/lib/e2ee/save';
import { toast } from '@/lib/toast';
import { t } from '@/lib/i18n';
import { translateExternal } from '@/lib/external-text';
import type { MessageKey } from '@/i18n/keys';
import enMessages from '@/i18n/messages/en.json';
import { openReport } from '@/stores/report-problem';
import { useWorkspace } from '@/stores/workspace';
import { useSession } from '@/stores/session';
import { nameless, onVaultSignOut, VAULT_LIST_KEY } from '@/lib/vault-sign-out';
import { wipePersonasDevice } from '@/lib/personas-device/wipe';
import { stopPersonas } from '@/lib/personas-device/teardown';
import { isAlbumSystemEntry, isIndexableImage } from '@/lib/vault-album/format.generated';
import { StaleWriteError, type VaultFileOps, type VaultFolderEntry } from '@/lib/vault-album/store.generated';
import { albumVaultEnabledFor } from '@/hooks/use-album-vault-enabled';

export type E2eeStatus = 'locked' | 'unlocking' | 'unlocked';
/**
 * `folderId` is the folder an entry is really in. At the top of a Space that
 * can be another one than the one listed: this app keeps its files there in
 * `""`, the phone in `"root"`, and the list shows both. What is done with an
 * entry has to name its own folder.
 */
export type EncryptedEntry = { id: string; name: string; kind: 'file' | 'folder'; folderId?: string };
/** The two folders that together are the top of a Space, this app's own first. */
const TOP_FOLDERS = ['', 'root'];
/**
 * `globalWorkspaceId` (P2e) is the active global storage workspace this Space
 * was scoped to at creation (or `null` for a legacy/unscoped Space) and
 * `shared` is whether this Space was DISCOVERED (shared with us) rather than
 * created by us - BOTH are DISPLAY-ONLY (server-sourced, for Vault grouping).
 * `selfFounded` remains the security-critical, CLIENT-SOURCED anchor - its
 * semantics are UNCHANGED by P2e (see `E2eeEngine.openWorkspace`'s doc
 * comment and `createWorkspace`/`refreshMyWorkspaces` below).
 */
export type KnownWorkspace = {
  id: string;
  /**
   * What this browser shows. The Space carries its own name now (sealed in
   * its root index), and `openWorkspace` reconciles the two.
   */
  name: string;
  selfFounded: boolean;
  globalWorkspaceId: string | null;
  shared: boolean;
  /**
   * True when `name` is a placeholder this browser invented for a Space it
   * discovered rather than created. A placeholder is never written into the
   * Space; a real name is. An entry persisted before this field existed has
   * no `stub`, and is treated as real - which it was, something a person
   * typed here.
   */
  stub?: boolean;
};
export type WorkspaceMember = { userId: string; email: string; ed25519Pub: string; x25519Pub: string };

/**
 * Crypto boundary: everything that touches keys/Session/Workspace lives
 * behind this facade. The store and components only ever see the methods
 * below - never a raw KEK, private key, recovery key, or Session/Workspace
 * value.
 */
/**
 * What confirms a Vault destroy: the account password (a string), or the code
 * mailed by POST /api/e2ee/destroy-request. The code is the only proof an
 * Apple or Google sign-in account has - it was never given a password.
 */
export type DestroyProof = string | { code: string };

export interface E2eeEngine {
  hasIdentity(): Promise<boolean>;
  /** first-time setup; returns the recovery key as hex to show ONCE. */
  setup(passphrase: string): Promise<{ recoveryKeyHex: string }>;
  unlock(passphrase: string): Promise<void>;
  /**
   * Unlock with the recovery key shown once at setup (the hex string
   * `setup()` returned; whitespace and dashes are ignored). Contract 6 of the
   * 2026-09-02 field report: `unlockWithRecoveryKey` in @dosya-dev/e2ee-client.
   */
  unlockWithRecoveryKey(recoveryKey: string): Promise<void>;
  /**
   * Destroy this account's Vault identity, grants and index rows so setup can
   * run again - `DELETE /api/e2ee/user-keys` (Contract 6). Everything
   * encrypted under the old identity becomes unreadable; the caller confirms
   * that with the user first. `totpCode` is required when the account has
   * 2FA (the server answers 400 `2fa_required` otherwise).
   */
  destroyIdentity(proof: DestroyProof, totpCode?: string): Promise<void>;
  lock(): void;
  /**
   * The unlocked identity's X25519 keys (copies), for on-device Personas to
   * open or seal the user's personas key (lib/personas-device/engine-host.ts
   * unlockPersonas). Null while locked. Optional so test engines need not
   * implement it.
   */
  personasIdentity?(): { x25519Pub: Uint8Array; x25519Priv: Uint8Array } | null;
  /**
   * `name` is sealed INTO the Space (its root index), not merely stored in
   * this browser, so every other device reads the same label.
   */
  createWorkspace(id: string, name?: string): Promise<void>;
  /** The open Space's own name, or null for a Space made before names existed. */
  readWorkspaceName(): Promise<string | null>;
  /**
   * The name of a Space that is NOT the open one, without disturbing the open
   * one. Used to fill in a list of Spaces whose labels this browser has never
   * seen, so they do not all read "Space" until each is clicked into.
   */
  readWorkspaceNameById(id: string): Promise<string | null>;
  /** Write a name into the open Space. `null` clears it. */
  renameWorkspace(name: string | null): Promise<void>;
  /**
   * P2e: records that `workspaceId` belongs to `globalWorkspaceId` (the
   * active global storage workspace at creation time) via
   * `PUT /api/e2ee/workspace-scope` - plaintext metadata, not crypto, purely
   * for per-workspace Vault UI grouping. Called right after `createWorkspace`.
   */
  setWorkspaceScope(workspaceId: string, globalWorkspaceId: string): Promise<void>;
  /**
   * `selfFounded` is CALLER-supplied (never derived here from anything the
   * server returns) - see `Workspace.selfFounded`'s doc comment in
   * `workspace.ts`. The store sources this from the caller's OWN persisted
   * `KnownWorkspace.selfFounded`, never from the server's `my-workspaces`.
   */
  openWorkspace(id: string, selfFounded: boolean): Promise<void>;
  /**
   * Hides the Vault album system folder (`.album`, matched by its fixed entry
   * ids, never by name), so every view that lists - browse, pickers,
   * download - is covered by this one filter.
   */
  listFolder(folderId: string): Promise<EncryptedEntry[]>;
  /**
   * `spaceId` is the Space the file goes to: one opened since the Vault was
   * unlocked, but not necessarily the open one any more. An upload names the
   * Space it started in for every file, whatever is opened meanwhile, and
   * null when none was open: then it goes nowhere. Left out, it is the open
   * Space. Locking the Vault ends it at its next step.
   */
  uploadFile(folderId: string, name: string, bytes: Uint8Array, spaceId?: string | null): Promise<{ fileId: string }>;
  downloadFile(folderId: string, entryId: string): Promise<Uint8Array>;
  /** The currently-open workspace's members (email + ed25519 signing pubkey for display/revoke). */
  listMembers(): Promise<WorkspaceMember[]>;
  /** Invite a dosya user (by email) into the currently-open workspace. */
  inviteMember(email: string): Promise<void>;
  /**
   * Revoke a member's access to the currently-open workspace. `ed25519Pub` is
   * their signing pubkey (from `listMembers`). P2d Task 3: this now ROTATES
   * the workspace key (re-keying every file/folder and re-sealing to every
   * remaining member) rather than merely dropping the membership row - it
   * can take noticeably longer on a large workspace, so callers should show
   * `busy` state for the duration.
   */
  revokeMember(userId: string, ed25519Pub: string): Promise<void>;
  /**
   * Discovery (P2c), extended by P2e: every workspace id the caller is
   * currently a member of, per the server, plus the DISPLAY-ONLY
   * `globalWorkspaceId`/`createdByMe` scope hints (see `putWorkspaceScope`'s
   * doc comment - never wired into `selfFounded`).
   */
  listMyWorkspaces(): Promise<{ workspaceId: string; globalWorkspaceId: string | null; createdByMe: boolean }[]>;
  /**
   * The open Space as the Vault album store sees it (B3): unfiltered folder
   * listings and the e2ee-client file calls. Bound to the Space open right
   * now: once another Space is opened, or the Vault locks, every call
   * rejects, so a running backfill can never write into a different Space.
   * Optional so test engines need not implement it.
   */
  albumOps?(me: string): VaultFileOps;
}

/** What `albumOps` calls reject with once the Space they were made for is no longer open. */
export const ALBUM_SPACE_CLOSED = 'e2ee: album space closed';

/** How long album reads may share one verified head (writes drop it at once). */
export const ALBUM_HEAD_REUSE_MS = 2000;

/**
 * `unlockWithRecoveryKey` from @dosya-dev/e2ee-client (Contract 6). Looked up
 * on the module namespace rather than imported by name: the web app builds
 * against the VENDORED bundle in apps/web/vendor, which is re-vendored from
 * packages/e2ee-client after that package ships the export. Until then the
 * function is absent and the recovery path reports itself unavailable
 * instead of failing the whole build.
 */
type RecoveryUnlock = (api: ApiClient, recoveryKey: string) => Promise<Session>;

/**
 * Pull `unlockWithRecoveryKey` off a module namespace, or null when the bundle
 * predates it. Exported and taking the namespace as an argument purely so it
 * can be tested: `vi.mock` cannot express "this export does not exist" - its
 * mocked-module guard throws on any access to an export the factory omitted,
 * which is the exact situation this has to survive.
 */
export function recoveryUnlockFrom(mod: unknown): RecoveryUnlock | null {
  const fn = (mod as { unlockWithRecoveryKey?: unknown } | undefined)?.unlockWithRecoveryKey;
  return typeof fn === 'function' ? (fn as RecoveryUnlock) : null;
}

function vendoredRecoveryUnlock(): RecoveryUnlock | null {
  return recoveryUnlockFrom(e2eeClient);
}

/**
 * Hex of a byte string. Local rather than imported from @dosya-dev/e2ee-core:
 * e2ee-client already inlines its own copy of e2ee-core, and importing the
 * separate bundle for one helper shipped a second 3 MB copy (and a second
 * libsodium WebAssembly instantiation) on the Vault page.
 */
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Where each Space's rollback high-water mark lives between sessions. Not a
 * secret (a version number and a public root hash), so localStorage is fine;
 * what matters is that it outlives the in-memory `Workspace`, so a reload or a
 * Space switch cannot be served a pre-revocation head unnoticed. Storage that
 * throws (private mode, quota) degrades to trust-on-first-use, as before.
 */
const highWaterStore = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    localStorage.setItem(key, value);
  },
};

/**
 * The real engine: wraps `buildE2eeClient()` and holds the in-memory
 * `Session`/`Workspace` in closure - neither is ever exposed to callers.
 */
export function defaultEngine(): E2eeEngine {
  const { api, transport } = buildE2eeClient();
  let session: Session | null = null;
  let ws: Workspace | null = null;
  /**
   * The Spaces opened since the Vault was unlocked, ONE handle each. The
   * screen and every upload into a Space share it: a removed member's old key
   * is replaced there, and the newest head this browser wrote is known there.
   */
  const spaces = new Map<string, Workspace>();
  /** Counts the Spaces asked for, so a slow one never closes the one opened after it. */
  let opens = 0;
  /** Bumped by every upload through the main engine and every Space opened; album head snapshots older than it are not reused. */
  let uploadEpoch = 0;
  const highWater = createHighWaterPersistence(highWaterStore);

  /** The persisted mark to check `id`'s head against, and the hook that keeps it current. */
  async function markOpts(s: Session, id: string) {
    return { highWater: await highWater.load(s, id), onAdvance: highWater.onAdvance(s, id) };
  }

  /** Builds a fresh `FileDeps` for a single call, after asserting we're unlocked with an open workspace. */
  function fileDeps(): FileDeps {
    if (!session || !ws) throw new Error('e2ee: no active workspace');
    return { api, transport, session, ws };
  }

  /** Opening a Space again renews its handle in place, so an upload into it goes on with what was just read. */
  function keep(id: string, fresh: Workspace): Workspace {
    const held = spaces.get(id);
    if (!held) {
      spaces.set(id, fresh);
      return fresh;
    }
    // Read before this browser's own last write, which may have been the
    // removal of a member: the handle already knows better.
    if ((fresh.lastSeen?.version ?? 0) < (held.lastSeen?.version ?? 0)) return held;
    return Object.assign(held, fresh);
  }

  /**
   * `FileDeps` for one change of `space`. It can take long, also because the
   * library lets the changes of one Space wait for each other, so at each
   * step it takes this asks whether the Vault was locked meanwhile: that ends
   * it. Which key is written with is the library's to see to.
   */
  function writeDeps(space: Workspace): FileDeps {
    const s = session;
    if (!s) throw new Error('e2ee: locked');
    const live = () => {
      if (session !== s) throw new Error('e2ee: locked');
    };
    return {
      session: s,
      ws: space,
      transport: {
        ...transport,
        async putChunk(url, bytes) {
          live();
          await transport.putChunk(url, bytes);
        },
      },
      api: {
        ...api,
        async chunkUploadUrl(...args) {
          live();
          return api.chunkUploadUrl(...args);
        },
        async getHead(id) {
          live();
          return api.getHead(id);
        },
        async commit(body) {
          live();
          return api.commit(body);
        },
      },
    };
  }

  return {
    async hasIdentity() {
      return (await api.getUserKeys()) !== null;
    },

    async setup(passphrase) {
      const { session: s, recoveryKey } = await setupIdentity(api, passphrase);
      session = s;
      return { recoveryKeyHex: toHex(recoveryKey) };
    },

    async unlock(passphrase) {
      session = await engineUnlock(api, passphrase);
    },

    async unlockWithRecoveryKey(recoveryKey) {
      const recover = vendoredRecoveryUnlock();
      if (!recover) throw new Error('e2ee: recovery unlock unavailable in this build');
      // Normalised here as well as in the store action: this is the last point
      // before the key reaches the crypto library, and a future caller of the
      // engine should not have to know the rule.
      session = await recover(api, normalizeRecoveryKey(recoveryKey));
    },

    async destroyIdentity(proof, totpCode) {
      const body: { password?: string; code?: string; totp_code?: string } =
        typeof proof === 'string' ? { password: proof } : { code: proof.code };
      if (totpCode) body.totp_code = totpCode;
      // `restApi` is the cookie-authed REST helper; `api` in this closure is
      // the e2ee ApiClient, which has no method for this route.
      await restApi('/api/e2ee/user-keys', { method: 'DELETE', body: JSON.stringify(body) });
      // Only AFTER the server confirms. Dropping the in-memory session first
      // meant a refused destroy (wrong password, missing 2FA code) locked the
      // user out of a Vault that still exists and made them unlock again.
      session = null;
      ws = null;
      spaces.clear();
    },

    lock() {
      session = null;
      ws = null;
      spaces.clear();
    },

    personasIdentity() {
      if (!session) return null;
      const { publicKey, privateKey } = session.identity.x25519;
      return { x25519Pub: publicKey.slice(), x25519Priv: privateKey.slice() };
    },

    async createWorkspace(id, name) {
      if (!session) throw new Error('e2ee: locked');
      const s = session;
      const turn = ++opens;
      const made = await engineCreateWorkspace(api, s, id, {
        ...(name === undefined ? {} : { name }),
        onAdvance: highWater.onAdvance(s, id),
      });
      // Locked meanwhile: the Space exists, but its key is not kept.
      if (session !== s) return;
      spaces.set(id, made);
      if (turn === opens) ws = made;
    },

    async readWorkspaceName() {
      if (!session || !ws) throw new Error('e2ee: no active workspace');
      return engineReadWorkspaceName(api, session, ws);
    },

    async readWorkspaceNameById(id) {
      if (!session) throw new Error('e2ee: locked');
      // A SEPARATE handle, deliberately not assigned to `ws`: reading a label
      // must not close whatever Space the person is looking at. selfFounded
      // stays false (TOFU) exactly as `openWorkspace`'s doc comment requires
      // for a Space this client did not itself create.
      const other = await engineOpenWorkspace(api, session, id, { selfFounded: false, ...(await markOpts(session, id)) });
      return engineReadWorkspaceName(api, session, other);
    },

    async renameWorkspace(name) {
      if (!session || !ws) throw new Error('e2ee: no active workspace');
      const d = writeDeps(ws);
      await engineRenameWorkspace(d.api, d.session, d.ws, name);
    },

    async setWorkspaceScope(workspaceId, globalWorkspaceId) {
      await api.putWorkspaceScope(workspaceId, globalWorkspaceId);
    },

    async openWorkspace(id, selfFounded) {
      if (!session) throw new Error('e2ee: locked');
      const s = session;
      const turn = ++opens;
      // e2ee-core (P2b-log Task 2 fix): `selfFounded` must come from OUR OWN
      // persisted state, never from anything the server returns while
      // opening - see workspace.ts's `openWorkspace` doc comment for why a
      // server-derived value is a forge vector. The store (never this
      // facade) decides the value: true for a workspace this account
      // created, false for one merely discovered/shared (TOFU).
      // The persisted high-water mark is what makes rollback detection
      // survive this fresh handle - see `Workspace.floor` in workspace.ts.
      const fresh = await engineOpenWorkspace(api, s, id, { selfFounded, ...(await markOpts(s, id)) });
      // Locked meanwhile: its key is not kept.
      if (session !== s) throw new Error('e2ee: locked');
      const space = keep(id, fresh);
      uploadEpoch += 1;
      if (turn === opens) ws = space;
    },

    async listFolder(folderId) {
      if (!session || !ws) throw new Error('e2ee: no active workspace');
      // One verified head for both folders of the top.
      const head = await engineOpenHeadSnapshot(api, session, ws);
      const entries: EncryptedEntry[] = [];
      for (const home of TOP_FOLDERS.includes(folderId) ? TOP_FOLDERS : [folderId]) {
        for (const e of (await head.folder(home)).values()) {
          if (!isAlbumSystemEntry(home, e.id)) entries.push({ id: e.id, name: e.name, kind: e.kind, folderId: home });
        }
      }
      return entries;
    },

    async uploadFile(folderId, name, bytes, spaceId) {
      const space = spaceId === undefined ? ws : spaceId && spaces.get(spaceId);
      if (!session || !space) throw new Error('e2ee: no active workspace');
      try {
        const { fileId } = await engineUploadFile(writeDeps(space), folderId, name, bytes);
        return { fileId };
      } finally {
        uploadEpoch += 1;
      }
    },

    async downloadFile(folderId, entryId) {
      return await engineDownloadFile(fileDeps(), folderId, entryId);
    },

    async listMembers() {
      if (!ws) throw new Error('e2ee: no active workspace');
      return await engineListMembers(api, ws);
    },

    async inviteMember(email) {
      if (!session || !ws) throw new Error('e2ee: no active workspace');
      await engineGrantAccess(api, session, ws, email);
    },

    async revokeMember(userId, ed25519Pub) {
      if (!session || !ws) throw new Error('e2ee: no active workspace');
      // P2d Task 3: revokeAccess now ROTATES the workspace key (WK_v1->v2)
      // instead of just appending a remove-entry -- it mutates `ws` IN PLACE
      // (wk/wkVersion/lastSeen) on success, so this facade's closed-over `ws`
      // reference is immediately at v2 for every subsequent call
      // (listFolder/uploadFile/downloadFile) with no re-open needed.
      await engineRevokeAccess(api, session, ws, { userId, ed25519Pub });
    },

    async listMyWorkspaces() {
      return await api.listMyWorkspaces();
    },

    albumOps(me) {
      if (!session || !ws) throw new Error('e2ee: no active workspace');
      const spaceId = ws.workspaceId;
      // The Space's handle, but only while it is the open one: reopening the
      // same Space is fine, while opening another Space or locking makes
      // every call reject (a backfill stops there).
      const bound = (): { session: Session; ws: Workspace } => {
        if (!session || !ws || ws.workspaceId !== spaceId) throw new Error(ALBUM_SPACE_CLOSED);
        return { session, ws };
      };
      const deps = (): FileDeps => {
        const b = bound();
        return { api, transport, session: b.session, ws: b.ws };
      };
      // Reads share one verified head for a moment (see openHeadSnapshot):
      // opening a grid lists the thumbs folder and downloads a few shards,
      // and each of those would otherwise fetch and verify the whole head.
      // Any write drops it, so the next read sees what was just written.
      let snap: { at: number; ws: Workspace; epoch: number; p: Promise<HeadSnapshot> } | null = null;
      const snapshot = (): Promise<HeadSnapshot> => {
        const b = bound();
        if (!snap || snap.ws !== b.ws || snap.epoch !== uploadEpoch || Date.now() - snap.at > ALBUM_HEAD_REUSE_MS) {
          const p = engineOpenHeadSnapshot(api, b.session, b.ws);
          const mine = { at: Date.now(), ws: b.ws, epoch: uploadEpoch, p };
          snap = mine;
          p.catch(() => {
            if (snap === mine) snap = null;
          });
        }
        return snap.p;
      };
      const wrote = () => {
        snap = null;
      };
      const list = async (folderId: string, opts?: { fresh?: boolean }): Promise<VaultFolderEntry[]> => {
        if (opts?.fresh) wrote();
        // An empty map for a folder that does not exist yet - the store's
        // adapter contract.
        const state = await (await snapshot()).folder(folderId);
        return [...state.values()].map((e) => ({ id: e.id, name: e.name, kind: e.kind, contentRef: e.contentRef, timestamp: e.timestamp }));
      };
      return {
        list,
        async ensureFolder(parentId, folderId, name) {
          if ((await list(parentId)).some((e) => e.id === folderId)) return;
          const d = writeDeps(bound().ws);
          try {
            await engineCommitFolderOps(d.api, d.session, d.ws, parentId, [
              { type: 'put', entry: { id: folderId, name, kind: 'folder', contentRef: '', meta: {}, writerId: 'self', timestamp: Date.now() } },
            ]);
          } finally {
            wrote();
          }
        },
        async upload(folderId, name, bytes) {
          try {
            return (await engineUploadFile(writeDeps(bound().ws), folderId, name, bytes)).fileId;
          } finally {
            wrote();
          }
        },
        async update(folderId, entryId, bytes, expectRef) {
          const b = bound();
          const { state } = await engineListFolderAt(api, b.session, b.ws, folderId);
          const current = state.get(entryId)?.contentRef ?? null;
          // The store hands back the contentRef it read; a 16-hex prefix
          // (the index `ref`) is compared as a prefix.
          const same = current !== null && (expectRef.length === 16 ? current.slice(0, 16) === expectRef : current === expectRef);
          if (!same) {
            wrote();
            throw new StaleWriteError();
          }
          try {
            await engineUpdateFile(writeDeps(bound().ws), folderId, entryId, bytes);
          } finally {
            wrote();
          }
        },
        async download(folderId, entryId) {
          return await engineDownloadFile(deps(), folderId, entryId, { snapshot: await snapshot() });
        },
        async remove(folderId, entryId) {
          try {
            await engineDeleteEntry(writeDeps(bound().ws), folderId, entryId);
          } finally {
            wrote();
          }
        },
        canWrite() {
          // A legacy member whose key is not yet confirmed cannot commit.
          return !!session && !!ws && ws.workspaceId === spaceId && !ws.unconfirmedKey;
        },
        me: () => me,
      };
    },
  };
}

interface E2eeState {
  status: E2eeStatus;
  /**
   * The failure as English text, or text from the encryption library / server
   * (library output is shown as is). Kept for callers that read the sentence.
   */
  error: string | null;
  /**
   * The message key behind `error` when the sentence is ours. Screens show
   * `errorText(state)` so it follows the chosen language; the store itself
   * never holds a translated sentence.
   */
  errorKey: MessageKey | null;
  engine: E2eeEngine;
  hasIdentity: boolean | null;
  workspaces: KnownWorkspace[];
  /**
   * The account `workspaces` lists the Spaces of. Somebody else signed in in
   * this browser must not see what they are called (`bindOwner`). Losing an
   * entry that way only ever loses `selfFounded` in the safe direction: a
   * Space found again later opens as trust-on-first-use.
   */
  ownerUserId: string | null;
  activeWorkspaceId: string | null;
  entries: EncryptedEntry[];
  /**
   * Which folder `entries` came from (`listingKey`); '' until the open Space
   * has listed one, null before any Space was opened. The page keeps its own
   * path, and shows `entries` only in the folder they belong to.
   */
  entriesKey: string | null;
  /** The last folder listing failed: the page offers Try again, also when it was left and opened again since. */
  folderFailed: boolean;
  /** The currently-open workspace's members. In-memory only - cleared on lock, never persisted. */
  members: WorkspaceMember[];
  busy: boolean;
  /**
   * How many uploads are running into which folder (`listingKey`), also while
   * another page, folder or Space is on screen. `busy` cannot tell: it is
   * about what the page on screen waits for. In memory only.
   */
  sending: Record<string, number>;
  /** The recovery key, shown ONCE right after setup. Never persisted. */
  recoveryKeyOnce: string | null;
  /** Where `downloadEntry` hands decrypted bytes off to trigger a save. Swappable in tests (no DOM). */
  saver: (name: string, bytes: Uint8Array) => void;

  checkIdentity(): Promise<void>;
  setup(passphrase: string): Promise<void>;
  unlock(passphrase: string): Promise<void>;
  /** Unlock with the recovery key from setup. A failure is reported generically, like `unlock`. */
  unlockWithRecoveryKey(recoveryKey: string): Promise<void>;
  /**
   * Destroy the Vault identity and return to first-time setup. Resolves true
   * on success; on refusal `error` carries the server's sentence (wrong
   * password, missing 2FA code) and the identity is untouched.
   */
  destroyIdentity(proof: DestroyProof, totpCode?: string): Promise<boolean>;
  lock(): void;
  /** `userId` is signed in: the list of another account is dropped, with all else it left in memory. */
  bindOwner(userId: string): void;
  createWorkspace(name: string): Promise<void>;
  openWorkspace(id: string): Promise<void>;
  /** Make this browser's label and the Space's own name agree. Best effort. */
  reconcileWorkspaceName(id: string): Promise<void>;
  /**
   * Fill in the labels for Spaces this browser only knows as placeholders, so
   * a list of them does not read as a column of identical "Space" rows.
   */
  resolveSpaceNames(): Promise<void>;
  /** Set (or with `null` clear) the open Space's name, everywhere. */
  renameWorkspace(id: string, name: string): Promise<void>;
  /**
   * Discover every workspace this account is a member of (P2c), extended by
   * P2e's scope metadata, and merge any not already known - a
   * `createdByMe:false` entry as `{shared:true, selfFounded:false}`, a
   * `createdByMe:true` entry as `{shared:false, selfFounded:false}` - NEVER
   * touching an already-known entry (esp. never downgrading/upgrading its
   * `selfFounded`). `selfFounded` is `false` for EVERY discovered entry,
   * regardless of `createdByMe`: only `createWorkspace` (this client's own
   * act of creation) is allowed to set it `true` - see the CRITICAL security
   * invariant in this module's `openWorkspace`/`E2eeEngine` doc comments.
   */
  refreshMyWorkspaces(): Promise<void>;
  /**
   * This account's OWN Spaces scoped to the active global workspace
   * (`useWorkspace.getState().activeId`) - never-shared entries whose
   * `globalWorkspaceId` matches the active id, plus a legacy/unscoped
   * (`globalWorkspaceId == null`) fallback so pre-P2e Spaces don't vanish.
   */
  mySpacesForActiveWorkspace(): KnownWorkspace[];
  /** Every Space shared WITH this account (`shared:true`), regardless of the active global workspace. */
  sharedSpaces(): KnownWorkspace[];
  refreshFolder(folderId?: string): Promise<void>;
  /** `spaceId`: the Space to upload into, when it is not simply the one open right now. */
  uploadFiles(files: FileList | File[], folderId?: string, spaceId?: string | null): Promise<void>;
  downloadEntry(entryId: string, name: string, folderId?: string): Promise<void>;
  /** Refresh `members` from the currently-open workspace. */
  refreshMembers(): Promise<void>;
  /** Invite a dosya user (by email) into the currently-open workspace, then refresh `members`. */
  inviteMember(email: string): Promise<void>;
  /** Revoke a member's access to the currently-open workspace, then refresh `members`. */
  revokeMember(userId: string, ed25519Pub: string): Promise<void>;
  dismissRecoveryKey(): void;
  /** Test seam: swap in a fake `E2eeEngine`. */
  __setEngine(engine: E2eeEngine): void;
  /** Test seam: swap in a fake saver (production default is the real `saveBytes`, DOM-dependent). */
  __setSaver(saver: (name: string, bytes: Uint8Array) => void): void;
}

/**
 * The API's 412 `e2ee_scope_required` as it reaches the store: e2ee-client's
 * transport throws `e2ee: <route> request failed (<status>)` for any non-2xx
 * (apart from the 409 it treats as a CAS conflict), so the status code in
 * that text is the only signal available here.
 */
function isScopeRequired(e: unknown): boolean {
  return e instanceof Error && /\(412\)/.test(e.message);
}

/** A folder of a Space, as one string to compare (see `entriesKey`). */
export function listingKey(spaceId: string | null, folderId: string): string {
  return `${spaceId ?? ''}:${folderId}`;
}

/** Whether an upload into this Space is running, into whichever of its folders. */
export function isSending(s: Pick<E2eeState, 'sending'>, spaceId: string | null): boolean {
  return spaceId !== null && Object.keys(s.sending).some((key) => key.startsWith(listingKey(spaceId, '')));
}

/**
 * The last question of each kind: which Space to open, which folder to list,
 * the members. Only its answer counts. One that comes in after a newer
 * question, or after a lock, belongs to a screen that is gone.
 */
const asked: {
  space: object | null;
  folder: { spaceId: string | null; folderId: string } | null;
  members: object | null;
} = { space: null, folder: null, members: null };

/** How often the Vault was locked. An upload that began before a lock never goes on after it. */
let locks = 0;

/** From a sign-out until somebody signs in, no answer that still comes in brings a name back into the browser. */
let signedOut = false;

/** The state for a Space that just opened: nothing of the one before it stays on screen. */
function opened(s: Pick<E2eeState, 'activeWorkspaceId'>, id: string): Partial<E2eeState> {
  asked.folder = null;
  asked.members = null;
  return { activeWorkspaceId: id, members: [], busy: false, ...(s.activeWorkspaceId === id ? {} : { entries: [], entriesKey: '', folderFailed: false }) };
}

/**
 * Hands a photo just uploaded into `spaceId` to the Vault album index (B3)
 * when Album is on for that Space. Fire and forget: never awaited, and a
 * failure there never fails the upload. Loaded on demand so the album code
 * stays out of the Vault page's first load.
 */
function indexUploadedPhoto(spaceId: string | null, fileId: string | undefined, folderId: string, name: string, bytes: Uint8Array): void {
  if (!fileId || !isIndexableImage(name)) return;
  // The album works on the open Space only. If that is another one by now,
  // this Space's next backfill finds the photo.
  const isOpen = () => useE2ee.getState().activeWorkspaceId === spaceId;
  const space = useE2ee.getState().workspaces.find((w) => w.id === spaceId);
  if (!isOpen() || !albumVaultEnabledFor(space, useSession.getState().workspaces)) return;
  void import('@/lib/vault-album/uploaded')
    .then((m) => (isOpen() ? m.vaultAlbumUploaded({ fileId, folderId, name, bytes }) : undefined))
    .catch(() => {
      // The photo is uploaded; the index catches up on the next backfill.
    });
}

const EN = enMessages as Record<string, string>;

/** The English text of one of our keys (the `error` field's text). */
const english = (key: MessageKey): string => EN[key];

type Failure = { error: string; errorKey: MessageKey | null };

/** A failure that is one of our own sentences. */
const keyed = (key: MessageKey): Failure => ({ error: english(key), errorKey: key });

/**
 * The engine's own developer-worded errors, which reach `error` when a call is
 * made in the wrong state. Matched exactly; anything else is library output.
 */
const INTERNAL_ERRORS: Record<string, MessageKey> = {
  'e2ee: locked': 'vault.error.e2eeLocked',
  'e2ee: no active workspace': 'vault.error.e2eeNoActiveWorkspace',
  'e2ee: recovery unlock unavailable in this build': 'vault.error.e2eeRecoveryUnlockUnavailableInThisBuild',
};

/**
 * What a thrown error becomes: our own key for the fallback and the engine's
 * internal states, or the text the library / server sent, kept as the value.
 */
function failure(e: unknown, fallback: MessageKey): Failure {
  if (e instanceof Error && e.message) {
    const internal = INTERNAL_ERRORS[e.message];
    if (internal) return keyed(internal);
    return { error: e.message, errorKey: null };
  }
  return keyed(fallback);
}

/**
 * The error to show, in the chosen language. The key only counts while
 * `error` still holds its English text, so an error set directly as text is
 * shown as it is.
 */
export function errorText(s: { error: string | null; errorKey: MessageKey | null }, translate: (k: MessageKey) => string = t): string | null {
  if (s.error === null) return null;
  if (s.errorKey !== null && s.error === english(s.errorKey)) return translate(s.errorKey);
  // Text from @dosya-dev/e2ee-client (or the server) is shown as sent, except
  // the client's own fixed sentences, which the strict matcher recognises.
  return translateExternal(s.error, 'error');
}

/** A Space's name as shown: a placeholder name (not yet read from the Space) follows the language. */
export function spaceLabel(w: Pick<KnownWorkspace, 'name' | 'stub' | 'shared'>, translate: (k: MessageKey) => string = t): string {
  if (w.stub !== true) return w.name;
  if (w.name === 'Shared Space') return translate('vault.status.sharedSpace');
  if (w.name === 'Space') return translate('common.label.space');
  return w.name;
}

export const useE2ee = create<E2eeState>()(
  persist(
    (set, get) => ({
      status: 'locked',
      error: null,
      errorKey: null,
      engine: defaultEngine(),
      hasIdentity: null,
      workspaces: [],
      ownerUserId: null,
      activeWorkspaceId: null,
      entries: [],
      entriesKey: null,
      folderFailed: false,
      members: [],
      busy: false,
      sending: {},
      recoveryKeyOnce: null,
      saver: saveBytes,

      async checkIdentity() {
        try {
          const hasIdentity = await get().engine.hasIdentity();
          set({ hasIdentity, error: null, errorKey: null });
        } catch (e) {
          // We genuinely don't know whether an identity exists - do NOT set
          // `false` here. That would route a transient network blip into the
          // first-time Setup flow, and `setup()` unconditionally upserts new
          // identity keys, silently orphaning any real encrypted workspaces.
          // Leave `hasIdentity` as `null` (unknown) and surface `error` so the
          // gate shows a retry banner instead of Setup.
          set({ hasIdentity: null, ...failure(e, 'vault.error.couldNotCheckEncryptionStatus') });
        }
      },

      async setup(passphrase) {
        set({ busy: true, error: null, errorKey: null });
        try {
          const { recoveryKeyHex } = await get().engine.setup(passphrase);
          set({
            status: 'unlocked',
            hasIdentity: true,
            recoveryKeyOnce: recoveryKeyHex,
            busy: false,
            error: null,
            errorKey: null,
          });
        } catch (e) {
          set({ busy: false, ...failure(e, 'vault.error.couldNotSetUpEncryption') });
        }
      },

      async unlock(passphrase) {
        set({ status: 'unlocking', error: null, errorKey: null, busy: true });
        try {
          await get().engine.unlock(passphrase);
          set({ status: 'unlocked', hasIdentity: true, busy: false, error: null, errorKey: null });
        } catch {
          // The engine throws one opaque error for every failure mode (wrong
          // passphrase, no identity, corrupt record) - surface a single
          // generic message here too, never the engine's own text.
          set({
            status: 'locked',
            busy: false,
            ...keyed('vault.error.incorrectPassphraseOrNoIdentityFound'),
          });
        }
      },

      async unlockWithRecoveryKey(recoveryKey) {
        set({ status: 'unlocking', error: null, errorKey: null, busy: true });
        try {
          // The spacing and dashes belong to however the key was pasted, not
          // to the key - normalised once here, at the boundary every caller
          // (the unlock gate today) goes through.
          await get().engine.unlockWithRecoveryKey(normalizeRecoveryKey(recoveryKey));
          set({ status: 'unlocked', hasIdentity: true, busy: false, error: null, errorKey: null });
        } catch (e) {
          // Same opacity rule as `unlock`: one generic sentence, never the
          // engine's own text - except when the build has no recovery path at
          // all, which is a product state the user should be told about.
          const unavailable = e instanceof Error && e.message.includes('recovery unlock unavailable');
          set({
            status: 'locked',
            busy: false,
            ...keyed(
              unavailable
                ? 'vault.error.recoveryKeyUnlockIsNotAvailableInThisVersion'
                : 'vault.description.thatRecoveryKeyDidNotUnlockYourVault',
            ),
          });
        }
      },

      async destroyIdentity(proof, totpCode) {
        set({ busy: true, error: null, errorKey: null });
        try {
          await get().engine.destroyIdentity(proof, totpCode);
          // The personas key was sealed to the identity that is gone: drop the
          // copy cached on this device too (never throws).
          stopPersonas(); // so nothing running re-persists the key
          await wipePersonasDevice(useSession.getState().user?.id ?? null);
          // Everything the old identity described is gone with it: the
          // persisted Spaces list would otherwise point at grants that no
          // longer exist. hasIdentity=false routes the gate to Setup.
          locks += 1;
          set({
            status: 'locked',
            hasIdentity: false,
            workspaces: [],
            activeWorkspaceId: null,
            entries: [],
            entriesKey: null,
            sending: {},
            members: [],
            recoveryKeyOnce: null,
            busy: false,
            error: null,
            errorKey: null,
          });
          return true;
        } catch (e) {
          set({
            busy: false,
            // The server's sentence (wrong password, missing 2FA code) is shown as sent.
            ...(e instanceof ApiError ? { error: apiErrorMessage(e), errorKey: null } : failure(e, 'vault.error.couldNotDestroyTheVault')),
          });
          return false;
        }
      },

      lock() {
        get().engine.lock();
        locks += 1;
        asked.space = null;
        asked.folder = null;
        asked.members = null;
        set({ status: 'locked', entries: [], entriesKey: null, folderFailed: false, activeWorkspaceId: null, members: [], busy: false, sending: {}, error: null, errorKey: null });
      },

      bindOwner(userId) {
        signedOut = false;
        const before = get().ownerUserId;
        if (before === userId) return;
        if (before === null) {
          set({ ownerUserId: userId });
          return;
        }
        get().lock();
        set({ ownerUserId: userId, workspaces: [], recoveryKeyOnce: null, hasIdentity: null });
      },

      async createWorkspace(name) {
        const ask = (asked.space = {});
        set({ busy: true, error: null, errorKey: null });
        const gw = useWorkspace.getState().activeId;
        const id = crypto.randomUUID();
        try {
          await get().engine.createWorkspace(id, name);
          // From here on it exists and is the Space the engine works on, so
          // the screen says so at once, whatever becomes of the call below.
          set((s) => ({
            // SECURITY: this account created `id` - it is hard-anchored,
            // selfFounded:true, forever (persisted below via `partialize`).
            // A later `refreshMyWorkspaces()` must never downgrade this.
            workspaces: [...s.workspaces, { id, name, selfFounded: true, shared: false, globalWorkspaceId: gw, stub: false }],
            ...(asked.space === ask ? { ...opened(s, id), busy: true } : {}),
          }));
          // P2e: record the workspace→global-workspace association right
          // after creation - plaintext metadata, not crypto (see
          // `setWorkspaceScope`'s doc comment). This is DISPLAY-ONLY: it
          // never feeds `selfFounded` above.
          await get().engine.setWorkspaceScope(id, gw);
          if (asked.space === ask) set({ busy: false });
        } catch (e) {
          set((s) => ({
            // Made, but in no storage workspace: the first upload attaches it.
            workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, globalWorkspaceId: null } : w)),
            ...(asked.space === ask ? { busy: false } : {}),
            ...(asked.space ? failure(e, 'vault.error.couldNotCreateSpace') : {}),
          }));
        }
      },

      async openWorkspace(id) {
        const ask = (asked.space = {});
        set({ busy: true, error: null, errorKey: null });
        try {
          // SECURITY: `selfFounded` comes ONLY from our own persisted
          // `workspaces` list (client-authored - created via createWorkspace,
          // or merged in as false by refreshMyWorkspaces) - NEVER from
          // the server. Default false (safe) for an id we don't recognize at
          // all: a genuinely-shared workspace we haven't discovered yet via
          // refreshMyWorkspaces should still open as TOFU, not founder.
          const known = get().workspaces.find((w) => w.id === id);
          await get().engine.openWorkspace(id, known?.selfFounded ?? false);
          if (asked.space !== ask) return;
          set((s) => opened(s, id));
          void get().reconcileWorkspaceName(id);
        } catch (e) {
          if (asked.space === ask) set({ busy: false, ...failure(e, 'vault.error.couldNotOpenSpace') });
        }
      },

      /**
       * Both directions, and neither of them worth an error message:
       *
       *  - the Space has a name -> show it. This is what stops a Space made
       *    on a phone reading as "Space" in every browser.
       *  - the Space has none and this browser holds a real one -> write it
       *    in, so a Space made before names existed acquires one without
       *    anybody retyping anything.
       *
       * Deliberately not awaited by `openWorkspace`: it is housekeeping, and
       * somebody waiting to see their files should not wait on a label.
       */
      async reconcileWorkspaceName(id) {
        try {
          const remote = await get().engine.readWorkspaceName();
          if (get().activeWorkspaceId !== id) return;
          const known = get().workspaces.find((w) => w.id === id);
          if (!known) return;

          if (remote !== null) {
            if (remote === known.name && known.stub !== true) return;
            set((st) => ({
              workspaces: st.workspaces.map((w) => (w.id === id ? { ...w, name: remote, stub: false } : w)),
            }));
            return;
          }

          if (known.stub === true) return;
          await get().engine.renameWorkspace(known.name);
        } catch {
          // A label is not worth an error over a Space that opened.
        }
      },

      async resolveSpaceNames() {
        // Only the placeholders, and only once each: every one costs a grant
        // fetch, a head fetch and a decrypt. Sequential on purpose - this is
        // background housekeeping behind a list that already renders.
        const pending = get().workspaces.filter((w) => w.stub === true);
        for (const w of pending) {
          try {
            const name = await get().engine.readWorkspaceNameById(w.id);
            if (name === null) continue;
            set((st) => ({
              workspaces: st.workspaces.map((x) => (x.id === w.id ? { ...x, name, stub: false } : x)),
            }));
          } catch {
            // Leave the placeholder. A label is not worth an error.
          }
        }
      },

      async renameWorkspace(id, name) {
        set({ busy: true, error: null, errorKey: null });
        try {
          if (get().activeWorkspaceId !== id) await get().openWorkspace(id);
          // It did not open, and `error` says why. The Space that is open
          // must not get its name.
          if (get().activeWorkspaceId !== id) return;
          await get().engine.renameWorkspace(name);
          set((st) => ({
            workspaces: st.workspaces.map((w) => (w.id === id ? { ...w, name, stub: false } : w)),
            busy: false,
          }));
        } catch (e) {
          set({ busy: false, ...failure(e, 'vault.error.couldNotRenameSpace') });
        }
      },

      async refreshMyWorkspaces() {
        try {
          const mine = await get().engine.listMyWorkspaces();
          set((s) => {
            const known = new Set(s.workspaces.map((w) => w.id));
            // SECURITY: `selfFounded` is ALWAYS `false` here, regardless of
            // the server's `createdByMe` - a discovered entry (one this
            // client did not itself `createWorkspace`) is TOFU, never the
            // hard-anchored founder. `createdByMe`/`globalWorkspaceId` are
            // DISPLAY-ONLY (they drive `shared` + the active-workspace
            // grouping below) - see this module's top-level doc comments and
            // the CRITICAL security invariant in the P2e plan. Do NOT wire
            // `createdByMe` into `selfFounded`.
            const discovered: KnownWorkspace[] = mine
              .filter((m) => !known.has(m.workspaceId))
              .map((m) => ({
                id: m.workspaceId,
                // A placeholder, and marked as one: this browser has never
                // seen the Space's real name. Opening it reads the name the
                // Space itself carries and replaces this.
                name: m.createdByMe ? 'Space' : 'Shared Space',
                globalWorkspaceId: m.globalWorkspaceId,
                shared: !m.createdByMe,
                selfFounded: false,
                stub: true,
              }));
            return discovered.length > 0 ? { workspaces: [...s.workspaces, ...discovered] } : {};
          });
          // The list is already on screen; the labels arrive behind it.
          void get().resolveSpaceNames();
        } catch (e) {
          set({ ...failure(e, 'vault.error.couldNotCheckForSharedSpaces') });
        }
      },

      mySpacesForActiveWorkspace() {
        const activeId = useWorkspace.getState().activeId;
        return get().workspaces.filter(
          (w) => !w.shared && (w.globalWorkspaceId === activeId || w.globalWorkspaceId == null),
        );
      },

      sharedSpaces() {
        return get().workspaces.filter((w) => w.shared);
      },

      async refreshFolder(folderId = '') {
        const spaceId = get().activeWorkspaceId;
        const ask = (asked.folder = { spaceId, folderId });
        set({ busy: true, folderFailed: false, error: null, errorKey: null });
        try {
          const entries = await get().engine.listFolder(folderId);
          if (asked.folder === ask) set({ entries, entriesKey: listingKey(spaceId, folderId), busy: false });
        } catch (e) {
          if (asked.folder === ask) set({ busy: false, folderFailed: true, ...failure(e, 'vault.error.couldNotLoadFolder') });
        }
      },

      async uploadFiles(files, folderId = '', spaceId = get().activeWorkspaceId) {
        // Where the files go is settled here, for all of them. While they are
        // on their way the person may open another Space or folder, switch the
        // storage workspace, or pick more files (which empties a FileList).
        const list = Array.from(files);
        const gw = useWorkspace.getState().activeId;
        const lockedBefore = locks;
        const onScreen = () =>
          locks === lockedBefore && get().activeWorkspaceId === spaceId
          && (asked.folder?.spaceId !== spaceId || asked.folder?.folderId === folderId);
        const send = (name: string, bytes: Uint8Array) => {
          // Also when the Vault is unlocked and the Space open again by now.
          if (locks !== lockedBefore) throw new Error('e2ee: locked');
          return get().engine.uploadFile(folderId, name, bytes, spaceId);
        };
        const key = listingKey(spaceId, folderId);
        const count = (by: 1 | -1) => {
          // A lock ends the uploads and their count. What is counted now began after it.
          if (locks !== lockedBefore) return;
          set((s) => {
            const { [key]: running = 0, ...others } = s.sending;
            return { sending: running + by > 0 ? { ...others, [key]: running + by } : others };
          });
        };
        if (onScreen()) set({ busy: true, error: null, errorKey: null });
        count(1);
        let stored = 0;
        const left: string[] = [];
        let reason: unknown = null;
        try {
          for (const file of list) {
            try {
              const bytes = new Uint8Array(await file.arrayBuffer());
              let uploaded: { fileId: string } | undefined;
              try {
                uploaded = await send(file.name, bytes);
              } catch (e) {
                // A Space with no storage workspace cannot take bytes (the API
                // answers 412 `e2ee_scope_required` from chunk-upload-url or
                // commit). Pre-P2e Spaces and Spaces whose workspace was since
                // deleted are in that state; attach this one to the global
                // workspace the upload began in - where the Vault UI already
                // lists it - and retry once. e2ee-client surfaces only the
                // status code in its error text, so the status is what is
                // matched.
                if (!isScopeRequired(e) || !spaceId || !gw) throw e;
                await get().engine.setWorkspaceScope(spaceId, gw);
                set((s) => ({
                  workspaces: s.workspaces.map((w) => (w.id === spaceId ? { ...w, globalWorkspaceId: gw } : w)),
                }));
                uploaded = await send(file.name, bytes);
              }
              stored++;
              indexUploadedPhoto(spaceId, uploaded?.fileId, folderId, file.name, bytes);
            } catch (e) {
              // The lock ended them all. Otherwise the next file has its own chance.
              if (locks !== lockedBefore) throw e;
              left.push(file.name);
              reason ??= e;
            }
          }
          if (stored > 0 && onScreen()) await get().refreshFolder(folderId);
          if (stored > 0) toast.success(t('vault.feedback.uploaded'), list.length === 1 ? list[0].name : t('vault.feedback.filescountFiles', { fileCount: stored }));
          if (left.length > 0) throw reason;
        } catch (e) {
          if (locks !== lockedBefore) {
            // The lock ended it, whatever the file on its way failed with.
            const text = t('vault.error.lockedBeforeEveryFileWasUploaded', { count: list.length - stored });
            toast.error(t('common.error.uploadFailed'), text, { duration: 10_000 });
            return;
          }
          const failed = failure(e, 'vault.error.couldNotUploadFile');
          const msg = errorText(failed) ?? failed.error;
          // Another folder's screen is not the place for it: the toast tells.
          if (onScreen()) set({ busy: false, ...failed });
          const named = list.length === 1 ? msg : `${left.slice(0, 3).join(', ')}${left.length > 3 ? ', …' : ''}: ${msg}`;
          toast.error(t('common.error.uploadFailed'), named, { action: { label: t('common.error.report'), onClick: () => openReport({ errorMessage: failed.error }) } });
        } finally {
          count(-1);
        }
      },

      async downloadEntry(entryId, name, folderId = '') {
        set({ busy: true, error: null, errorKey: null });
        try {
          const bytes = await get().engine.downloadFile(folderId, entryId);
          get().saver(name, bytes);
          set({ busy: false });
          toast.success(t('vault.feedback.downloaded'), name);
        } catch (e) {
          const failed = failure(e, 'vault.error.couldNotDownloadFile');
          set({ busy: false, ...failed });
          toast.error(t('common.error.downloadFailed'), errorText(failed) ?? failed.error);
        }
      },

      async refreshMembers() {
        const ask = (asked.members = {});
        set({ busy: true, error: null, errorKey: null });
        try {
          const members = await get().engine.listMembers();
          if (asked.members === ask) set({ members, busy: false });
        } catch (e) {
          if (asked.members === ask) set({ busy: false, ...failure(e, 'vault.error.couldNotLoadMembers') });
        }
      },

      async inviteMember(email) {
        set({ busy: true, error: null, errorKey: null });
        try {
          await get().engine.inviteMember(email);
          await get().refreshMembers();
          set({ busy: false });
          toast.success(t('vault.feedback.invited'), email);
        } catch (e) {
          // The engine's directory-lookup failure is worded for a developer
          // ("that user has no E2EE identity"); surface a friendly,
          // user-facing message instead of leaking that phrasing verbatim.
          const failed =
            e instanceof Error && e.message.includes('no E2EE identity')
              ? keyed('vault.label.thatUserHasnTSetUpEncryptionYet')
              : failure(e, 'vault.error.couldNotInviteThatUser');
          set({ busy: false, ...failed });
          toast.error(t('vault.error.inviteFailed'), errorText(failed) ?? failed.error);
        }
      },

      async revokeMember(userId, ed25519Pub) {
        set({ busy: true, error: null, errorKey: null });
        try {
          await get().engine.revokeMember(userId, ed25519Pub);
          await get().refreshMembers();
          set({ busy: false });
          toast.success(t('vault.feedback.accessRevoked'));
        } catch (e) {
          const failed = failure(e, 'vault.error.couldNotRevokeThatMember');
          set({ busy: false, ...failed });
          toast.error(t('common.error.revokeFailed'), errorText(failed) ?? failed.error);
        }
      },

      dismissRecoveryKey() {
        set({ recoveryKeyOnce: null });
      },

      __setEngine(engine) {
        set({ engine });
      },

      __setSaver(saver) {
        set({ saver });
      },
    }),
    {
      name: VAULT_LIST_KEY,
      // The KEK/Session/private keys/recovery key live in memory ONLY -
      // never write them (or the engine instance itself) to localStorage.
      // Persist ONLY the non-secret workspace id+name+selfFounded+
      // globalWorkspaceId+shared hints (selfFounded is itself the
      // client-authored anchor `openWorkspace` relies on - see its doc
      // comment above - so it MUST persist here; globalWorkspaceId/shared
      // are P2e's DISPLAY-ONLY grouping hints, equally non-secret - plain
      // ids, no key material). `members` is likewise in-memory only (cleared
      // on lock/workspace switch) and deliberately excluded: this is an
      // ALLOWLIST, so it drops anything not named here regardless.
      // `ownerUserId` is the account the list belongs to - an id, not a secret.
      partialize: (state) => ({
        workspaces: signedOut ? state.workspaces.map(nameless) : state.workspaces,
        ownerUserId: state.ownerUserId,
      }),
    },
  ),
);

onVaultSignOut(() => {
  signedOut = true;
  useE2ee.getState().lock();
  useE2ee.setState((s) => ({ workspaces: s.workspaces.map(nameless), recoveryKeyOnce: null, hasIdentity: null }));
});

// The page can stay loaded from one account to the next.
const bindSignedIn = () => {
  const userId = useSession.getState().user?.id;
  if (userId) useE2ee.getState().bindOwner(userId);
};
bindSignedIn();
useSession.subscribe(bindSignedIn);
