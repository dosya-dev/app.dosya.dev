import { useState, useEffect, useCallback, useRef, useId } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api, apiErrorMessage } from '@/api/client';
import { useWorkspace } from '@/stores/workspace';
import { usePermissions } from '@/hooks/use-permissions';
import { permissionsNamedInRefusal } from '@/lib/role-grant';
import { isRefusal } from '@/lib/is-refusal';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/error-state';
import { ChevronLeft, Loader2, Check, X, Pencil, Trash2, Eye, Shield } from 'lucide-react';
import { toast } from '@/lib/toast';
import { richText } from '@/lib/rich-text';
import { gbToBytes, mbToBytes, bytesToGb, bytesToMb } from '@/lib/usage-units';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

// Day-of-week checkboxes for active_hours.days (0 = Sunday, matching
// apps/api/src/lib/access/active-hours.ts). Kept page-local, same as
// profile.tsx's identical picker - the two forms don't share a component.
const DAY_OPTIONS: { value: number; labelKey: MessageKey }[] = [
  { value: 0, labelKey: 'common.label.sun' }, { value: 1, labelKey: 'common.label.mon' }, { value: 2, labelKey: 'common.label.tue' },
  { value: 3, labelKey: 'common.label.wed' }, { value: 4, labelKey: 'common.label.thu' }, { value: 5, labelKey: 'common.label.fri' },
  { value: 6, labelKey: 'common.label.sat' },
];

function timezoneOptions(): string[] {
  try {
    const zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone');
    if (zones && zones.length > 0) return zones;
  } catch { /* not supported in this runtime */ }
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [...new Set([here, 'Etc/UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Tokyo', 'Asia/Singapore', 'Australia/Sydney'])];
}

// ── Permission definitions ────────────────────────────────

interface PermInfo { key: string; labelKey: MessageKey; hintKey: MessageKey; categoryKey: MessageKey }

const PERM_INFO: PermInfo[] = [
  { key: 'upload_files', labelKey: 'common.label.uploadFiles', hintKey: 'role-create.description.uploadNewFilesToTheWorkspace', categoryKey: 'common.label.files' },
  { key: 'download_files', labelKey: 'common.label.downloadFiles', hintKey: 'role-create.description.downloadAnyFileInTheWorkspace', categoryKey: 'common.label.files' },
  { key: 'delete_own_files', labelKey: 'common.label.deleteOwnFiles', hintKey: 'role-create.description.deleteFilesTheyUploadedThemselves', categoryKey: 'common.label.files' },
  { key: 'delete_any_file', labelKey: 'common.label.deleteAnyFile', hintKey: 'role-create.description.deleteAnyFileIncludingOtherMembersUploads', categoryKey: 'common.label.files' },
  { key: 'rename_files', labelKey: 'common.label.renameFiles', hintKey: 'role-create.description.changeFileNamesWithinTheWorkspace', categoryKey: 'common.label.files' },
  { key: 'create_folders', labelKey: 'common.label.createFolders', hintKey: 'role-create.description.createNewFoldersToOrganizeFiles', categoryKey: 'common.label.folders' },
  { key: 'rename_folders', labelKey: 'common.label.renameFolders', hintKey: 'role-create.description.changeFolderNamesWithinTheWorkspace', categoryKey: 'common.label.folders' },
  { key: 'create_share_links', labelKey: 'common.label.createShareLinks', hintKey: 'role-create.description.generatePublicOrPrivateShareUrlsForFiles', categoryKey: 'common.label.sharing' },
  { key: 'view_own_shares', labelKey: 'common.label.viewOwnSharedLinks', hintKey: 'role-create.description.seeShareLinksTheyCreatedAndTheirStats', categoryKey: 'common.label.sharing' },
  { key: 'view_all_shares', labelKey: 'common.label.viewAllSharedLinks', hintKey: 'role-create.description.seeAllShareLinksCreatedByAnyWorkspaceMember', categoryKey: 'common.label.sharing' },
  { key: 'invite_members', labelKey: 'common.label.inviteMembers', hintKey: 'role-create.description.sendWorkspaceInvitationsToNewPeopleViaEmail', categoryKey: 'common.label.team' },
  { key: 'view_team_members', labelKey: 'common.label.viewTeamMembers', hintKey: 'role-create.description.seeTheListOfWorkspaceMembersAndTheirRoles', categoryKey: 'common.label.team' },
  { key: 'manage_roles', labelKey: 'common.label.manageRoles', hintKey: 'role-create.description.createEditAndDeleteCustomRolesAndAssignPermissions', categoryKey: 'common.label.team' },
  { key: 'change_workspace_name', labelKey: 'common.label.changeWorkspaceName', hintKey: 'role-create.description.renameTheWorkspaceShownInTheSwitcher', categoryKey: 'common.label.workspaceIdentity' },
  { key: 'change_workspace_icon', labelKey: 'common.label.changeWorkspaceIcon', hintKey: 'role-create.description.updateTheInitialsAndColorOfTheWorkspaceIcon', categoryKey: 'common.label.workspaceIdentity' },
  { key: 'manage_branding', labelKey: 'role-create.label.manageBranding', hintKey: 'role-create.description.setTheLogoNameAndColourShownToPeopleOutsideThe', categoryKey: 'common.label.workspaceIdentity' },
  { key: 'change_max_file_size', labelKey: 'role-create.label.changeMaxUploadFileSize', hintKey: 'role-create.description.setTheMaximumSizeForASingleFileUpload', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_storage_per_member', labelKey: 'common.label.changeStoragePerMember', hintKey: 'role-create.description.setTheMaxStorageAnySingleMemberCanConsume', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_total_storage_cap', labelKey: 'role-create.label.changeTotalWorkspaceStorageCap', hintKey: 'role-create.description.setTheHardCeilingOnTotalStorage', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_max_concurrent_uploads', labelKey: 'common.label.changeMaxSimultaneousUploads', hintKey: 'role-create.description.limitConcurrentUploadsPerMember', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_allowed_file_types', labelKey: 'common.label.changeAllowedFileTypes', hintKey: 'role-create.description.restrictWhichFileExtensionsCanBeUploaded', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_blocked_file_types', labelKey: 'common.label.changeBlockedFileTypes', hintKey: 'role-create.description.blockSpecificFileExtensionsFromBeingUploaded', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_duplicate_scan', labelKey: 'common.label.changeDuplicateScanning', hintKey: 'role-create.description.turnTheDuplicateFinderOnOrOffScanningReadsEveryFile', categoryKey: 'common.label.workspaceLimits' },
  { key: 'change_ai_search', labelKey: 'common.label.changeAiSearch', hintKey: 'role-create.description.turnAiSearchOnOrOffAndChooseWhichFoldersAreIndexed', categoryKey: 'common.label.workspaceLimits' },
  { key: 'manage_settings', labelKey: 'common.label.manageSettings', hintKey: 'role-create.description.editWorkspaceSecuritySettingsAndAccessControls', categoryKey: 'common.label.workspaceGeneral' },
  { key: 'view_activity', labelKey: 'common.label.viewActivityLog', hintKey: 'role-create.description.seeTheFullActivityHistoryOfTheWorkspace', categoryKey: 'common.label.workspaceGeneral' },
  { key: 'lock_files', labelKey: 'common.label.lockFilesFolders', hintKey: 'role-create.description.lockFilesOrFoldersToPreventEditsByOtherMembers', categoryKey: 'common.label.fileManagement' },
  { key: 'hide_files', labelKey: 'common.label.hideFilesFolders', hintKey: 'role-create.description.hideFilesOrFoldersFromOtherMembers', categoryKey: 'common.label.fileManagement' },
  { key: 'access_dashboard', labelKey: 'common.label.accessDashboard', hintKey: 'role-create.description.viewTheWorkspaceDashboardWithStatsAndRecentFiles', categoryKey: 'common.label.pageAccess' },
  { key: 'access_files', labelKey: 'common.label.accessFiles', hintKey: 'role-create.description.browseAndManageFilesAndFolders', categoryKey: 'common.label.pageAccess' },
  { key: 'access_album', labelKey: 'common.label.accessAlbum', hintKey: 'role-create.description.openTheAlbumSectionWithPhotosAlbumsAndTheArchive', categoryKey: 'common.label.pageAccess' },
  { key: 'access_music', labelKey: 'common.label.accessMusic', hintKey: 'role-create.description.openTheMusicSectionWithPlaylistsAndAlbums', categoryKey: 'common.label.pageAccess' },
  { key: 'access_upload', labelKey: 'common.label.accessUpload', hintKey: 'role-create.description.openTheUploadPage', categoryKey: 'common.label.pageAccess' },
  { key: 'access_shared', labelKey: 'common.label.accessShared', hintKey: 'role-create.description.viewTheSharedLinksPage', categoryKey: 'common.label.pageAccess' },
  { key: 'access_team', labelKey: 'common.label.accessTeam', hintKey: 'role-create.description.viewTheTeamPage', categoryKey: 'common.label.pageAccess' },
  { key: 'access_settings', labelKey: 'common.label.accessSettings', hintKey: 'role-create.description.openTheWorkspaceSettingsPage', categoryKey: 'common.label.pageAccess' },
  { key: 'access_webdav', labelKey: 'common.label.useWebdav', hintKey: 'role-create.description.mountTheWorkspaceOverWebdavInFinderExplorerOrAWebdav', categoryKey: 'common.label.protocolAccess' },
  { key: 'access_s3', labelKey: 'common.label.useTheS3Gateway', hintKey: 'role-create.description.accessTheWorkspaceWithS3ToolsSuchAsRcloneOrThe', categoryKey: 'common.label.protocolAccess' },
  { key: 'access_sftp', labelKey: 'common.label.sftpAccess', hintKey: 'role-create.description.connectToTheWorkspaceOverSftpWithAnApiKey', categoryKey: 'common.label.protocolAccess' },
];

const ROLE_COLORS: Record<string, string> = { owner: '#16A34A', admin: '#4338CA', member: '#706E69', viewer: '#92400E' };
const CUSTOM_ROLE_COLOR = '#BE123C';

interface ExistingRole {
  id: string; name: string; is_builtin: boolean; is_custom: boolean;
  permissions: Record<string, boolean>;
  // Access conditions (migration 0097). Always null for builtin roles - see
  // apps/api/src/pages/api/roles/[id].ts's PUT handler for why a condition
  // can never bind to a shared builtin role id.
  allowed_ips: string | null;
  active_hours: string | null;
  // Usage limits (migration 0098). Same row, same "always null for builtin
  // roles" reasoning as the two conditions fields above.
  requests_per_minute: number | null;
  egress_bytes_per_day: number | null;
  max_file_size_bytes: number | null;
  max_concurrent_transfers: number | null;
}

// ── What a save sends ─────────────────────────────────────

/** The fields as they stand in the form, unconverted. */
interface RoleForm {
  name: string; permissions: Record<string, boolean>;
  allowedIps: string;
  hoursEnabled: boolean; tz: string; days: Set<number>; from: string; to: string;
  requestsPerMinute: string; egressGbPerDay: string; maxFileSizeMb: string; maxConcurrentTransfers: string;
}

const noPermissions = (): Record<string, boolean> => Object.fromEntries(PERM_INFO.map((p) => [p.key, false]));

/** Office hours in the reader's own time zone, for when the restriction is first switched on. */
const defaultHours = () => ({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone, days: new Set([1, 2, 3, 4, 5]), from: '09:00', to: '17:00' });

function formFromRole(role: ExistingRole): RoleForm {
  let hours: ReturnType<typeof defaultHours> | null = null;
  if (role.active_hours) {
    try {
      const parsed = JSON.parse(role.active_hours) as { tz: string; days: number[]; from: string; to: string };
      hours = { tz: parsed.tz, days: new Set(parsed.days), from: parsed.from, to: parsed.to };
    } catch { /* leave the active-hours fields at their defaults */ }
  }
  return {
    name: role.name,
    permissions: { ...noPermissions(), ...role.permissions },
    allowedIps: role.allowed_ips ?? '',
    hoursEnabled: hours !== null,
    ...(hours ?? defaultHours()),
    requestsPerMinute: role.requests_per_minute !== null ? String(role.requests_per_minute) : '',
    egressGbPerDay: role.egress_bytes_per_day !== null ? bytesToGb(role.egress_bytes_per_day) : '',
    maxFileSizeMb: role.max_file_size_bytes !== null ? bytesToMb(role.max_file_size_bytes) : '',
    maxConcurrentTransfers: role.max_concurrent_transfers !== null ? String(role.max_concurrent_transfers) : '',
  };
}

/**
 * The form in the API's wire format. A blank field is written out ("" or
 * null), which is what the server's validators read as "no restriction".
 * Egress (GB) and max file size (MB) convert to bytes via the shared
 * lib/usage-units.ts helpers (also used by profile.tsx - see that module's
 * doc), which already return `null` for blank input.
 */
function requestFromForm(form: RoleForm) {
  return {
    name: form.name.trim(),
    permissions: form.permissions,
    allowed_ips: form.allowedIps.trim(),
    active_hours: form.hoursEnabled
      ? { tz: form.tz, days: [...form.days].sort(), from: form.from, to: form.to }
      : null,
    requests_per_minute: form.requestsPerMinute.trim() ? Math.round(Number(form.requestsPerMinute)) : null,
    egress_bytes_per_day: gbToBytes(form.egressGbPerDay),
    max_file_size_bytes: mbToBytes(form.maxFileSizeMb),
    max_concurrent_transfers: form.maxConcurrentTransfers.trim() ? Math.round(Number(form.maxConcurrentTransfers)) : null,
  };
}
type RoleRequest = ReturnType<typeof requestFromForm>;
/** The role as the server holds it, as far as this page can tell. Undefined: it cannot. */
type KnownRole = Partial<Omit<RoleRequest, 'permissions'>> & { permissions: Record<string, boolean | undefined> };

/**
 * Only what the admin changed. The editor can stay open while somebody else
 * edits the same role, and PUT /api/roles/:id leaves a missing field as it is,
 * so sending an untouched one back would undo the other person's change.
 */
function changedFields(known: KnownRole, now: RoleRequest): Partial<RoleRequest> {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(now)) {
    if (key === 'permissions') continue;
    if (JSON.stringify(value) !== JSON.stringify(known[key as keyof RoleRequest])) changed[key] = value;
  }
  const switched = Object.entries(now.permissions).filter(([key, on]) => on !== known.permissions[key]);
  if (switched.length > 0) changed.permissions = Object.fromEntries(switched);
  return changed as Partial<RoleRequest>;
}

/**
 * The page can stay after a save (an upload keeps it open, Back, a lost
 * connection), and the next save compares with this. One that was never
 * answered may have been stored or not, so all it carried has to go again,
 * even if it is changed back by then.
 */
function knownAfterSave(known: KnownRole, sent: Partial<RoleRequest>, stored: boolean): KnownRole {
  const { permissions = {}, ...fields } = sent;
  const settle = (part: object) => (stored ? part : Object.fromEntries(Object.keys(part).map((key) => [key, undefined])));
  return { ...known, ...settle(fields), permissions: { ...known.permissions, ...settle(permissions) } };
}

/**
 * The save that is still running for a role, by role id. A form opened again
 * for the same role waits for it: filled before the save is stored, it would
 * show the old permissions and take them for the ones to compare with.
 */
const runningSaves = new Map<string, Promise<unknown>>();

// ── Page ──────────────────────────────────────────────────

export default function RoleCreatePage() {
  const [searchParams] = useSearchParams();
  const editId = searchParams.get('edit');
  const viewId = searchParams.get('view');
  // A click on Edit in the list below the form, or Back, moves on to another
  // role on the same page. It gets a form of its own: nothing typed, refused or
  // still being saved for the first one belongs to it.
  const [savesEnded, setSavesEnded] = useState(0);
  return <RoleEditor key={`${editId}:${viewId}`} editId={editId} viewId={viewId} savesEnded={savesEnded} onSaveEnded={() => setSavesEnded((n) => n + 1)} />;
}

function RoleEditor({ editId, viewId, savesEnded, onSaveEnded }: {
  editId: string | null; viewId: string | null;
  /** Goes up when a save ends, also one from a role that was open before: the list below is loaded again. */
  savesEnded: number; onSaveEnded: () => void;
}) {
  const t = useT();
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  const isViewMode = !!viewId;
  const roleId = editId || viewId;

  const [roleName, setRoleName] = useState('');
  const fid = useId();
  const [permState, setPermState] = useState<Record<string, boolean>>(noPermissions);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The rows a ceiling refusal named, so they can be marked in a form long
  // enough that the error text alone sits several screens away from them.
  const [offending, setOffending] = useState<Set<string>>(new Set());
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [existingRoles, setExistingRoles] = useState<ExistingRole[]>([]);
  // The ceiling, browser-side: POST/PUT /api/roles refuse any grant the
  // caller does not hold themselves (apps/api/src/lib/role-rank.ts). Fails
  // open while loading, as the hook does; the server still decides.
  const { can, roleId: myRoleId } = usePermissions();
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string; name: string } | null>(null);

  // Access conditions (migration 0097). Blank/disabled means unrestricted.
  const [roleAllowedIps, setRoleAllowedIps] = useState('');
  const [roleHoursEnabled, setRoleHoursEnabled] = useState(false);
  const [roleTz, setRoleTz] = useState(() => defaultHours().tz);
  const [roleDays, setRoleDays] = useState<Set<number>>(() => defaultHours().days);
  const [roleFrom, setRoleFrom] = useState(() => defaultHours().from);
  const [roleTo, setRoleTo] = useState(() => defaultHours().to);

  // Usage limits (migration 0098). Blank means unlimited. Kept as strings
  // (not numbers) so the input can be legitimately empty without coercing to
  // 0 - see requestFromForm's Math.round(Number(...)) conversion, same
  // pattern as profile.tsx's identical API-key fields.
  const [roleRequestsPerMinute, setRoleRequestsPerMinute] = useState('');
  const [roleEgressGbPerDay, setRoleEgressGbPerDay] = useState('');
  const [roleMaxFileSizeMb, setRoleMaxFileSizeMb] = useState('');
  const [roleMaxConcurrentTransfers, setRoleMaxConcurrentTransfers] = useState('');

  // What the next save compares the form with, and why the role could not be
  // loaded.
  const [known, setKnown] = useState<KnownRole | null>(null);
  const [loadError, setLoadError] = useState<{ reason: string } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Until the role is there the form shows "nothing allowed, no limits".
  // Saving that would take every permission from everybody holding the role.
  const ready = !roleId || known !== null;
  const readOnly = isViewMode || !ready;

  const toggleRoleDay = (value: number) => {
    if (readOnly) return;
    setRoleDays((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value); else next.add(value);
      return next;
    });
  };

  const title = isViewMode ? t('role-create.label.viewRolePermissions') : editId ? t('role-create.label.editCustomRole') : t('role-create.label.createCustomRole');

  // Load existing roles
  const newestList = useRef(0);
  const loadRoles = useCallback(async () => {
    if (!wsId) return;
    const mine = ++newestList.current;
    try {
      const data = await api<{ ok: boolean; roles: ExistingRole[] }>(`/api/roles?workspace_id=${wsId}`);
      if (data.ok && mine === newestList.current) setExistingRoles(data.roles);
    } catch {}
  }, [wsId]);

  useEffect(() => { loadRoles(); }, [loadRoles, savesEnded]);

  // Load role data if editing or viewing
  useEffect(() => {
    if (!roleId || !wsId) return;
    let stale = false;
    const ask = () => api<{ ok: boolean; roles: ExistingRole[]; error?: string }>(`/api/roles?workspace_id=${wsId}`);
    const running = runningSaves.get(roleId);
    (running ? running.then(ask, ask) : ask()).then((data) => {
      if (stale) return;
      const role = data.ok ? data.roles.find((r) => r.id === roleId) : undefined;
      if (!role) { setLoadError({ reason: data.error ?? '' }); return; }
      const form = formFromRole(role);
      setRoleName(form.name);
      setPermState(form.permissions);
      setRoleAllowedIps(form.allowedIps);
      setRoleHoursEnabled(form.hoursEnabled);
      setRoleTz(form.tz);
      setRoleDays(form.days);
      setRoleFrom(form.from);
      setRoleTo(form.to);
      setRoleRequestsPerMinute(form.requestsPerMinute);
      setRoleEgressGbPerDay(form.egressGbPerDay);
      setRoleMaxFileSizeMb(form.maxFileSizeMb);
      setRoleMaxConcurrentTransfers(form.maxConcurrentTransfers);
      setKnown(requestFromForm(form));
      setLoadError(null);
    }).catch((err) => { if (!stale) setLoadError({ reason: apiErrorMessage(err) }); });
    return () => { stale = true; };
  }, [roleId, wsId, loadAttempt]);

  /**
   * A permission the caller lacks may be switched OFF if the role already has
   * it (PUT only counts newly added grants) but never ON. Expressed on the
   * current state rather than the loaded one: once off, it stays off.
   */
  const isLocked = (key: string) => !can(key) && !permState[key];

  const togglePerm = (key: string) => {
    if (readOnly || isLocked(key)) return;
    setPermState((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // The error renders below a long form; bring it into view rather than let
  // a failed save look like nothing happened.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [error]);

  // The answer to a save can come when the person is on another role or another
  // page by now. It is a toast then, and does not take them away from there.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => { onScreen.current = false; };
  }, []);

  /** With the role's name when another one is on screen by now. */
  const aboutRole = (name: string, msg: string) => (onScreen.current ? msg : `${name}: ${msg}`);
  const failSave = (name: string, msg: string) => {
    if (!onScreen.current) { toast.error(t('common.error.saveFailed'), aboutRole(name, msg)); return; }
    setError(msg);
    setOffending(new Set(permissionsNamedInRefusal(msg)));
  };
  const backToRoles = () => { if (onScreen.current) window.location.href = '/settings#roles'; };

  const handleSave = async () => {
    if (!ready) return;
    if (!roleName.trim()) { setError(t('role-create.error.roleNameIsRequired')); return; }
    setError('');
    setOffending(new Set());
    const request = requestFromForm({
      name: roleName, permissions: permState, allowedIps: roleAllowedIps,
      hoursEnabled: roleHoursEnabled, tz: roleTz, days: roleDays, from: roleFrom, to: roleTo,
      requestsPerMinute: roleRequestsPerMinute, egressGbPerDay: roleEgressGbPerDay,
      maxFileSizeMb: roleMaxFileSizeMb, maxConcurrentTransfers: roleMaxConcurrentTransfers,
    });
    const changes = known && changedFields(known, request);
    // Nothing to send: back to the roles, where a save ends as well.
    if (changes && Object.keys(changes).length === 0) { backToRoles(); return; }
    const settle = (stored: boolean) => { if (known && changes) setKnown(knownAfterSave(known, changes, stored)); };
    // A new name is not in the list until it is stored, so a failure goes by the old one.
    const nameNow = known?.name ?? request.name;
    setSaving(true);
    try {
      if (editId) {
        const save = api<{ ok: boolean; error?: string }>(`/api/roles/${editId}`, {
          method: 'PUT', body: JSON.stringify(changes),
        });
        runningSaves.set(editId, save);
        const res = await save.finally(() => { if (runningSaves.get(editId) === save) runningSaves.delete(editId); });
        if (res.ok) { settle(true); toast.success(t('common.feedback.roleUpdated'), aboutRole(request.name, t('role-create.feedback.theRoleAndItsPermissionsHaveBeenSaved'))); backToRoles(); }
        else failSave(nameNow, res.error ?? t('common.label.failed'));
      } else {
        const res = await api<{ ok: boolean; error?: string }>('/api/roles', {
          method: 'POST', body: JSON.stringify({ workspace_id: wsId, ...request }),
        });
        if (res.ok) { toast.success(t('role-create.feedback.roleCreated'), aboutRole(request.name, t('role-create.feedback.yourNewRoleIsReadyToAssign'))); backToRoles(); }
        else failSave(nameNow, res.error ?? t('common.label.failed'));
      }
    } catch (err) {
      if (!isRefusal(err)) settle(false);
      failSave(nameNow, apiErrorMessage(err, t('common.error.canTReachTheServerCheckYourConnectionAnd')));
    }
    setSaving(false);
    onSaveEnded();
  };

  const handleDeleteRole = async (id: string) => {
    try {
      await api(`/api/roles/${id}`, { method: 'DELETE' });
      toast.success(t('role-create.feedback.roleDeleted'), t('role-create.feedback.theRoleHasBeenRemoved')); loadRoles();
    } catch (err) { toast.error(t('common.error.deleteFailed'), apiErrorMessage(err, t('role-create.error.theRoleCouldNotBeDeleted'))); }
    setDeleteConfirm(null);
  };

  // Group permissions by category
  const categories = [...new Set(PERM_INFO.map((p) => p.categoryKey))];

  const header = (
    <>
      <Link to="/settings" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-4">
        <ChevronLeft className="size-3.5 rtl:-scale-x-100" /> {t('common.action.backToSettings')}
      </Link>
      <h1 className="text-xl font-bold mb-1">{title}</h1>
      <p className="text-sm text-muted-foreground mb-6">{t('role-create.description.configureExactlyWhatThisRoleCanDoInYourWorkspace')}</p>
    </>
  );

  // No form without its role: every switch would read "off".
  if (loadError) {
    return (
      <div className="h-full overflow-y-auto px-8 py-6">
        <div className="max-w-2xl mx-auto">
          {header}
          {/* The list below the form failed with it, so it is loaded again too. */}
          <ErrorState icon={Shield} description={loadError.reason} onRetry={() => { setLoadError(null); setLoadAttempt((n) => n + 1); void loadRoles(); }} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="max-w-2xl mx-auto">
          {header}

          {/* Role name */}
          <Card className="gap-0 py-0 mb-5">
            <div className="px-5 py-3 border-b">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('role-create.label.roleIdentity')}</p>
            </div>
            <div className="px-5 py-4">
              <label htmlFor={`${fid}-name`} className="text-sm font-medium block mb-1">{t('role-create.label.roleName')}</label>
              <p id={`${fid}-name-hint`} className="text-xs text-muted-foreground mb-2">{t('role-create.description.visibleToWorkspaceAdminsWhenAssigningRoles')}</p>
              <Input
                id={`${fid}-name`}
                aria-describedby={`${fid}-name-hint`}
                value={roleName}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleName(e.target.value)}
                placeholder={t('role-create.placeholder.eGExternalReviewer')}
                className="h-9 text-sm max-w-xs"
                maxLength={50}
                disabled={readOnly}
              />
            </div>
          </Card>

          {/* Permissions */}
          <Card className="gap-0 py-0 mb-5">
            <div className="px-5 py-3 border-b">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('role-create.label.permissions')}</p>
            </div>
            <div className="divide-y">
              {categories.map((cat) => (
                <div key={cat}>
                  <div className="px-5 py-2 bg-muted/30">
                    <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">{t(cat)}</span>
                  </div>
                  {PERM_INFO.filter((p) => p.categoryKey === cat).map((p) => {
                    const locked = !isViewMode && isLocked(p.key);
                    const flagged = offending.has(p.key);
                    return (
                    <div
                      key={p.key}
                      className={`flex items-center justify-between px-5 py-3 border-b last:border-b-0 ${flagged ? 'border-s-2 border-s-destructive bg-destructive/5' : ''}`}
                      title={locked ? t('role-create.action.youDonTHoldThisPermission') : undefined}
                    >
                      <div className="min-w-0">
                        <p className={`text-sm font-medium ${flagged ? 'text-destructive' : locked ? 'text-muted-foreground' : ''}`}>{t(p.labelKey)}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{t(p.hintKey)}</p>
                        {locked && <p className="text-[11px] text-muted-foreground/80 mt-0.5">{t('role-create.error.youDonTHoldThisPermissionSoYouCanTGrantIt')}</p>}
                        {flagged && <p className="text-[11px] text-destructive mt-0.5">{t('role-create.description.theServerRefusedThisGrant')}</p>}
                      </div>
                      {isViewMode ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {permState[p.key] ? (
                            <><Check className="size-4 text-(--brand-text)" /><span className="text-xs font-medium text-(--brand-text)">{t('role-create.label.enabled')}</span></>
                          ) : (
                            <><X className="size-4 text-muted-foreground/40" /><span className="text-xs text-muted-foreground">{t('role-create.label.disabled')}</span></>
                          )}
                        </div>
                      ) : (
                        <button
                          className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${permState[p.key] ? 'bg-green-600' : 'bg-muted'} disabled:opacity-40 disabled:cursor-not-allowed`}
                          onClick={() => togglePerm(p.key)}
                          disabled={locked || readOnly}
                          aria-disabled={locked || undefined}
                          title={locked ? t('role-create.action.youDonTHoldThisPermission') : undefined}
                        >
                          <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${permState[p.key] ? 'inset-s-4.5' : 'inset-s-0.5'}`} />
                        </button>
                      )}
                    </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </Card>

          {/* Access conditions (migration 0097) - applies to every member seated
              on this role, intersected with any conditions their own API key sets
              (neither layer can widen the other - see conditions.ts). */}
          <Card className="gap-0 py-0 mb-5">
            <div className="px-5 py-3 border-b">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('role-create.label.accessConditions')}</p>
            </div>
            <div className="px-5 py-4 space-y-4">
              <div>
                <label htmlFor={`${fid}-ips`} className="text-sm font-medium block mb-1">{t('common.label.allowedIpRanges')}</label>
                <p id={`${fid}-ips-hint`} className="text-xs text-muted-foreground mb-2">
                  {t('role-create.description.optionalCommaSeparatedMembersUsingThisRoleWillBeRefusedFromAny')}
                </p>
                <Textarea
                  id={`${fid}-ips`}
                  aria-describedby={`${fid}-ips-hint`}
                  placeholder={t('common.placeholder.20301130242001Db832')}
                  value={roleAllowedIps}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setRoleAllowedIps(e.target.value)}
                  className="text-sm min-h-[3.5rem] max-w-md"
                  disabled={readOnly}
                />
              </div>
              <div>
                <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer mb-1">
                  <Checkbox
                    className="size-4"
                    checked={roleHoursEnabled}
                    onCheckedChange={() => !readOnly && setRoleHoursEnabled((v) => !v)}
                    disabled={readOnly}
                  />
                  {t('role-create.label.restrictToActiveHours')}
                </label>
                <p className="text-xs text-muted-foreground mb-2">
                  {t('role-create.description.optionalMembersUsingThisRoleWillBeRefusedOutsideThisWeekly')}
                </p>
                {roleHoursEnabled && (
                  <div className="space-y-2 rounded-lg border p-3 max-w-md">
                    <Select
                      value={roleTz}
                      onValueChange={(v) => setRoleTz(v as string)}
                      items={timezoneOptions().map((tz) => ({ value: tz, label: tz }))}
                    >
                      <SelectTrigger aria-label={t('common.label.timeZone')} className="w-full h-8 text-xs" disabled={readOnly}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {timezoneOptions().map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <div className="flex flex-wrap gap-2">
                      {DAY_OPTIONS.map((d) => (
                        <label key={d.value} className="flex items-center gap-1 text-[11px] cursor-pointer">
                          <Checkbox className="size-3.5" checked={roleDays.has(d.value)} onCheckedChange={() => toggleRoleDay(d.value)} disabled={readOnly} />
                          {t(d.labelKey)}
                        </label>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <Input type="time" aria-label={t('map.label.from')} value={roleFrom} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleFrom(e.target.value)} className="h-8 text-xs flex-1" disabled={readOnly} />
                      <span className="text-[11px] text-muted-foreground">{t('common.label.to')}</span>
                      <Input type="time" aria-label={t('map.label.to')} value={roleTo} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleTo(e.target.value)} className="h-8 text-xs flex-1" disabled={readOnly} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Card>

          {/* Usage limits (migration 0098) - applies to every member seated on
              this role, composing with any limits their own API key sets as
              min(key, role) per metric (neither layer can widen the other -
              see apps/api/src/lib/usage/enforce.ts). */}
          <Card className="gap-0 py-0 mb-5">
            <div className="px-5 py-3 border-b">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('role-create.label.usageLimits')}</p>
            </div>
            <div className="px-5 py-4">
              <p className="text-xs text-muted-foreground mb-3 max-w-md">
                {t('role-create.description.optionalTheseLimitsApplyToEveryMemberUsingThisRoleAcross')}
              </p>
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <div>
                  <label htmlFor={`${fid}-rpm`} className="text-xs font-medium block mb-1">{t('role-create.label.requestsPerMinute')}</label>
                  <Input
                    id={`${fid}-rpm`}
                    type="number" min="1" step="1" placeholder={t('role-create.placeholder.requestsPerMinute')}
                    value={roleRequestsPerMinute}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleRequestsPerMinute(e.target.value)}
                    className="h-9 text-sm" disabled={readOnly}
                  />
                </div>
                <div>
                  <label htmlFor={`${fid}-egress`} className="text-xs font-medium block mb-1">{t('role-create.label.egressPerDayGb')}</label>
                  <Input
                    id={`${fid}-egress`}
                    type="number" min="1" step="any" placeholder={t('role-create.placeholder.gbPerDay')}
                    value={roleEgressGbPerDay}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleEgressGbPerDay(e.target.value)}
                    className="h-9 text-sm" disabled={readOnly}
                  />
                </div>
                <div>
                  <label htmlFor={`${fid}-max-size`} className="text-xs font-medium block mb-1">{t('common.label.maxFileSizeMb')}</label>
                  <Input
                    id={`${fid}-max-size`}
                    type="number" min="1" step="any" placeholder="MB"
                    value={roleMaxFileSizeMb}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleMaxFileSizeMb(e.target.value)}
                    className="h-9 text-sm" disabled={readOnly}
                  />
                </div>
                <div>
                  <label htmlFor={`${fid}-transfers`} className="text-xs font-medium block mb-1">{t('sync.label.maxConcurrentTransfers')}</label>
                  <Input
                    id={`${fid}-transfers`}
                    type="number" min="1" step="1" placeholder={t('role-create.placeholder.count')}
                    value={roleMaxConcurrentTransfers}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRoleMaxConcurrentTransfers(e.target.value)}
                    className="h-9 text-sm" disabled={readOnly}
                  />
                </div>
              </div>
            </div>
          </Card>

          {/* Actions */}
          {!isViewMode && (
            <div className="flex items-center gap-3 mb-8">
              <Button variant="outline" render={<Link to="/settings" />} nativeButton={false} role={undefined}>{t('common.cancel')}</Button>
              <Button onClick={handleSave} disabled={saving || !ready}>
                {saving && <Loader2 className="size-4 animate-spin me-1.5" />}
                {editId ? t('common.action.saveChanges') : t('role-create.action.createRole')}
              </Button>
            </div>
          )}

          {error && <p role="alert" dir="auto" ref={errorRef} className="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-4 py-3 mb-6">{error}</p>}

          {/* Existing roles */}
          <Card className="gap-0 py-0 mb-8">
            <div className="px-5 py-3 border-b">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {t('role-create.label.existingRolesMiddotExistingrolescount', { existingRolesCount: existingRoles.length })}
              </p>
            </div>
            <div className="divide-y">
              {existingRoles.map((r) => {
                const permCount = Object.values(r.permissions).filter(Boolean).length;
                const totalPerms = Object.keys(r.permissions).length;
                // Colour by tier, never by name: a custom role called "Admin"
                // is still a custom role.
                const dotColor = r.is_builtin ? (ROLE_COLORS[r.name.toLowerCase()] ?? '#706E69') : CUSTOM_ROLE_COLOR;
                // PUT /api/roles/:id refuses the role the caller holds, so
                // it gets View like a built-in; deleting it fails the same
                // way (a role someone still holds cannot be deleted).
                const isMine = r.id === myRoleId;
                return (
                  <div key={r.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <div className="size-2.5 rounded-full shrink-0" style={{ background: dotColor }} />
                      <span className="text-sm font-medium">{r.name}</span>
                      <Badge variant={r.is_builtin ? 'secondary' : 'outline'} className="text-[9px]">
                        {r.is_builtin ? t('role-create.label.builtIn') : t('role-create.label.custom')}
                      </Badge>
                      {isMine && <Badge variant="secondary" className="text-[9px]">{t('role-create.status.yourRole')}</Badge>}
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0">{t('role-create.label.permcountTotalpermsPermissions', { permCount, totalPerms })}</span>
                    <div className="flex gap-1 shrink-0">
                      {r.is_custom && !isMine ? (
                        <>
                          <Button variant="outline" size="sm" className="h-7 text-xs gap-1" render={<Link to={`/role-create?edit=${r.id}`} />} nativeButton={false} role={undefined}><Pencil className="size-3" /> {t('common.edit')}</Button>
                          <Button variant="outline" size="sm" className="h-7 text-xs text-destructive border-destructive/30 hover:bg-destructive/10"
                            aria-label={t('common.delete')}
                            onClick={() => setDeleteConfirm({ id: r.id, name: r.name })}>
                            <Trash2 className="size-3" />
                          </Button>
                        </>
                      ) : (
                        <Button variant="outline" size="sm" className="h-7 text-xs gap-1" render={<Link to={`/role-create?view=${r.id}`} />} nativeButton={false} role={undefined}><Eye className="size-3" /> {t('common.view')}</Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>

      {/* Delete confirm */}
      <Dialog open={!!deleteConfirm} onOpenChange={() => setDeleteConfirm(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{t('role-create.heading.deleteRole')}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {richText(t('role-create.error.deleteTheDeleteconfirmnameRoleMembersMustBeMovedToAnotherRole', { deleteConfirmName: '{deleteConfirmName}' }), { deleteConfirmName: <span className="font-semibold text-foreground">{deleteConfirm?.name}</span> })}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={() => deleteConfirm && handleDeleteRole(deleteConfirm.id)}>{t('role-create.action.deleteRole')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
