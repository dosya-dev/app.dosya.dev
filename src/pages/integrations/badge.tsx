import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { IntegrationLayout, Step } from '@/components/integrations/integration-layout';
import { CodeBlock } from '@/components/integrations/code-block';
import {
  getIntegration, badgeSnippet, BADGE_FILES, BADGE_SIZE, type BadgeTheme,
} from '@/lib/integrations';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { richText } from '@/lib/rich-text';

const meta = getIntegration('badge')!;

const THEMES: { id: BadgeTheme; label: MessageKey; hint: MessageKey }[] = [
  { id: 'auto', label: 'integrations-badge.label.auto', hint: 'integrations-badge.description.autoHint' },
  { id: 'light', label: 'integrations-badge.label.light', hint: 'integrations-badge.description.lightHint' },
  { id: 'dark', label: 'integrations-badge.label.dark', hint: 'integrations-badge.description.darkHint' },
];

type Builder = 'wordpress' | 'squarespace' | 'wix' | 'webflow' | 'shopify' | 'html';

// Product names stay as they are in every language; only "Any HTML site" is ours.
const BUILDERS: { id: Builder; name: string | MessageKey; steps: MessageKey[] }[] = [
  { id: 'wordpress', name: 'WordPress', steps: ['integrations-badge.description.wordpressStep1', 'integrations-badge.description.wordpressStep2', 'integrations-badge.description.wordpressStep3'] },
  { id: 'squarespace', name: 'Squarespace', steps: ['integrations-badge.description.squarespaceStep1', 'integrations-badge.description.squarespaceStep2', 'integrations-badge.description.squarespaceStep3'] },
  { id: 'wix', name: 'Wix', steps: ['integrations-badge.description.wixStep1', 'integrations-badge.description.wixStep2', 'integrations-badge.description.wixStep3'] },
  { id: 'webflow', name: 'Webflow', steps: ['integrations-badge.description.webflowStep1', 'integrations-badge.description.webflowStep2', 'integrations-badge.description.webflowStep3'] },
  { id: 'shopify', name: 'Shopify', steps: ['integrations-badge.description.shopifyStep1', 'integrations-badge.description.shopifyStep2', 'integrations-badge.description.shopifyStep3'] },
  { id: 'html', name: 'integrations-badge.label.anyHtmlSite', steps: ['integrations-badge.description.htmlStep1', 'integrations-badge.description.htmlStep2', 'integrations-badge.description.htmlStep3'] },
];

export default function BadgeSetup() {
  const t = useT();
  const id = useId();
  const [theme, setTheme] = useState<BadgeTheme>('auto');
  const [builder, setBuilder] = useState<Builder>('wordpress');
  const current = BUILDERS.find((b) => b.id === builder)!;
  const builderName = (b: (typeof BUILDERS)[number]) => (b.id === 'html' ? t(b.name as MessageKey) : b.name);

  // The preview shows what each ground will actually get: Auto gives each its
  // own file, Light and Dark put the one chosen file on both.
  const onLight = theme === 'dark' ? BADGE_FILES.dark : BADGE_FILES.light;
  const onDark = theme === 'light' ? BADGE_FILES.light : BADGE_FILES.dark;

  return (
    <IntegrationLayout icon={meta.icon} title={meta.title} description={meta.description}>
      <div className="mb-6 flex items-start gap-3 rounded-lg border bg-muted/30 p-3">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="text-sm">
          <p className="font-medium">{t('integrations-badge.label.forSitesBackedUpHere')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {richText(t('integrations-badge.description.whoMayUseItLink1'), {
              link1: (
                <Link to="/integrations/wordpress" className="underline underline-offset-2 hover:text-foreground">
                  {t('integrations-badge.action.backUpAWordpressSite')}
                </Link>
              ),
            })}
          </p>
        </div>
      </div>

      <Step n={1} title={t('integrations-badge.heading.pickAStyle')}>
        <fieldset>
          <legend className="sr-only">{t('integrations-badge.label.badgeStyle')}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {THEMES.map((th) => (
              <label
                key={th.id}
                className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border bg-card p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring ${
                  theme === th.id ? 'border-foreground' : 'hover:border-foreground/30'
                }`}
              >
                <input
                  type="radio"
                  name={`${id}-theme`}
                  value={th.id}
                  checked={theme === th.id}
                  onChange={() => setTheme(th.id)}
                  className="sr-only"
                />
                <span className="text-sm font-semibold text-foreground">{t(th.label)}</span>
                <span className="text-xs text-muted-foreground">{t(th.hint)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-2 pt-1 sm:grid-cols-2">
          <figure className="m-0 flex h-28 flex-col items-center justify-center gap-2.5 rounded-lg border bg-white">
            <img src={`/badges/${onLight}`} alt="" width={BADGE_SIZE.width} height={BADGE_SIZE.height} />
            <figcaption className="text-[11px] text-neutral-600">{t('integrations-badge.label.onALightPage')}</figcaption>
          </figure>
          <figure className="m-0 flex h-28 flex-col items-center justify-center gap-2.5 rounded-lg border border-neutral-800 bg-neutral-950">
            <img src={`/badges/${onDark}`} alt="" width={BADGE_SIZE.width} height={BADGE_SIZE.height} />
            <figcaption className="text-[11px] text-neutral-400">{t('integrations-badge.label.onADarkPage')}</figcaption>
          </figure>
        </div>
      </Step>

      <Step n={2} title={t('integrations-badge.heading.copyTheCode')}>
        <CodeBlock code={badgeSnippet(theme)} lang="html" />
        <p className="text-xs">{t('integrations-badge.description.imageLoadsFromDosya')}</p>
      </Step>

      <Step n={3} title={t('integrations-badge.heading.addItToYourSite')}>
        <div role="tablist" aria-label={t('integrations-badge.label.websiteBuilder')} className="flex flex-wrap gap-1 border-b">
          {BUILDERS.map((b) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              id={`${id}-tab-${b.id}`}
              aria-selected={builder === b.id}
              aria-controls={`${id}-panel`}
              onClick={() => setBuilder(b.id)}
              className={`-mb-px min-h-10 border-b-2 px-3 text-[13px] transition-colors ${
                builder === b.id
                  ? 'border-foreground font-semibold text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {builderName(b)}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${builder}`} className="pt-2">
          <ol className="list-decimal space-y-1 ps-5 text-foreground/85">
            {current.steps.map((key) => (
              <li key={key}>{richText(t(key), { emphasis1: <code>&lt;/footer&gt;</code> })}</li>
            ))}
          </ol>
        </div>
        <p className="text-xs">{t('integrations-badge.description.checkTheBadge')}</p>
      </Step>
    </IntegrationLayout>
  );
}
