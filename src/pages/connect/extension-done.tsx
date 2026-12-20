// apps/web/src/pages/connect/extension-done.tsx
import { useSearchParams } from 'react-router-dom';
import { AuthShell, AuthHeading } from '@/components/auth/auth-shell';
import { useT } from '@/lib/i18n';

/**
 * /connect/extension/done - the fallback callback for browsers without the
 * identity API. The extension's content script (injected on this URL only)
 * reads the code and state from the data attributes below; the person just
 * sees "you can close this tab".
 */
export default function ConnectExtensionDonePage() {
  const t = useT();
  const [params] = useSearchParams();
  const code = params.get('code') ?? '';
  const state = params.get('state') ?? '';
  return (
    <AuthShell width="wide">
      <AuthHeading title={t('connect-extension-done.heading.saveToDosyaIsConnected')} subtitle={t('connect-extension-done.description.youCanCloseThisTab')} />
      <div id="dosya-extension-callback" data-code={code} data-state={state} hidden />
    </AuthShell>
  );
}
