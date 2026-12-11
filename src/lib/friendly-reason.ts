/**
 * Server and transport wording that means nothing to a person ("Internal
 * error", "HTTP 502", "Failed to fetch"). Callers often pass `err.message`
 * straight through; these get our own sentence instead.
 */
const RAW_REASON = /^(internal( server)? error|internal_error|http \d{3}.*|request failed.*|failed to fetch|load failed|bad gateway|service unavailable|gateway time-?out|\d{3})\.?$/i;

export function friendlyReason(reason: string | null | undefined): string | null | undefined {
  if (typeof reason !== 'string') return reason;
  return RAW_REASON.test(reason.trim()) ? undefined : reason;
}
