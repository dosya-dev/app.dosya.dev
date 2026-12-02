import { apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useSession } from '@/stores/session';
import { OFFICE_APP_ICONS, OFFICE_APP_NAMES, officeAppFor, openInOffice } from '@/lib/office-launch';

/**
 * "Open in Microsoft Word for the web" (or Excel, PowerPoint): the Microsoft
 * 365 entry point, worded and iconed the way Microsoft's CSPP UI guidelines
 * require. Renders nothing for a file Office cannot open, or while the
 * feature is gated off for this account (me.user.features.office_online).
 */
export function OpenInOffice({ fileId, fileName, variant }: { fileId: string; fileName: string; variant: 'toolbar' | 'panel' }) {
  const t = useT();
  const enabled = useSession((s) => !!s.user?.features?.office_online);
  const app = officeAppFor(fileName);
  if (!enabled || !app) return null;

  const label = t('common.label.openInAppForTheWeb', { app: OFFICE_APP_NAMES[app] });
  const icon = <img src={OFFICE_APP_ICONS[app]} alt="" aria-hidden="true" className="size-3.5" />;
  const open = () => {
    openInOffice(fileId).catch((e) => toast.error(apiErrorMessage(e)));
  };

  if (variant === 'panel') {
    return (
      <Button variant="outline" size="sm" className="w-full justify-start gap-2 h-10 text-xs" onClick={open}>
        {icon} {label}
      </Button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      className="h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-xs font-medium hover:bg-muted whitespace-nowrap"
    >
      {icon} {label}
    </button>
  );
}
