/**
 * axe-core in jsdom, for component tests. Same tag set as the desktop app's
 * end-to-end audit (apps/desktop/tests/e2e/a11y.spec.ts): WCAG 2.0, 2.1 and
 * 2.2, levels A and AA.
 *
 * Colour contrast is off: jsdom has no layout or computed colours, so axe
 * cannot judge it here (the colour tokens have their own tests). The page
 * title is off too: a component test renders no page, and every route's
 * title is covered by lib/page-title's own tests.
 */
import axe from 'axe-core';

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export interface AxeFinding { rule: string; impact: string | null | undefined; nodes: string[] }

/** Every violation under `node` (the whole document by default), compactly. */
export async function axeViolations(node: Element | Document = document): Promise<AxeFinding[]> {
  const results = await axe.run(node as Element, {
    runOnly: { type: 'tag', values: AXE_TAGS },
    rules: { 'color-contrast': { enabled: false }, 'document-title': { enabled: false } },
  });
  return results.violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
  }));
}
