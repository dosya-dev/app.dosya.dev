/**
 * The upload API stores a same-name upload as the next version of the file
 * that is there. A caller that makes a new file therefore sends
 * `expected_version: 0`: nothing of this name may exist yet.
 *
 * Whether an answer says that the name is in use after all: by a file the
 * person can see (`version_conflict`), or by one that is hidden from them
 * (`name_conflict`).
 */
export function isNameConflict(body: unknown): boolean {
  const answer = body as { error?: unknown; code?: unknown } | null | undefined;
  return answer?.error === 'version_conflict' || answer?.code === 'name_conflict';
}
