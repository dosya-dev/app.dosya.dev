/**
 * Report and Block (App Review Guideline 1.2), the same two features the phone
 * and desktop apps have: anything another person put in front of you (a file
 * or folder in a workspace, a comment, a link shared with you) can be
 * reported, and the person can be blocked.
 *
 * POST /api/reports files the report in the team's abuse queue. The server
 * filters a blocked person's comments, shares and invites out of every list,
 * so after a block the caller only refetches what it shows.
 */
import { api } from '@/api/client';
import type { MessageKey } from '@/i18n/keys';

export type ReportTargetType = 'file' | 'folder' | 'comment' | 'share';

/** The API's reason values, in the order the dialog lists them. */
export const REPORT_REASONS = [
  'illegal', 'csam', 'malware', 'phishing', 'harassment', 'hate',
  'sexual', 'privacy', 'copyright', 'spam', 'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** Holds keys, not text: the label is looked up when the row renders. */
export const REPORT_REASON_LABEL: Record<ReportReason, MessageKey> = {
  illegal: 'moderation.label.reasonIllegal',
  csam: 'moderation.label.reasonCsam',
  malware: 'moderation.label.reasonMalware',
  phishing: 'moderation.label.reasonPhishing',
  harassment: 'moderation.label.reasonHarassment',
  hate: 'moderation.label.reasonHate',
  sexual: 'moderation.label.reasonSexual',
  privacy: 'moderation.label.reasonPrivacy',
  copyright: 'moderation.label.reasonCopyright',
  spam: 'moderation.label.reasonSpam',
  other: 'moderation.label.reasonOther',
};

/** The server's cap on `details`. */
export const REPORT_DETAILS_MAX = 5000;
/** The server keeps 200 characters of the name; a comment excerpt is cut to that here. */
export const REPORT_NAME_MAX = 200;

/** What is being reported, as the caller knows it. */
export interface ReportTarget {
  type: ReportTargetType;
  id: string;
  /** What the user saw: a file name, a link name, an excerpt of the comment. */
  name: string;
  workspaceId?: string | null;
  /** The person behind it, when the caller knows (an uploader, a comment's author, a share's sender). */
  reportedUserId?: string | null;
}

/** The request body for POST /api/reports; empty fields are left out. */
export function reportBody(target: ReportTarget, reason: ReportReason, details: string): Record<string, string> {
  const body: Record<string, string> = { target_type: target.type, target_id: target.id, reason };
  const name = target.name.trim().slice(0, REPORT_NAME_MAX);
  if (name) body.target_name = name;
  if (target.workspaceId) body.workspace_id = target.workspaceId;
  if (target.reportedUserId) body.reported_user_id = target.reportedUserId;
  const trimmed = details.trim().slice(0, REPORT_DETAILS_MAX);
  if (trimmed) body.details = trimmed;
  return body;
}

export async function submitReport(target: ReportTarget, reason: ReportReason, details: string): Promise<string | null> {
  const res = await api<{ ok: boolean; reference?: string }>('/api/reports', {
    method: 'POST',
    body: JSON.stringify(reportBody(target, reason, details)),
  });
  return res.reference ?? null;
}

export interface BlockedPerson {
  id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  created_at: number;
}

export const BLOCKS_KEY = ['me', 'blocks'] as const;

export async function listBlocks(): Promise<BlockedPerson[]> {
  const res = await api<{ ok: boolean; blocks?: BlockedPerson[] }>('/api/me/blocks');
  return res.blocks ?? [];
}

/** Who to block: an account id, or the token of an invitation they sent. */
export type BlockTarget = { userId: string } | { inviteToken: string };

export async function blockPerson(target: BlockTarget): Promise<void> {
  const body = 'userId' in target ? { user_id: target.userId } : { invite_token: target.inviteToken };
  await api('/api/me/blocks', { method: 'POST', body: JSON.stringify(body) });
}

export async function unblockPerson(userId: string): Promise<void> {
  await api(`/api/me/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}

/** The name a blocked person is listed under. */
export function blockedDisplayName(p: Pick<BlockedPerson, 'id' | 'name' | 'email'>): string {
  return p.name?.trim() || p.email || p.id;
}

/**
 * The invitation token behind a team_invite_received notification. The server
 * links it as "/invite/<token>"; POST /api/me/blocks takes the token and finds
 * the inviter itself, so the client never needs the inviter's id.
 */
export function inviteTokenFromLink(type: string, path: string | null | undefined): string | null {
  if (type !== 'team_invite_received') return null;
  const m = typeof path === 'string' ? path.match(/^\/invite\/([^/?#]+)\/?$/) : null;
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}
