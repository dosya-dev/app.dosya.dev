// Album > Photos > Memories settings (/album/photos/memories): the person's own
// switch for Memories and what they hid, each with "Show again". Everything
// here is per person: nobody else's Memories change.
import { useId, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ArrowLeft, Images, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { FilePreviewImage } from '@/components/file-preview-image';
import { useAlbumMemoriesEnabled, useAlbumStatus } from '@/hooks/use-album-enabled';
import { useMemoryPrefs, useMemoryWrites } from '@/hooks/use-memories';
import { memoryKeyLabel } from '@/components/album/memories/memory-title';
import { isForbidden } from '@/lib/album-api';
import { useLocale, useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';

function Section({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      {empty ? <p className="text-sm text-muted-foreground">{t('album.memories.noneHidden')}</p> : children}
    </section>
  );
}

function HiddenRow({ label, onShow, busy }: { label: string; onShow: () => void; busy: boolean }) {
  const t = useT();
  const id = useId();
  return (
    <li className="flex items-center gap-3 py-2">
      <span id={id} className="min-w-0 flex-1 truncate text-sm">{label}</span>
      <Button variant="outline" size="sm" aria-describedby={id} disabled={busy} onClick={onShow}>{t('album.memories.showAgain')}</Button>
    </li>
  );
}

function HiddenPhoto({ id, name, onShow, busy }: { id: string; name: string; onShow: () => void; busy: boolean }) {
  const t = useT();
  const nameId = useId();
  return (
    <li className="flex flex-col gap-2" data-file-id={id}>
      <div className="aspect-square overflow-hidden rounded-md bg-muted">
        <FilePreviewImage
          fileId={id}
          fileName={name}
          size={256}
          alt=""
          className="h-full w-full object-cover"
          fallback={<div className="flex h-full w-full items-center justify-center"><Images className="size-6 text-muted-foreground/50" /></div>}
        />
      </div>
      <span id={nameId} className="sr-only">{name}</span>
      <Button variant="outline" size="sm" aria-describedby={nameId} disabled={busy} onClick={onShow}>{t('album.memories.showAgain')}</Button>
    </li>
  );
}

export default function AlbumMemoriesSettingsPage() {
  const t = useT();
  const { locale } = useLocale();
  const status = useAlbumStatus();
  const memoriesOn = useAlbumMemoriesEnabled();
  const wsId = useWorkspace((s) => s.activeId);
  const prefs = useMemoryPrefs(wsId, memoriesOn);
  const writes = useMemoryWrites(wsId);

  if (status !== 'loading' && !memoriesOn) return <Navigate to="/album/photos" replace />;

  const fail = () => toast.error(t('common.error.somethingWentWrong'));
  const run = (p: Promise<unknown>) => { p.catch(fail); };
  const busy = writes.undismiss.isPending || writes.unhideFiles.isPending;

  let body: ReactNode;
  if (status === 'loading' || prefs.isPending) {
    body = <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-16 rounded-lg" /><Skeleton className="h-24 rounded-lg" /></div>;
  } else if (prefs.isError) {
    body = isForbidden(prefs.error) ? (
      <p className="text-sm text-muted-foreground" data-testid="memories-no-access">{t('album.memories.settingsNoAccess')}</p>
    ) : (
      <div className="flex flex-col items-start gap-3" data-testid="memories-settings-error">
        <p className="text-sm">{t('album.memories.settingsError')}</p>
        <Button variant="outline" size="sm" onClick={() => void prefs.refetch()}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else {
    const p = prefs.data;
    const on = !p.memories_off;
    body = (
      <div className="flex flex-col gap-8">
        <div className="flex items-start gap-4 rounded-lg border p-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span id="memories-show-label" className="text-sm font-medium">{t('album.memories.show')}</span>
            <span id="memories-show-hint" className="text-sm text-muted-foreground">{t('album.memories.showHint')}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby="memories-show-label"
            aria-describedby="memories-show-hint"
            data-testid="memories-switch"
            disabled={writes.setOff.isPending}
            onClick={() => run(writes.setOff.mutateAsync(on))}
            className={`relative h-6 w-[42px] shrink-0 rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500 disabled:opacity-60 ${on ? 'bg-primary' : 'bg-muted-foreground/30'}`}
          >
            <span className={`absolute top-[3px] size-[18px] rounded-full bg-white shadow transition-[inset-inline-start] motion-reduce:transition-none ${on ? 'start-[21px]' : 'start-[3px]'}`} />
          </button>
        </div>

        <Section title={t('album.memories.hiddenMemories')} empty={p.dismissed.length === 0}>
          <ul className="divide-y" data-testid="hidden-memories">
            {p.dismissed.map((d) => (
              <HiddenRow key={d.key} label={memoryKeyLabel(d.key, locale)} busy={busy} onShow={() => run(writes.undismiss.mutateAsync(d.key))} />
            ))}
          </ul>
        </Section>

        <Section title={t('album.memories.hiddenDays')} empty={p.hidden_days.length === 0}>
          <ul className="divide-y" data-testid="hidden-days">
            {p.hidden_days.map((md) => (
              <HiddenRow key={md} label={memoryKeyLabel(`day:${md}`, locale)} busy={busy} onShow={() => run(writes.undismiss.mutateAsync(`day:${md}`))} />
            ))}
          </ul>
        </Section>

        <Section title={t('album.memories.hiddenPhotos')} empty={p.hidden_files.length === 0}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3" data-testid="hidden-photos">
            {p.hidden_files.map((f) => (
              <HiddenPhoto key={f.id} id={f.id} name={f.name} busy={busy} onShow={() => run(writes.unhideFiles.mutateAsync([f.id]))} />
            ))}
          </ul>
        </Section>
      </div>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6 px-4 pt-6 pb-14 sm:px-6 lg:px-10">
      <Link to="/album/photos" className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4 rtl:-scale-x-100" /> {t('common.heading.photos')}
      </Link>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('album.memories.settings')}</h1>
      {body}
    </div>
  );
}
