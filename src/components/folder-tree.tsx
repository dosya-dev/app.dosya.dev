import { type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronRight, FolderOpen, Loader2 } from 'lucide-react';
import { folderIconSrc } from '@/lib/helpers';
import { type PickerFolder } from '@/lib/folders';
import { useT } from '@/lib/i18n';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';

/**
 * Presentational lazy folder tree. Renders whatever levels have been loaded into
 * `childrenByParent`; expanding a folder is the caller's job (onToggle), which
 * fetches that folder's children on demand. `excludeId` prunes a node + subtree.
 */
export function FolderTree({
  childrenByParent, expanded, loading, rootKey,
  selectedId, onSelect, onToggle, excludeId = null,
  errors, onRetry,
}: {
  childrenByParent: Map<string | null, PickerFolder[]>;
  expanded: Set<string>;
  loading: Set<string>;
  rootKey: string;
  selectedId: string | null;
  onSelect: (folder: PickerFolder) => void;
  onToggle: (id: string) => void;
  excludeId?: string | null;
  /** Levels whose fetch failed (null = roots), with the reason. Shown instead of "no folders". */
  errors?: Map<string | null, string>;
  /** Refetches one failed level. */
  onRetry?: (parentId: string | null) => void;
}) {
  const t = useT();
  const rowCls = (id: string) =>
    `w-full flex items-center gap-1.5 py-1.5 pe-3 text-xs rounded-md hover:bg-muted/50 text-start ${selectedId === id ? 'bg-primary/10' : ''}`;

  const renderLevel = (parentId: string | null, depth: number): React.ReactNode => {
    const kids = (childrenByParent.get(parentId) ?? []).filter((f) => f.id !== excludeId);
    return kids.map((f) => (
      <div key={f.id}>
        <button className={rowCls(f.id)} style={{ paddingInlineStart: 8 + depth * 16 }} onClick={() => onSelect(f)}>
          {f.has_children ? (
            <ChevronRight
              className={`size-3 text-muted-foreground shrink-0 transition-transform ${expanded.has(f.id) ? 'rotate-90' : 'rtl:rotate-180'}`}
              onClick={(e: ReactMouseEvent) => { e.stopPropagation(); onToggle(f.id); }}
            />
          ) : (
            <span className="size-3 shrink-0" />
          )}
          <img src={folderIconSrc(f.file_count)} alt="" className="size-4 shrink-0" />
          <span className="flex-1 truncate" dir="auto">{f.name}</span>
          {loading.has(f.id) && <Loader2 className="size-3 animate-spin text-muted-foreground shrink-0" />}
        </button>
        {expanded.has(f.id) && (errors?.has(f.id) ? (
          <ErrorState
            inline
            className="my-1"
            description={errors.get(f.id)}
            onRetry={onRetry ? () => onRetry(f.id) : undefined}
          />
        ) : renderLevel(f.id, depth + 1))}
      </div>
    ));
  };

  const rootsLoading = loading.has(rootKey);
  const roots = childrenByParent.get(null) ?? [];
  if (rootsLoading && roots.length === 0) {
    return <div className="flex items-center justify-center py-4"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>;
  }
  if (roots.length === 0 && errors?.has(null)) {
    return <ErrorState inline description={errors.get(null)} onRetry={onRetry ? () => onRetry(null) : undefined} />;
  }
  if (roots.length === 0) {
    return <EmptyState size="inline" icon={FolderOpen} title={t('common.empty.noFoldersYet')} />;
  }
  return <>{renderLevel(null, 0)}</>;
}
