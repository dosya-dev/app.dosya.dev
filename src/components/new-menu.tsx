import { ChevronDown, FileCode, FileText, FileType, FolderPlus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useT } from '@/lib/i18n';
import type { NewFileKind } from '@/lib/blank-files';
import { OFFICE_APP_ICONS, OFFICE_APP_NAMES, type OfficeApp } from '@/lib/office-launch';

const OFFICE_APPS: OfficeApp[] = ['word', 'excel', 'powerpoint'];

/**
 * The files toolbar's "New" button: a folder, or a blank Markdown, text or
 * Word file in the current folder. Each choice is passed only when the role
 * can do it (`onNewFolder` needs create_folders, `onNewFile` upload_files);
 * the whole button is gone when neither is. Items read short ("Folder")
 * under the "New" button; their accessible names say the whole thing.
 *
 * `onNewOffice` (upload_files and the Microsoft 365 feature) adds "New in
 * Microsoft Word for the web" and its Excel and PowerPoint siblings, named
 * and iconed as Microsoft's CSPP UI guidelines require.
 */
export function NewMenu({ onNewFolder, onNewFile, onNewOffice }: {
  onNewFolder?: () => void;
  onNewFile?: (kind: NewFileKind) => void;
  onNewOffice?: (app: OfficeApp) => void;
}) {
  const t = useT();
  if (!onNewFolder && !onNewFile && !onNewOffice) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" />}>
        <Plus className="size-3.5" /> {t('files.action.new')} <ChevronDown className="size-3 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {onNewFolder && <DropdownMenuItem aria-label={t('common.action.newFolder')} onClick={onNewFolder}><FolderPlus className="size-3.5 me-2" /> {t('common.label.folder')}</DropdownMenuItem>}
        {onNewFile && (
          <>
            <DropdownMenuItem aria-label={t('files.heading.newMarkdownFile')} onClick={() => onNewFile('md')}><FileCode className="size-3.5 me-2" /> {t('files.action.markdownFile')}</DropdownMenuItem>
            <DropdownMenuItem aria-label={t('files.heading.newTextFile')} onClick={() => onNewFile('txt')}><FileText className="size-3.5 me-2" /> {t('files.action.textFile')}</DropdownMenuItem>
            <DropdownMenuItem aria-label={t('files.heading.newWordDocument')} onClick={() => onNewFile('docx')}><FileType className="size-3.5 me-2" /> {t('files.action.wordDocument')}</DropdownMenuItem>
          </>
        )}
        {onNewOffice && (
          <>
            <DropdownMenuSeparator />
            {OFFICE_APPS.map((app) => {
              const label = t('files.action.newInAppForTheWeb', { app: OFFICE_APP_NAMES[app] });
              return (
                <DropdownMenuItem key={app} aria-label={label} onClick={() => onNewOffice(app)}>
                  <img src={OFFICE_APP_ICONS[app]} alt="" aria-hidden="true" className="size-3.5 me-2" /> {label}
                </DropdownMenuItem>
              );
            })}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
