/**
 * The one message box on the sign-in page.
 *
 * Every outcome of a sign-in attempt lands in the same spot, under the
 * heading, so a screen reader announces it and nobody has to hunt for it.
 * Red and amber boxes stop the person (role="alert"); grey and green ones
 * only tell them something (role="status").
 */

import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Lock, Mail } from 'lucide-react';

export type AuthAlertTone = 'error' | 'warning' | 'info' | 'success';

const TONES: Record<AuthAlertTone, { box: string; icon: typeof CircleAlert; role: 'alert' | 'status' }> = {
  error: {
    box: 'bg-red-50 border-red-200 text-red-800 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300',
    icon: CircleAlert,
    role: 'alert',
  },
  warning: {
    box: 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-200',
    icon: Lock,
    role: 'alert',
  },
  info: {
    box: 'bg-zinc-100 border-zinc-300 text-zinc-800 dark:bg-white/5 dark:border-white/15 dark:text-zinc-200',
    icon: Mail,
    role: 'status',
  },
  success: {
    box: 'bg-green-50 border-green-300 text-green-800 dark:bg-green-500/10 dark:border-green-500/30 dark:text-green-300',
    icon: CircleCheck,
    role: 'status',
  },
};

export function AuthAlert({
  tone,
  title,
  children,
  id,
}: {
  tone: AuthAlertTone;
  title: ReactNode;
  /** Optional second line and actions, under the title. */
  children?: ReactNode;
  id?: string;
}) {
  const { box, icon: Icon, role } = TONES[tone];
  return (
    <div id={id} role={role} dir="auto" className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${box}`}>
      <Icon className="mt-0.5 size-[18px] shrink-0" aria-hidden="true" />
      <div className="min-w-0 leading-snug">
        <p className="font-semibold">{title}</p>
        {children ? <div className="mt-1 text-[13px] leading-normal [&_a]:font-semibold [&_a]:underline [&_a]:underline-offset-[3px]">{children}</div> : null}
      </div>
    </div>
  );
}
