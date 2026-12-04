// apps/web/src/lib/safe-link.ts
//
// The one link allowlist for Markdown written by someone else: the editor
// preview (md-render.ts) and the file preview (markdown.ts) both ask here, so
// a file cannot get a link through one surface that the other would refuse.
//
// Only absolute http(s) and mailto targets pass. The URL parser does the
// judging rather than a regex, so case tricks (JaVaScRiPt:), stray control
// characters and tabs, and percent-encoding all land on the same protocol the
// browser would act on. Anything it cannot parse as absolute - relative paths,
// #anchors, entity-encoded schemes - fails closed: those would resolve against
// the app's own origin, never inside the file.

const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export function isPreviewLink(href: string | null | undefined): boolean {
  if (!href) return false;
  try {
    return LINK_PROTOCOLS.has(new URL(href).protocol);
  } catch {
    return false;
  }
}
