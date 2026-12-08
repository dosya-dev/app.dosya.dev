/**
 * True while a modal layer above a full-screen surface (the file viewer)
 * should get the keyboard instead of that surface's document-level
 * shortcuts: the key came from inside a dialog or menu, or a dialog is open
 * (Base UI dialogs render role="dialog" in a portal, so focus may sit on
 * their title or body rather than in a field).
 *
 * The surface itself is a dialog too (role="dialog" on the viewer root, so
 * Tab stays inside it and a screen reader knows where it is). It marks its
 * root `data-viewer-root`, and that one layer does not count: a key from a
 * button in the viewer's own header still drives the viewer, while a menu or
 * dialog opened on top of it still takes the keyboard.
 */
const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

export function overlayOwnsKeyboard(target: Element | null, doc: Document = document): boolean {
  if (target && typeof target.closest === 'function') {
    const layer = target.closest(LAYER);
    if (layer && !layer.hasAttribute('data-viewer-root')) return true;
  }
  return doc.querySelector('[data-slot="dialog-content"], [data-slot="sheet-content"], [role="alertdialog"]') !== null;
}
