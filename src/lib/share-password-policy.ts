/**
 * A live link with no password in a workspace that requires one on every
 * share link (workspace_settings.force_share_password). Such a link does not
 * open - every public share door refuses it with
 * `share_password_required_by_workspace` - until its owner adds a password in
 * the link's settings or the setting is turned off. The Shared page marks it.
 */
export function linkNeedsPassword(
  link: { is_password_protected: number | boolean; status: string },
  forcePassword: boolean,
): boolean {
  if (!forcePassword || link.is_password_protected) return false;
  return link.status === 'active' || link.status === 'expiring';
}
