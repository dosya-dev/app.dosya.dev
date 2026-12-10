import { useState } from 'react';
import { spaceLabel, type KnownWorkspace } from '@/stores/e2ee';
import { useT } from '@/lib/i18n';
import { ChevronLeft, ChevronRight, Files, FolderLock, Images, Plus, SquareLibrary, Users, type LucideIcon } from 'lucide-react';
import type { MessageKey } from '@/i18n/keys';
import { ErrorState } from '@/components/ui/error-state';

export type VaultView = 'files' | 'photos' | 'albums';

/** The views of the open Space when Album in Vault is on (B3). */
export const VAULT_VIEWS: { view: VaultView; key: MessageKey; icon: LucideIcon }[] = [
  { view: 'files', key: 'vault.album.files', icon: Files },
  { view: 'photos', key: 'vault.album.photos', icon: Images },
  { view: 'albums', key: 'vault.album.albums', icon: SquareLibrary },
];

/**
 * The Vault's left Space menu - the vertical counterpart to the horizontal
 * Space chips EncryptedBrowser used to render inline. Deliberately mirrors
 * FilesSidebar's shell (w-48 / w-12 collapsed, border-e, localStorage-persisted
 * collapse, md-and-up only) so /vault and /files read as the same product.
 *
 * Purely presentational: every Space list, the active id, and both actions are
 * props. EncryptedBrowser stays the single owner of that state because it also
 * owns the breadcrumb `folderPath`, which has to reset in the same click that
 * switches Spaces - splitting the two would let a stale breadcrumb survive a
 * switch.
 *
 * Below `md` this renders nothing; EncryptedBrowser falls back to the chip row
 * there, so Spaces never become unreachable on a phone.
 *
 * `views` (Album in Vault on): "Files", "Photos" and "Albums" rows indented
 * under the active Space. Absent, the menu is exactly as before.
 *
 * `spacesError` (the Space list failed to load): a compact error line with
 * Try again (`onRetrySpaces`) under "My Spaces", in place of "No Spaces yet".
 */
export function VaultSidebar({
  mySpaces,
  sharedSpaces,
  activeId,
  onSelect,
  onNewSpace,
  views,
  spacesError,
  onRetrySpaces,
}: {
  mySpaces: KnownWorkspace[];
  sharedSpaces: KnownWorkspace[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewSpace: () => void;
  views?: { active: VaultView; onSelect: (v: VaultView) => void };
  spacesError?: string | null;
  onRetrySpaces?: () => void;
}) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem('dosya_vault_sidebar_collapsed') === '1',
  );

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('dosya_vault_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  };

  return (
    <div
      className={`${collapsed ? 'w-12' : 'w-48'} shrink-0 border-e md:flex flex-col overflow-hidden transition-all duration-200 hidden`}
    >
      {/* Collapse toggle */}
      <div className="flex items-center justify-end px-2 py-2 shrink-0">
        <button
          onClick={toggleCollapse}
          className="size-6 rounded flex items-center justify-center hover:bg-muted"
          title={collapsed ? t('common.action.expand') : t('common.action.collapse')}
        >
          {collapsed
            ? <ChevronRight className="size-3.5 text-muted-foreground rtl:-scale-x-100" />
            : <ChevronLeft className="size-3.5 text-muted-foreground rtl:-scale-x-100" />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-3">
        {/* My Spaces */}
        <div className={collapsed ? 'px-1.5' : 'px-3'}>
          {collapsed ? (
            <button
              onClick={onNewSpace}
              className="w-full flex items-center justify-center py-2 rounded-md text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              title={t('vault.action.newSpace')}
            >
              <Plus className="size-4" />
            </button>
          ) : (
            <div className="flex items-center gap-1.5 mb-1.5">
              <FolderLock className="size-3 text-muted-foreground" />
              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider flex-1">
                {t('vault.label.mySpaces')}
              </span>
              <button
                onClick={onNewSpace}
                className="relative size-4 rounded flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground after:absolute after:-inset-1"
                title={t('vault.action.newSpace')}
                aria-label={t('vault.action.newSpace')}
              >
                <Plus className="size-3" />
              </button>
            </div>
          )}

          {spacesError && !collapsed && (
            <SpacesError text={spacesError} onRetry={onRetrySpaces} />
          )}
          {mySpaces.length === 0 ? (
            !collapsed && !spacesError && <p className="text-[11px] text-muted-foreground/60 ps-4.5">{t('vault.empty.noSpacesYet')}</p>
          ) : (
            <div className="space-y-0.5">
              {mySpaces.map((ws) => (
                <div key={ws.id}>
                  <SpaceButton
                    workspace={ws}
                    active={ws.id === activeId}
                    collapsed={collapsed}
                    onClick={() => onSelect(ws.id)}
                  />
                  {views && ws.id === activeId && <ViewRows views={views} collapsed={collapsed} />}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Shared with me - hidden entirely when nothing is shared, matching
            the chip row's behaviour. */}
        {sharedSpaces.length > 0 && (
          <div className={`mt-4 ${collapsed ? 'px-1.5' : 'px-3'}`}>
            {collapsed ? (
              <div className="mx-1 mb-1.5 border-t" />
            ) : (
              <div className="flex items-center gap-1.5 mb-1.5">
                <Users className="size-3 text-muted-foreground" />
                <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider flex-1">
                  {t('vault.label.sharedWithMe')}
                </span>
              </div>
            )}
            <div className="space-y-0.5">
              {sharedSpaces.map((ws) => (
                <div key={ws.id}>
                  <SpaceButton
                    workspace={ws}
                    active={ws.id === activeId}
                    collapsed={collapsed}
                    onClick={() => onSelect(ws.id)}
                  />
                  {views && ws.id === activeId && <ViewRows views={views} collapsed={collapsed} />}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The Space list failed to load: one compact line with Try again. Shared with the small-screen chip row. */
export function SpacesError({ text, onRetry, className }: { text: string; onRetry?: () => void; className?: string }) {
  const t = useT();
  const title = t('vault.error.couldNotCheckForSharedSpaces');
  return <ErrorState inline title={title} description={text === title ? null : text} onRetry={onRetry} className={className} />;
}

/** Files / Photos / Albums under the active Space. Collapsed, icons with the name as a tooltip. */
function ViewRows({ views, collapsed }: { views: { active: VaultView; onSelect: (v: VaultView) => void }; collapsed: boolean }) {
  const t = useT();
  return (
    <div className={`mt-0.5 space-y-0.5 ${collapsed ? '' : 'ps-4'}`} data-vault-view-rows>
      {VAULT_VIEWS.map(({ view, key, icon: Icon }) => {
        const on = views.active === view;
        return (
          <button
            key={view}
            type="button"
            data-vault-view={view}
            aria-current={on ? 'page' : undefined}
            // Collapsed, the row is an icon only: it still needs its name.
            aria-label={collapsed ? t(key) : undefined}
            title={t(key)}
            onClick={() => views.onSelect(view)}
            className={`w-full flex items-center gap-2 rounded-md text-xs transition-colors ${collapsed ? 'justify-center py-1.5' : 'px-2.5 py-1'} ${
              on ? 'bg-muted/70 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
            }`}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            {!collapsed && <span className="truncate flex-1 text-start">{t(key)}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** One Space row. Collapsed, it degrades to an initial-letter tile with the name as a tooltip. */
function SpaceButton({
  workspace, active, collapsed, onClick,
}: { workspace: KnownWorkspace; active: boolean; collapsed: boolean; onClick: () => void }) {
  const t = useT();
  const label = spaceLabel(workspace, t);
  if (collapsed) {
    return (
      <button
        onClick={onClick}
        title={label}
        className={`w-full flex items-center justify-center py-2 rounded-md text-xs font-semibold transition-colors ${
          active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
        }`}
      >
        {label.charAt(0).toUpperCase() || '?'}
      </button>
    );
  }

  return (
    <button
      onClick={onClick}
      title={label}
      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors ${
        active
          ? 'bg-muted font-semibold text-foreground'
          : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
      }`}
    >
      <FolderLock className="size-3.5 shrink-0" />
      <span className="truncate flex-1 text-start">{label}</span>
    </button>
  );
}
