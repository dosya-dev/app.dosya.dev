// The Album pages' filter chips: a row of toggle buttons, one pressed.
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

export function Chips<T extends string>({ chips, value, onChange, label }: {
  chips: { id: T; labelKey: MessageKey }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  const t = useT();
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {chips.map((c) => {
        const on = c.id === value;
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            data-chip={c.id}
            onClick={() => onChange(c.id)}
            className={`h-8.5 rounded-full border px-3.5 text-[13.5px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500 ${
              on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground/80 hover:border-foreground/30'
            }`}
          >
            {t(c.labelKey)}
          </button>
        );
      })}
    </div>
  );
}
