import type { KnownWorkspace } from '@/stores/e2ee';

/** Where the Vault store keeps its list of Spaces between visits. */
export const VAULT_LIST_KEY = 'dosya_e2ee';

/**
 * A Space without what somebody called it. The Space carries its own name, and
 * gives it to whoever can open it. The rest of the entry says nothing about
 * what is in there, and `selfFounded` must not be lost: that this account made
 * the Space is known only here (see `Workspace.selfFounded` in e2ee-client).
 */
export function nameless(w: KnownWorkspace): KnownWorkspace {
  return { ...w, name: w.shared ? 'Shared Space' : 'Space', stub: true };
}

let inThisTab: (() => void) | null = null;

/**
 * The store says here how it signs out, once it is loaded. It is not imported
 * for that: it brings the encryption library along, and most pages never open
 * the Vault.
 */
export function onVaultSignOut(fn: () => void): void {
  inThisTab = fn;
}

/**
 * Nobody is signed in any more: the Vault is locked, and the next person at
 * this browser cannot read what the Spaces are called.
 */
export function signOutOfVault(): void {
  inThisTab?.();
  try {
    const kept = localStorage.getItem(VAULT_LIST_KEY);
    if (kept === null) return;
    try {
      const list = JSON.parse(kept) as { state: { workspaces: KnownWorkspace[] } };
      list.state.workspaces = list.state.workspaces.map(nameless);
      localStorage.setItem(VAULT_LIST_KEY, JSON.stringify(list));
    } catch {
      localStorage.removeItem(VAULT_LIST_KEY);
    }
  } catch { /* a browser that stores nothing has nothing to forget */ }
}
