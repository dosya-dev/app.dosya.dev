import { useNavigate } from 'react-router-dom';
import { useE2ee } from '@/stores/e2ee';
import { useWorkspace } from '@/stores/workspace';
import { useIntroSeen } from '@/lib/vault-intro-seen';
import { VaultIntro } from '@/components/e2ee/vault-intro';
import { EncryptedBrowser } from '@/components/e2ee/encrypted-browser';
import { UnlockGate, RecoveryKeyDialog } from '@/components/e2ee/unlock-gate';

export default function EncryptedPage() {
  const status = useE2ee((s) => s.status);
  const workspaceId = useWorkspace((s) => s.activeId);
  const [introSeen, markIntroSeen] = useIntroSeen(workspaceId);
  const navigate = useNavigate();
  // Vault stays unlocked across a workspace switch, so a new workspace meets
  // the intro here too (the locked case is the gate's).
  const showOpenIntro = status === 'unlocked' && !introSeen;
  return (
    <>
      {/* Unlocked, the browser owns its own full-height split layout (left
          Space menu + scrolling content), so it gets no width wrapper here -
          the same arrangement /files uses. The locked gate is a plain
          centered card and keeps the narrow wrapper. */}
      {showOpenIntro ? (
        <div className="mx-auto w-full max-w-6xl px-4 py-6">
          <VaultIntro mode="open" onContinue={markIntroSeen} onNotNow={() => navigate('/files')} />
        </div>
      ) : status === 'unlocked' ? (
        <EncryptedBrowser />
      ) : (
        <div className="mx-auto w-full max-w-6xl px-4 py-6">
          <UnlockGate />
        </div>
      )}
      {/* Mounted outside the branch above so it survives setup()'s
          simultaneous status→'unlocked' flip (see unlock-gate.tsx). */}
      <RecoveryKeyDialog />
    </>
  );
}
