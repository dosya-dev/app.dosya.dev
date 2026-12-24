import { formatDateWith } from '@/lib/format-locale';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { ChevronDown, FolderOpen, Home, Loader2 } from 'lucide-react';
import { toast } from '@/lib/toast';
import { useT } from '@/lib/i18n';
import { minSizeMb, refuseBadNumber } from '@/lib/refuse-bad-number';
import { LIMITS, visiblePasswordLength } from '@/lib/validation-policy.generated';
import { FolderPickerDialog } from '@/components/folder-picker-dialog';

export interface EditableFileRequest {
  id: string;
  title: string | null;
  message: string | null;
  expires_at: number | null;
  is_password_protected: number;
  folder_id: string | null;
  folder_name?: string | null;
  allowed_extensions: string | null;
  max_file_size_bytes: number | null;
  max_files: number | null;
}

const MB = 1024 * 1024;

/** A stored size as the MB field shows it. Not rounded to whole ones: 1.5 MB is not 2. */
const sizeInMb = (bytes: number | null): string => (bytes ? String(Number((bytes / MB).toFixed(2))) : '');

export function FileRequestEditDialog({ request: r, workspaceId, onClose, onSaved }: {
  request: EditableFileRequest;
  workspaceId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const [title, setTitle] = useState(r.title ?? '');
  const [message, setMessage] = useState(r.message ?? '');
  const [expiry, setExpiry] = useState(r.expires_at ? 'keep' : '0');
  const [password, setPassword] = useState('');
  const [removePassword, setRemovePassword] = useState(false);
  const [folderId, setFolderId] = useState<string | null>(r.folder_id);
  const [folderName, setFolderName] = useState(r.folder_name ?? '');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [allowedExts, setAllowedExts] = useState(r.allowed_extensions ?? '');
  const [maxSizeMb, setMaxSizeMb] = useState(sizeInMb(r.max_file_size_bytes));
  const [maxFiles, setMaxFiles] = useState(r.max_files != null ? String(r.max_files) : '');
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(r.allowed_extensions || r.max_file_size_bytes || r.max_files != null),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [badPassword, setBadPassword] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const maxSizeRef = useRef<HTMLInputElement>(null);
  const maxFilesRef = useRef<HTMLInputElement>(null);
  const fid = useId();

  const expiryOptions = [
    ...(r.expires_at ? [{
      value: 'keep',
      label: t('common.label.keepCurrentFormatteddate', { formattedDate: formatDateWith(r.expires_at, { month: 'short', day: 'numeric' }, 'en-US') }),
    }] : []),
    { value: '0', label: t('common.label.never') },
    { value: '1', label: t('common.label.oneDay') },
    { value: '7', label: t('common.label.sevenDays') },
    { value: '30', label: t('common.label.thirtyDays') },
    { value: '90', label: t('common.label.ninetyDays') },
  ];

  // A stored limit can be shown as 0 (an old one of no files, or one under
  // 10 KB). Such a page stays editable: 0 is refused only where it was typed.
  const sizeChanged = maxSizeMb.trim() !== sizeInMb(r.max_file_size_bytes);
  const maxFilesChanged = maxFiles.trim() !== (r.max_files != null ? String(r.max_files) : '');

  const clearError = () => { setBadPassword(false); setError(''); };

  const handleSave = async () => {
    clearError();
    // Asked of what was typed, not of what trimming leaves: whoever typed
    // spaces believes the page got a new password.
    if (!removePassword && password && visiblePasswordLength(password) < LIMITS.SHARE_PASSWORD_MIN) {
      setBadPassword(true);
      setError(t('file-requests.error.passwordMustBeAtLeastMinCharactersFullStop', { min: String(LIMITS.SHARE_PASSWORD_MIN) }));
      passwordRef.current?.focus();
      return;
    }
    if (refuseBadNumber([maxSizeRef.current, maxFilesRef.current], () => flushSync(() => setShowAdvanced(true)))) return;

    const body: Record<string, unknown> = {};

    if (title.trim() !== (r.title ?? '')) body.title = title.trim();
    if (message.trim() !== (r.message ?? '')) body.message = message.trim();
    if (expiry !== 'keep' && !(expiry === '0' && r.expires_at == null)) {
      body.expires_in_days = Number(expiry);
    }
    if (removePassword) body.password = '';
    else if (password) body.password = password.trim();
    if (folderId !== r.folder_id) body.folder_id = folderId;
    if (allowedExts.trim() !== (r.allowed_extensions ?? '')) body.allowed_extensions = allowedExts.trim();
    if (sizeChanged) body.max_file_size_mb = maxSizeMb.trim() ? Number(maxSizeMb) : null;
    if (maxFilesChanged) body.max_files = maxFiles.trim() ? Number(maxFiles) : null;

    if (Object.keys(body).length === 0) { onClose(); return; }

    setSaving(true);
    try {
      const res = await api<{ ok: boolean; error?: string }>(`/api/file-requests/${r.id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      });
      if (res.ok) {
        toast.success(t('common.feedback.requestUpdated'), t('common.feedback.yourChangesHaveBeenSaved'));
        onSaved();
      } else {
        setError(res.error ?? t('common.error.failedToSave'));
        setSaving(false);
      }
    } catch (err) {
      setError(apiErrorMessage(err));
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={() => onClose()}>
        <DialogContent className="max-w-md max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>{t('common.heading.editRequest')}</DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 -mx-4 px-4">
            <div>
              <Label htmlFor={`${fid}-title`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.titleOptional')}</Label>
              <Input id={`${fid}-title`} value={title} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTitle(e.target.value)} placeholder={t('common.placeholder.eGQ1Invoices')} className="h-8 text-xs" />
            </div>

            <div>
              <Label htmlFor={`${fid}-message`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.messageOptional')}</Label>
              <Textarea id={`${fid}-message`} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('common.placeholder.pleaseSendTheSignedContracts')} className="h-14 min-h-0 px-3 text-xs md:text-xs resize-y" />
            </div>

            <div className="flex gap-3">
              <div className="flex-1">
                <Label htmlFor={`${fid}-password`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.password')}</Label>
                {!r.is_password_protected || !removePassword ? (
                  <Input
                    ref={passwordRef}
                    id={`${fid}-password`}
                    type="password"
                    aria-invalid={badPassword || undefined}
                    aria-describedby={badPassword ? `${fid}-error` : undefined}
                    value={password}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setPassword(e.target.value); if (badPassword) clearError(); }}
                    placeholder={r.is_password_protected ? t('common.placeholder.leaveBlankToKeep') : t('common.placeholder.min8CharsOptional')}
                    className="h-8 text-xs"
                    autoComplete="off"
                  />
                ) : (
                  <div className="h-8 flex items-center text-xs text-muted-foreground italic">{t('common.label.willBeRemoved')}</div>
                )}
                {r.is_password_protected ? (
                  <label className="flex items-center gap-1.5 mt-1.5 text-[11px] text-muted-foreground cursor-pointer">
                    <input type="checkbox" checked={removePassword} onChange={(e) => { setRemovePassword(e.target.checked); if (e.target.checked) { setPassword(''); if (badPassword) clearError(); } }} className="size-3" />
                    {t('common.label.removePassword')}
                  </label>
                ) : null}
              </div>
              <div className="flex-1">
                <Label id={`${fid}-expires`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.expires')}</Label>
                <Select value={expiry} onValueChange={(v) => setExpiry(v as string)} items={expiryOptions}>
                  <SelectTrigger aria-labelledby={`${fid}-expires`} className="w-full h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {expiryOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value} className="text-xs">{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label id={`${fid}-dest`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.uploadDestination')}</Label>
              <button
                type="button"
                id={`${fid}-dest-button`}
                aria-labelledby={`${fid}-dest ${fid}-dest-button`}
                className="w-full h-8 border rounded-md px-2.5 text-xs bg-background flex items-center gap-2 hover:bg-muted/50 text-start"
                onClick={() => setPickerOpen(true)}
              >
                {folderId ? (
                  <>
                    <FolderOpen className="size-3 text-muted-foreground shrink-0" />
                    <span className="flex-1 truncate">{folderName || t('common.action.selectedFolder')}</span>
                  </>
                ) : (
                  <>
                    <Home className="size-3 text-muted-foreground shrink-0" />
                    <span className="flex-1 truncate">{t('common.action.rootWorkspaceTopLevel')}</span>
                  </>
                )}
                <ChevronDown className="size-3 text-muted-foreground shrink-0" />
              </button>
            </div>

            <div>
              <button type="button" aria-expanded={showAdvanced} className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setShowAdvanced(!showAdvanced)}>
                <ChevronDown className={`size-3 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} /> {t('common.action.advancedOptions')}
              </button>
              {/* Hidden, not taken out: text in a number field is only in the field itself. */}
              <div className="mt-2 space-y-3" hidden={!showAdvanced}>
                <div>
                  <Label htmlFor={`${fid}-exts`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.allowedExtensions')}</Label>
                  <Input id={`${fid}-exts`} value={allowedExts} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAllowedExts(e.target.value)} placeholder={t('common.placeholder.pdfDocxJpg')} className="h-8 text-xs" />
                </div>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <Label htmlFor={`${fid}-max-size`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.maxFileSizeMb')}</Label>
                    <Input ref={maxSizeRef} id={`${fid}-max-size`} type="number" min={sizeChanged ? minSizeMb(maxSizeMb) : 0} step="any" value={maxSizeMb} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxSizeMb(e.target.value)} placeholder={t('common.placeholder.noLimit')} className="h-8 text-xs" />
                  </div>
                  <div className="flex-1">
                    <Label htmlFor={`${fid}-max-files`} className="text-xs font-medium text-muted-foreground mb-1 block">{t('common.label.maxFiles')}</Label>
                    <Input ref={maxFilesRef} id={`${fid}-max-files`} type="number" min={maxFilesChanged ? 1 : 0} value={maxFiles} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMaxFiles(e.target.value)} placeholder={t('common.placeholder.unlimited')} className="h-8 text-xs" />
                  </div>
                </div>
              </div>
            </div>

            {error && <p id={`${fid}-error`} role="alert" dir="auto" className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">{error}</p>}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin me-1.5" /> : null}
              {saving ? t('common.action.saving') : t('common.action.saveChanges')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {pickerOpen && (
        <FolderPickerDialog
          open
          onClose={() => setPickerOpen(false)}
          workspaceId={workspaceId}
          selectedId={folderId}
          selectedName={folderName}
          onSelect={(id, name) => { setFolderId(id); setFolderName(id ? name : ''); setPickerOpen(false); }}
        />
      )}
    </>
  );
}
