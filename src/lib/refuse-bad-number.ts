/** The least a size limit can be, about 1 KB. */
const MIN_SIZE_MB = 0.001;

/**
 * The `min` of a size field that holds `typed`. The server takes 0 for "no
 * limit", and whoever typed it did not mean that. Only for such a value: with
 * it there from the start, the field's arrows would count 0.001, 1.001, 2.001.
 */
export const minSizeMb = (typed: string): number =>
  (typed.trim() && Number(typed) < MIN_SIZE_MB ? MIN_SIZE_MB : 0);

/**
 * Stops at the first number field that cannot be used, and lets the browser
 * say why right there. Such a field hands over "" for text that is not a
 * number, which would pass for "no limit"; only the field itself knows.
 * `reveal` puts the fields on screen, where one can take the focus.
 */
export function refuseBadNumber(fields: (HTMLInputElement | null)[], reveal: () => void): boolean {
  const bad = fields.find((f) => f && !f.validity.valid);
  if (!bad) return false;
  reveal();
  bad.focus();
  bad.reportValidity();
  return true;
}
