import { useState, useEffect, useRef, useLayoutEffect, useCallback } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarGroupContent,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarHeader, SidebarFooter,
  useSidebar,
} from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Progress } from '@/components/ui/progress';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  LayoutDashboard, FolderOpen, Upload, Share2, Users, Settings,
  ChevronsUpDown, Plus, Check, Loader2, Plug, Lock, LayoutGrid,
} from 'lucide-react';
import { api, API_BASE } from '@/api/client';
import { useWorkspace } from '@/stores/workspace';
import { useSession, type SessionWorkspace } from '@/stores/session';
import { usePermissions, permissionsQueryKey } from '@/hooks/use-permissions';
import { useQueryClient } from '@tanstack/react-query';
import { RemoteDownloadIndicator } from '@/components/layout/remote-download-indicator';
import { CloudImportIndicator } from '@/components/layout/cloud-import-indicator';
import { RcloneImportIndicator } from '@/components/layout/rclone-import-indicator';
import { TakeoutImportIndicator } from '@/components/layout/takeout-import-indicator';
import { formatBytes } from '@/lib/billing/cart-math';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

type Workspace = SessionWorkspace;

// A stable empty list for the render before the boot gate's answer lands, so
// effects keyed on `workspaces` do not re-run on every render.
const EMPTY_WORKSPACES: Workspace[] = [];

// `perm` is the page-access permission that reveals the entry. The six
// access_* keys existed in the role editor since migration 0008 and were read
// by nothing at all - here or on the server - so a viewer with "Access Upload"
// switched off still saw Uploads in this list and got a 403 on arrival. Items
// with no `perm` (Vault, Integrations) are per-user surfaces, not workspace
// pages, and are not role-gated.
// `title` is a catalog key; Vault is a product name (no entry, the same in every language).
const navItems: { title?: MessageKey; name?: string; url: string; icon: typeof Lock; perm?: string }[] = [
  { title: 'common.heading.dashboard', url: '/', icon: LayoutDashboard, perm: 'access_dashboard' },
  { title: 'common.heading.files', url: '/files', icon: FolderOpen, perm: 'access_files' },
  { title: 'common.heading.uploads', url: '/uploads', icon: Upload, perm: 'access_upload' },
  { title: 'common.heading.shared', url: '/shared', icon: Share2, perm: 'access_shared' },
  { name: 'Vault', url: '/vault', icon: Lock },
];

const workspaceItems: { title: MessageKey; url: string; icon: typeof Lock; perm?: string }[] = [
  { title: 'common.heading.team', url: '/teams', icon: Users, perm: 'access_team' },
  { title: 'common.heading.integrations', url: '/integrations', icon: Plug },
  { title: 'common.heading.settings', url: '/settings', icon: Settings, perm: 'access_settings' },
];

// Fast labels for the built-in roles so the header doesn't flash before the
// roles list resolves; custom roles fall back to their fetched name.
const ROLE_LABELS: Record<string, MessageKey> = {
  role_owner: 'common.label.owner',
  role_admin: 'common.label.admin',
  role_member: 'common.label.member',
  role_viewer: 'common.label.viewer',
};

// Match the profile-page nav treatment: xs muted text, active = accent pill
// (accent-foreground text over a green pill). The pill background itself is a
// single absolutely-positioned div that slides between items on navigation, so
// the active button's own background always stays transparent - in both the
// expanded sidebar and the icon rail. Pressed (active:) overrides keep the
// shadcn base from flashing bg-sidebar-accent (saturated green in this theme)
// on click.
const NAV_BTN_CLASS =
  'gap-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground ' +
  'active:bg-muted/50 active:text-foreground ' +
  'data-active:bg-transparent data-active:font-medium data-active:text-accent-foreground ' +
  'data-active:hover:bg-transparent data-active:hover:text-accent-foreground ' +
  'data-active:active:bg-transparent data-active:active:text-accent-foreground';

export function DashboardSidebar() {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();
  const { activeId, setActiveId } = useWorkspace();
  const { can, rootFolderId, rootFolderName } = usePermissions();
  // Filled by the boot gate (dashboard-layout.tsx). This used to be a second
  // GET /api/workspaces of its own on every mount.
  const workspaces = useSession((s) => s.workspaces) ?? EMPTY_WORKSPACES;
  const workspacesLoaded = useSession((s) => s.workspaces !== null);
  const fetchWorkspaces = useSession((s) => s.fetchWorkspaces);
  const [roleName, setRoleName] = useState<string | null>(null);

  // Sliding active pill: measure the active menu button and glide one shared
  // indicator to it whenever the route changes. It runs in the icon rail too -
  // a collapsed menu button is exactly as wide as the pill's inset-s-2/inset-e-2
  // inset, so the same element fits both widths.
  const { state: sidebarState } = useSidebar();
  const contentRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);
  // True while the rail itself is opening/closing. See the tracking effect.
  const [settling, setSettling] = useState(false);

  const measure = useCallback(() => {
    const c = contentRef.current;
    if (!c) return;
    const el = c.querySelector<HTMLElement>('[data-active]');
    if (!el) { setPill(null); return; }
    const cRect = c.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const next = { top: r.top - cRect.top + c.scrollTop, height: r.height };
    setPill((p) => (p && p.top === next.top && p.height === next.height ? p : next));
  }, []);

  useLayoutEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [location.pathname, measure]);

  // Collapsing the rail moves the items under the pill: the "Workspace" group
  // label animates to -mt-8 over the same 200ms the sidebar takes to narrow, so
  // everything below it slides up. Measuring once at the start would leave the
  // pill parked at the old row until the next navigation. Re-measure every
  // frame for that window instead, with the pill's own transition switched off
  // so it rides the layout exactly rather than chasing 200ms behind it.
  useLayoutEffect(() => {
    setSettling(true);
    let raf = requestAnimationFrame(function tick() {
      measure();
      raf = requestAnimationFrame(tick);
    });
    const done = window.setTimeout(() => {
      cancelAnimationFrame(raf);
      measure();
      setSettling(false);
    }, 260);
    return () => { cancelAnimationFrame(raf); clearTimeout(done); };
  }, [sidebarState, measure]);

  const activeWs = workspaces.find((w) => w.id === activeId);
  const roleLabel = activeWs
    ? (ROLE_LABELS[activeWs.role_id] ? t(ROLE_LABELS[activeWs.role_id]) : roleName ?? t('common.label.member'))
    : '';

  // Bumped whenever the workspace icon changes, to break the browser's cache on
  // the icon URL - it is a fixed path, so a refetch alone still paints the old
  // image.
  const [iconVersion, setIconVersion] = useState(0);

  // Refetch the list into the session store.
  const loadWorkspaces = useCallback(async (background = false) => {
    try {
      await fetchWorkspaces(background);
    } catch { /* keep whatever the store holds */ }
  }, [fetchWorkspaces]);

  // Only with nothing loaded yet (the boot's list failed, or this is rendered
  // without the boot gate) does this fetch on its own; otherwise the boot's
  // answer is used as-is. What kept the list away from the boot is often still
  // there a moment later (the request limit, a server error, no network), so
  // it asks until it has one: at once, then less and less often.
  useEffect(() => {
    if (workspacesLoaded) return;
    let stopped = false;
    let timer: number | undefined;
    let pause = 5_000;
    const ask = async (background: boolean) => {
      await loadWorkspaces(background);
      if (stopped) return;
      timer = window.setTimeout(() => void ask(true), pause);
      pause = Math.min(pause * 2, 60_000);
    };
    void ask(false);
    return () => { stopped = true; clearTimeout(timer); };
  }, [workspacesLoaded, loadWorkspaces]);

  // Heal a missing selection to the first workspace, as the boot gate does.
  useEffect(() => {
    if (!activeId && workspaces.length > 0) setActiveId(workspaces[0].id);
  }, [activeId, workspaces, setActiveId]);

  // Settings renames the workspace and swaps its icon through its own fetch, so
  // this list used to sit on whatever it loaded at mount - the switcher kept the
  // old name and icon until a full page reload. Same `dosya:*-changed` idiom the
  // files sidebar already uses for favourites and groups.
  // The caller's permission map is dropped on the same event: it is the one
  // signal the app has that something about the workspace changed underneath
  // this session, and a 60s-stale map is what shows a control that then 403s.
  const queryClient = useQueryClient();
  useEffect(() => {
    const onChanged = () => {
      setIconVersion((v) => v + 1);
      void loadWorkspaces();
      if (activeId) void queryClient.invalidateQueries({ queryKey: permissionsQueryKey(activeId) });
    };
    window.addEventListener('dosya:workspace-changed', onChanged);
    return () => window.removeEventListener('dosya:workspace-changed', onChanged);
  }, [loadWorkspaces, activeId, queryClient]);

  // Resolve the current user's role name (covers custom roles, not just built-ins)
  useEffect(() => {
    if (!activeId || !activeWs) { setRoleName(null); return; }
    if (ROLE_LABELS[activeWs.role_id]) { setRoleName(null); return; }
    (async () => {
      try {
        const data = await api<{ ok: boolean; roles?: { id: string; name: string }[] }>(`/api/roles?workspace_id=${activeId}`);
        const match = data.roles?.find((r) => r.id === activeWs.role_id);
        setRoleName(match?.name ?? null);
      } catch { setRoleName(null); }
    })();
  }, [activeId, activeWs?.role_id]);

  // Workspace-switch overlay: shown for at least 2s while the new workspace's
  // data loads underneath, so the swap doesn't feel like an abrupt jump.
  const [switchingWs, setSwitchingWs] = useState<Workspace | null>(null);

  const switchWorkspace = (id: string) => {
    if (id === activeId) return;
    const target = workspaces.find((w) => w.id === id) ?? null;
    setSwitchingWs(target);
    setActiveId(id);
    // Land on the dashboard so it refetches for the new workspace - no hard reload.
    navigate('/');
    window.setTimeout(() => setSwitchingWs(null), 2000);
  };

  // The active workspace's own figures, which /api/workspaces already
  // carries: its bytes against its ceiling (the admin cap when one is set,
  // the owner's entitlement when not) - the same pair the dashboard's ring
  // shows. This used to be a GET /api/billing/status per load - six D1
  // statements plus two Stripe calls for a paying customer, for one bar -
  // and it showed the signed-in user's own account total under whichever
  // workspace happened to be active.
  const storage = activeWs?.storage ?? null;
  const storagePct = storage && storage.total > 0 ? Math.min(100, Math.round((storage.used / storage.total) * 100)) : 0;
  const storageColor = storagePct > 90 ? '#ef4444' : storagePct > 70 ? '#D97706' : '#22c55e';

  return (
    <>
    {/* Workspace-switch splash (min 2s) */}
    {switchingWs && (
      <div className="fixed inset-0 z-9999 bg-background flex flex-col items-center justify-center gap-4 animate-in fade-in duration-200">
        <div
          className="flex h-16 w-16 items-center justify-center rounded-2xl text-xl font-bold text-white animate-in zoom-in-75 duration-300"
          style={{ background: switchingWs.icon_color }}
        >
          {switchingWs.icon_initials}
        </div>
        <div className="text-center">
          <p className="text-sm font-semibold"><bdi>{switchingWs.name}</bdi></p>
          <p className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1.5">
            <Loader2 className="size-3 animate-spin" /> {t('common.status.switchingWorkspace')}
          </p>
        </div>
      </div>
    )}
    <Sidebar collapsible="icon">
      {/* Workspace switcher */}
      <SidebarHeader className="px-2 pt-2 pb-0 group-data-[collapsible=icon]:px-0">
        <DropdownMenu>
          <DropdownMenuTrigger className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
            <div className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 cursor-pointer hover:bg-muted/60 transition-colors group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:justify-center">
              {activeWs ? (
                <>
                  <div className={`flex h-8 w-8 items-center justify-center rounded-md text-[11px] font-bold text-white shrink-0 overflow-hidden ${activeWs.icon_image_url ? 'bg-muted' : ''}`} style={activeWs.icon_image_url ? undefined : { background: activeWs.icon_color }}>
                    {activeWs.icon_image_url
                      ? <img src={`${API_BASE}/api/workspaces/${activeWs.id}/icon?v=${iconVersion}`} alt="" className="w-full h-full object-cover" />
                      : activeWs.icon_initials}
                  </div>
                  <div className="min-w-0 flex-1 text-start group-data-[collapsible=icon]:hidden">
                    <p className="truncate text-sm font-medium leading-tight" dir="auto">{activeWs.name}</p>
                    {/* A folder-confined member sees a workspace that looks
                        half empty - correctly, but with nothing anywhere
                        saying why. Their listings, search and dashboard are
                        all scoped to one folder, so name it here rather than
                        leave them to conclude files went missing. */}
                    <p className="truncate text-[11px] leading-tight text-muted-foreground">
                      {rootFolderId
                        ? `${roleLabel} · ${rootFolderName ?? t('common.label.oneFolder')}`
                        : roleLabel}
                    </p>
                  </div>
                  <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground shrink-0 group-data-[collapsible=icon]:hidden" />
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{t('common.status.loading.loading')}</p>
              )}
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-2 py-1.5">{t('common.label.yourWorkspaces')}</p>
            {workspaces.map((ws) => (
              <DropdownMenuItem key={ws.id} onClick={() => switchWorkspace(ws.id)} className="gap-2.5">
                <div className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[10px] font-bold text-white shrink-0" style={{ background: ws.icon_color }}>
                  {ws.icon_initials}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs leading-tight" dir="auto">{ws.name}</p>
                  {ws.storage && ws.storage.total > 0 && (
                    <p className="text-[10px] leading-tight text-muted-foreground">
                      {t('common.action.formattedvalueFreeOfStoragetotal', { free: formatBytes(Math.max(0, ws.storage.free ?? ws.storage.total - ws.storage.used)), total: formatBytes(ws.storage.total) })}
                    </p>
                  )}
                </div>
                {ws.id === activeId && <Check className="size-3 text-(--brand-text)" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {/* The item IS the link: one menu item, not a menu item inside a link. */}
            <DropdownMenuItem className="gap-2" render={<Link to="/workspaces" />}>
              <div className="w-6 h-6 rounded-[5px] bg-muted flex items-center justify-center shrink-0">
                <LayoutGrid className="size-3 text-muted-foreground" />
              </div>
              <span className="text-xs text-muted-foreground">{t('common.action.workspaceDashboard')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem className="gap-2" render={<Link to="/create-workspace" />}>
              <div className="w-6 h-6 rounded-[5px] bg-muted flex items-center justify-center shrink-0">
                <Plus className="size-3 text-muted-foreground" />
              </div>
              <span className="text-xs text-muted-foreground">{t('common.action.createNewWorkspace')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarHeader>

      <SidebarContent ref={contentRef} className="relative">
        {/* Sliding active-item pill - the sidebar's only navigation motion, in
            both the expanded panel and the icon rail. */}
        {pill && (
          <div
            aria-hidden
            data-slot="sidebar-active-pill"
            className={`absolute inset-s-2 inset-e-2 rounded-md bg-accent ${
              settling ? '' : 'transition-[top,height] duration-200 ease-out'
            }`}
            style={{ top: pill.top, height: pill.height }}
          />
        )}
        {/* One landmark for both lists. Each entry is a single link (the
            menu button rendered as the router Link), and the current page's
            entry says so with aria-current. */}
        <nav aria-label={t('common.accessibility.mainMenu')} className="flex flex-col">
        {/* Main nav */}
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.filter((item) => (!item.perm || can(item.perm))).map((item) => (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton render={<Link to={item.url} />} className={NAV_BTN_CLASS} isActive={location.pathname === item.url || (item.url !== '/' && location.pathname.startsWith(item.url))}>
                    <item.icon className="size-4" />
                    <span>{item.title ? t(item.title) : item.name}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {/* Workspace nav */}
        <SidebarGroup className="mt-2">
          <SidebarGroupLabel className="px-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('common.label.workspace')}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {workspaceItems.filter((item) => !item.perm || can(item.perm)).map((item) => (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton render={<Link to={item.url} />} className={NAV_BTN_CLASS} isActive={location.pathname === item.url || location.pathname.startsWith(item.url + '/')}>
                    <item.icon className="size-4" />
                    <span>{t(item.title!)}</span>
                    {item.url === '/integrations' && (
                      <span className="ms-auto flex items-center gap-1">
                        <RemoteDownloadIndicator />
                        <CloudImportIndicator />
                        <RcloneImportIndicator />
                        <TakeoutImportIndicator />
                      </span>
                    )}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        </nav>
      </SidebarContent>

      {/* Storage widget */}
      <SidebarFooter className="px-4 py-3 border-t group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center">
        {storage ? (
          <>
            {/* Expanded: linear bar */}
            <div className="group-data-[collapsible=icon]:hidden">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="min-w-0 truncate text-xs text-muted-foreground" title={t('common.label.storage')}>{t('common.label.storage')}</span>
                <span className="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground">{formatBytes(storage.used)} / {formatBytes(storage.total)}</span>
              </div>
              <Progress
                value={Math.min(storagePct, 100)}
                label={t('common.label.storage')}
                valueText={`${formatBytes(storage.used)} / ${formatBytes(storage.total)}`}
                className="mb-1.5 **:data-[slot=progress-track]:bg-border **:data-[slot=progress-indicator]:bg-(--storage-color)"
                style={{ '--storage-color': storageColor } as React.CSSProperties}
              />
              {storagePct >= 80 && (
                <p className={`text-[10px] font-medium ${storagePct >= 95 ? 'text-destructive' : 'text-warning'}`}>
                  {storagePct >= 95 ? t('common.description.storageAlmostFullUpgradeYourPlan') : t('common.label.mathroundRemaining', { MathRound: Math.round(100 - storagePct) })}
                </p>
              )}
              <p className="text-[10px] text-muted-foreground mt-1"><bdi>{activeWs?.name}</bdi></p>
            </div>
            {/* Collapsed: circle progress */}
            <div className="hidden group-data-[collapsible=icon]:block">
              <Tooltip>
                <TooltipTrigger aria-label={`${t('common.label.storage')}: ${formatBytes(storage.used)} / ${formatBytes(storage.total)}`}>
                  <svg width="32" height="32" viewBox="0 0 36 36" className="cursor-default" aria-hidden="true">
                    <circle cx="18" cy="18" r="14" fill="none" stroke="var(--border)" strokeWidth="3" />
                    <circle
                      cx="18" cy="18" r="14" fill="none"
                      stroke={storageColor}
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray={`${Math.min(storagePct, 100) * 0.88} 88`}
                      transform="rotate(-90 18 18)"
                    />
                    <text x="18" y="19.5" textAnchor="middle" fontSize="8" fontWeight="600" fill="currentColor" className="text-muted-foreground">
                      {Math.round(storagePct)}%
                    </text>
                  </svg>
                </TooltipTrigger>
                <TooltipContent side="inline-end">
                  <div className="text-xs leading-relaxed">
                    <p className="font-semibold">{formatBytes(storage.used)} / {formatBytes(storage.total)}</p>
                    <p className="opacity-70"><bdi>{activeWs?.name}</bdi></p>
                  </div>
                </TooltipContent>
              </Tooltip>
            </div>
          </>
        ) : (
          <p className="text-[11px] text-muted-foreground">{t('common.status.loading.loading')}</p>
        )}
      </SidebarFooter>
    </Sidebar>
    </>
  );
}
