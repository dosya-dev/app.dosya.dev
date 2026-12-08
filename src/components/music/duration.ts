import { formatNumber } from '@/lib/format-locale';
import type { T } from '@/i18n/translator';

/** "48 min" or "1 hr 5 min" for a list's total play time. */
export function listDuration(ms: number, t: T): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  return hours > 0
    ? t('music.label.durationHoursMinutes', { hours: formatNumber(hours), minutes: formatNumber(minutes) })
    : t('music.label.durationMinutes', { minutes: formatNumber(minutes) });
}
