import { useState, useEffect, useCallback, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Loader2, LogOut, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import { useWorkspace } from '@/stores/workspace';
import { logoutAndRedirect } from '@/lib/logout';
import { roleLabel } from '@/lib/workspace-dashboard';
import { LocationPicker, type RegionInfo } from '@/components/location-picker';
import { Logo } from "@/components/brand/logo";
import { SwatchPicker } from '@/components/brand/swatch-picker';
import { useT } from '@/lib/i18n';

interface Workspace {
  id: string; name: string; icon_initials: string; icon_color: string;
  icon_image_url?: string | null; role_id?: string;
}

interface Allocation { plan_gb: number; allocated_gb: number; remaining_gb: number }

/** "Storage limit (optional)": the trailing parenthetical keeps its lighter weight in every language. */
function optionalSuffix(label: string) {
  const m = /^(.*?)(\s*[(\uFF08].*[)\uFF09])$/.exec(label);
  if (!m) return label;
  return <>{m[1]} <span className="font-normal">{m[2].trim()}</span></>;
}

export default function CreateWorkspacePage() {
  const t = useT();
  const navigate = useNavigate();
  const setActiveId = useWorkspace((s: { setActiveId: (id: string) => void }) => s.setActiveId);

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'select' | 'create'>('create');

  const [name, setName] = useState('');
  const [color, setColor] = useState('#22c55e');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const fid = useId();
  const [storageLimit, setStorageLimit] = useState('');
  const [allocation, setAllocation] = useState<Allocation | null>(null);
  // Where this workspace's files will live. Chosen here and only here - the
  // server refuses to move a workspace later, so there is no second chance and
  // no per-upload override anywhere in the app.
  const [regions, setRegions] = useState<RegionInfo[]>([]);
  const [region, setRegion] = useState('');
  const [regionsError, setRegionsError] = useState(false);

  const loadRegions = useCallback(async () => {
    setRegionsError(false);
    try {
      const res = await api<{ ok: boolean; regions: RegionInfo[]; suggested: string }>('/api/regions');
      if (!res.ok) throw new Error('regions');
      const rows = res.regions ?? [];
      setRegions(rows);
      // The server's nearest-location guess, so the common case is one click
      // fewer rather than an empty required field. Only honoured if the list
      // actually offers it: preselecting a code with no matching option would
      // arm the Create button while the picker shows nothing chosen.
      setRegion(rows.some((r) => r.code === res.suggested) ? res.suggested : '');
    } catch {
      setRegionsError(true);
    }
  }, []);

  // Load the user's existing workspaces - if they have any, default to the
  // picker - alongside the locations this account can create in. Each half
  // swallows its own failure: a locations outage must not hide the workspace
  // list, and a workspace-list outage must not empty the picker.
  useEffect(() => {
    (async () => {
      await Promise.all([
        (async () => {
          try {
            const res = await api<{ ok: boolean; workspaces: Workspace[]; allocation?: Allocation }>('/api/workspaces');
            if (res.ok) {
              setAllocation(res.allocation ?? null);
              if (res.workspaces.length > 0) {
                setWorkspaces(res.workspaces);
                setMode('select');
              }
            }
          } catch { /* fall back to create */ }
        })(),
        loadRegions(),
      ]);
      setLoading(false);
    })();
  }, [loadRegions]);

  // Nothing to choose from - the request failed, or the server offered no
  // locations. Either way the form must stay usable: it submits without a
  // location and lets the server pick one, rather than disabling the only
  // button on the page with nothing to act on.
  const noLocationChoice = regionsError || regions.length === 0;

  const preview = name.trim()
    ? name.trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
    : '?';

  const selectWorkspace = (id: string) => {
    setActiveId(id);
    navigate('/');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError(t('create-workspace.error.workspaceNameIsRequired')); return; }
    if (!region && !noLocationChoice) { setError(t('create-workspace.error.pickALocationForThisWorkspace')); return; }
    const limitGb = storageLimit.trim() === '' ? null : Number(storageLimit);
    if (limitGb !== null && (!Number.isFinite(limitGb) || limitGb <= 0)) {
      setError(t('create-workspace.error.storageLimitMustBeAPositiveNumberOfGb')); return;
    }
    if (limitGb !== null && allocation && limitGb > allocation.remaining_gb) {
      setError(t('create-workspace.error.onlyAllocationremainingGbGbOfYourPlanIsUnallocatedEnterAllocationremainingGbGb', { allocationRemaining_gb: allocation.remaining_gb })); return;
    }
    setError('');
    setCreating(true);
    try {
      const res = await api<{ ok: boolean; workspace?: { id: string }; error?: string }>('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          icon_color: color,
          // Omitted when there is no list to choose from: the server answers an
          // absent location with its own suggestion, which beats blocking the
          // only way to create a workspace on a request that will not load.
          ...(region ? { default_region: region } : {}),
          ...(limitGb !== null ? { max_total_storage_gb: limitGb } : {}),
        }),
      });
      if (res.ok && res.workspace) {
        setActiveId(res.workspace.id);
        navigate('/');
      } else {
        setError(res.error ?? t('common.error.failedToCreateWorkspace'));
      }
    } catch (err) {
      // api() throws ApiError on any non-2xx, so the server's own message
      // (plan limit, duplicate slug, validation) surfaces here - the generic
      // copy is reserved for real connectivity failures.
      setError(
        err instanceof ApiError && err.status === 401
          ? t('create-workspace.error.yourSessionHasExpiredPleaseSignInAgain')
          : apiErrorMessage(err, t('common.error.canTReachTheServerCheckYourConnectionAnd')),
      );
    }
    setCreating(false);
  };

  const logout = logoutAndRedirect;

  const showPicker = mode === 'select' && workspaces.length > 0;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex items-center gap-2 justify-center mb-8">
          <Logo className="h-7 w-7" />
          <span className="font-semibold font-mono italic text-lg">dosya.dev</span>
        </div>

        <Card>
          <CardContent className="pt-6">
            {loading ? (
              <div className="py-12 flex items-center justify-center text-muted-foreground">
                <Loader2 className="size-5 animate-spin" />
              </div>
            ) : showPicker ? (
              <>
                <h1 className="text-xl font-bold text-center mb-2">{t('create-workspace.heading.chooseAWorkspace')}</h1>
                <p className="text-sm text-muted-foreground text-center mb-6">
                  {t('create-workspace.description.pickAWorkspaceToContinueOrCreateANewOne')}
                </p>

                <div className="space-y-2 mb-4">
                  {workspaces.map((w) => (
                    <button
                      key={w.id}
                      onClick={() => selectWorkspace(w.id)}
                      className="w-full flex items-center gap-3 p-2.5 rounded-lg border hover:bg-muted/50 transition-colors text-start group"
                    >
                      <div className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 overflow-hidden" style={{ background: w.icon_image_url ? undefined : w.icon_color }}>
                        {w.icon_image_url ? <img src={w.icon_image_url} alt="" className="w-full h-full object-cover" /> : w.icon_initials}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{w.name}</p>
                        {/* roleLabel, not `role_id === 'owner'`: the ids are
                            `role_owner`-style, so that comparison was false for
                            everyone and every workspace read "Member" - even
                            the ones you own. It also resolves admin, viewer and
                            custom roles, which the ternary could never do. */}
                        <p className="text-[11px] text-muted-foreground capitalize">{roleLabel(w.role_id ?? '')}</p>
                      </div>
                      <ChevronRight className="size-4 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity rtl:-scale-x-100" />
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => { setMode('create'); setError(''); }}
                  className="w-full flex items-center justify-center gap-1.5 py-2.5 border border-dashed rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  <Plus className="size-4" /> {t('common.action.createNewWorkspace')}
                </button>
              </>
            ) : (
              <>
                <h1 className="text-xl font-bold text-center mb-2">
                  {workspaces.length > 0 ? t('create-workspace.heading.createANewWorkspace') : t('create-workspace.heading.createYourWorkspace')}
                </h1>
                <p className="text-sm text-muted-foreground text-center mb-6">
                  {t('create-workspace.description.aWorkspaceIsWhereYourFilesFoldersAndTeamLiveWorkspaceslengthyou', {
                    workspacesLengthYou: workspaces.length === 0 ? t('create-workspace.description.youNeedAtLeastOneToGetStarted') : '',
                  }).trimEnd()}
                </p>

                {error && (
                  <div role="alert" dir="auto" className="bg-destructive/10 border border-destructive/30 text-destructive text-sm rounded-lg px-4 py-2.5 mb-4">
                    {error}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-5">
                  <div>
                    <Label htmlFor={`${fid}-name`} className="text-xs font-medium text-muted-foreground mb-2 block">{t('common.label.workspaceName.workspaceName')}</Label>
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 transition-colors" style={{ background: color }}>
                        {preview}
                      </div>
                      <Input
                        id={`${fid}-name`}
                        value={name}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
                        placeholder={t('create-workspace.placeholder.eGMyFilesWorkSchool')}
                        maxLength={80}
                        autoFocus
                        className="h-10"
                      />
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-medium text-muted-foreground mb-2 block">{t('common.label.color')}</Label>
                    <SwatchPicker value={color} onChange={setColor} shape="square" label={t('common.label.workspaceColour')} />
                  </div>

                  <div>
                    <Label className="text-xs font-medium text-muted-foreground mb-2 block">{t('common.label.location')}</Label>
                    <p className="text-[11px] text-muted-foreground mb-2">{t('create-workspace.description.whereThisWorkspaceSFilesAreStoredChosenOnceEveryFileIn')}</p>
                    {regionsError && (
                      <div className="flex items-center gap-2 mb-2 text-[11px] text-destructive">
                        <span>{t('create-workspace.error.couldnTLoadTheListOfLocations')}</span>
                        <button type="button" onClick={() => void loadRegions()} className="underline">{t('common.action.tryAgain')}</button>
                      </div>
                    )}
                    <LocationPicker regions={regions} value={region} onChange={setRegion} />
                  </div>

                  <div>
                    <Label htmlFor={`${fid}-limit`} className="text-xs font-medium text-muted-foreground mb-2 block">
                      {optionalSuffix(t('create-workspace.label.storageLimitOptional'))}
                    </Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id={`${fid}-limit`}
                        value={storageLimit}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setStorageLimit(e.target.value)}
                        type="number"
                        min={1}
                        placeholder={t('common.placeholder.noLimit')}
                        className="h-10 w-32"
                      />
                      <span className="text-xs text-muted-foreground">GB</span>
                    </div>
                    {allocation && (
                      <p className="text-[11px] text-muted-foreground mt-1.5">
                        {t('create-workspace.label.allocationremainingGbGbOfAllocationplanGbGbUnallocated', { allocationRemaining_gb: allocation.remaining_gb, allocationPlan_gb: allocation.plan_gb })}
                      </p>
                    )}
                  </div>

                  {/* The choice is permanent, so the form waits for one - but
                      only while there is a choice to make. With no list, the
                      server decides rather than the button staying dead. */}
                  <Button type="submit" className="w-full h-10" disabled={creating || (!region && !noLocationChoice)}>
                    {creating ? <Loader2 className="size-4 animate-spin me-2" /> : null}
                    {t('common.action.createWorkspace')}
                  </Button>
                </form>

                {workspaces.length > 0 && (
                  <button
                    onClick={() => { setMode('select'); setError(''); }}
                    className="w-full flex items-center justify-center gap-1.5 mt-4 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <ChevronLeft className="size-3.5 rtl:-scale-x-100" /> {t('create-workspace.action.backToYourWorkspaces')}
                  </button>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Bottom actions */}
        <div className="flex items-center justify-center gap-4 mt-6">
          <button onClick={logout} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors">
            <LogOut className="size-3.5 rtl:-scale-x-100" /> {t('common.action.logOut')}
          </button>
        </div>
      </div>
    </div>
  );
}
