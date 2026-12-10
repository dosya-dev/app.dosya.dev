import { KeyRound } from 'lucide-react';
import { useState, useEffect, useCallback } from 'react';
import { req } from '@/api/req';
import { ApiKeysSection, type ApiKey } from '@/components/api-keys/api-keys-section';
import { ErrorState } from '@/components/ui/error-state';
import { SectionSkeleton, type Workspace } from './shared';

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  // A failed first load used to fall through to the "no keys yet" copy. A
  // failed reload keeps the keys already on screen.
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    setLoadError(null);
    const res = await req<{ ok: boolean; keys: ApiKey[]; error?: string }>('/api/me/api-keys');
    if (res.ok) setKeys(res.keys ?? []);
    else setLoadError(res.error ?? '');
  }, []);

  useEffect(() => {
    void loadKeys();
    void req<{ ok: boolean; workspaces: Workspace[] }>('/api/workspaces').then((res) => { if (res.ok) setWorkspaces(res.workspaces); });
  }, [loadKeys]);

  if (keys === null && loadError !== null) return <ErrorState inline icon={KeyRound} description={loadError} onRetry={() => { void loadKeys(); }} />;
  if (keys === null) return <SectionSkeleton />;
  return <ApiKeysSection keys={keys} workspaces={workspaces} onChanged={loadKeys} />;
}
