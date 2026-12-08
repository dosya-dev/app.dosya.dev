import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Upload, Cloud, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { uploadFromDrop, uploadFromPicker } from '@/lib/upload-drop';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/stores/workspace';
import { useOnboarding } from '@/stores/onboarding';
import { PurposePicker } from './purpose-picker';
import { OnboardingChecklist } from './onboarding-checklist';

interface FirstRunHomeProps {
  userName: string;
}

/**
 * What `/` renders while the workspace has no files.
 *
 * The condition is about the WORKSPACE being empty, not the account being
 * new, which means this also rescues every account that signed up months ago
 * and never uploaded anything.
 *
 * The dropzone deliberately calls the same upload path the Files page uses, so
 * a user's first upload - a loose file or a whole folder - takes the identical
 * code path as every upload after it. There is no separate "onboarding upload"
 * to drift out of sync.
 */
export function FirstRunHome({ userName }: FirstRunHomeProps) {
  const t = useT();
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  const purpose = useOnboarding((s) => s.purpose);
  const steps = useOnboarding((s) => s.steps);
  const setPurpose = useOnboarding((s) => s.setPurpose);
  const [skipped, setSkipped] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const firstName = userName.split(' ')[0];
  const showPicker = purpose === null && !skipped;

  const send = (files: FileList | File[] | null) => {
    if (!files || !wsId || Array.from(files).length === 0) return;
    void uploadFromPicker(files, { workspace_id: wsId, folder_id: null });
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-6 animate-in fade-in duration-300">
      <div>
        <h1 className="text-xl font-bold tracking-tight">{t('dashboard.heading.welcomeToDosyaFirstname', { firstName })}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t('dashboard.description.putYourFirstFileInAndThisPageTurnsIntoYour')}
        </p>
      </div>

      <div
        data-testid="first-run-dropzone"
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault(); setDragging(false);
          // Called synchronously so the dropped folder's entries are still readable.
          if (e.dataTransfer && wsId) void uploadFromDrop(e.dataTransfer, { workspace_id: wsId, folder_id: null });
        }}
        onClick={() => inputRef.current?.click()}
        // Also a button for the keyboard: Enter or Space opens the file picker.
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); }
        }}
        className={`rounded-xl border-2 border-dashed p-12 text-center cursor-pointer transition-colors ${
          dragging ? 'border-primary bg-primary/5' : 'hover:border-foreground/20 hover:bg-muted/30'
        }`}
      >
        <Upload className="size-8 text-muted-foreground/40 mx-auto mb-3" />
        <p className="text-sm font-medium">{t('common.label.dropFilesOrFoldersHereToUpload')}</p>
        <p className="text-xs text-muted-foreground mt-1">{t('dashboard.label.orClickToBrowseYourComputer')}</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => { send(e.target.files); e.target.value = ''; }}
        />
      </div>

      {/* "My data is already somewhere else" is the common case for a storage
          product. Making those users drag a file to prove the thing works is
          the wrong ask, so the alternatives sit right under the dropzone. */}
      <div>
        <p className="text-xs font-medium text-muted-foreground mb-2">{t('dashboard.description.alreadyHaveYourFilesSomewhere')}</p>
        <div className="flex flex-wrap gap-2">
          <Link to="/integrations/google">
            <Button variant="outline" size="sm" className="h-8 text-xs"><Cloud className="size-3.5 me-1.5" /> {t('common.action.importFromGoogleDrive')}</Button>
          </Link>
          <Link to="/integrations/remote-download">
            <Button variant="outline" size="sm" className="h-8 text-xs"><Link2 className="size-3.5 me-1.5" /> {t('dashboard.action.pasteAUrl')}</Button>
          </Link>
          <Link to="/integrations">
            <Button variant="outline" size="sm" className="h-8 text-xs">{t('dashboard.action.connectAClient')}</Button>
          </Link>
        </div>
      </div>

      {/* steps is null when the onboarding fetch failed. Onboarding is
          additive: the dropzone above is the part that matters, and it stands
          on its own. */}
      {steps && (
        showPicker ? (
          <PurposePicker onPick={(p) => { void setPurpose(p); }} onSkip={() => setSkipped(true)} />
        ) : (
          <OnboardingChecklist purpose={purpose} steps={steps} />
        )
      )}
    </div>
  );
}
