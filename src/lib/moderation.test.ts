import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: apiMock };
});

const {
  REPORT_REASONS, REPORT_REASON_LABEL, REPORT_NAME_MAX, blockPerson, blockedDisplayName, inviteTokenFromLink,
  listBlocks, reportBody, submitReport, unblockPerson,
} = await import('./moderation');

beforeEach(() => apiMock.mockReset());

describe('reportBody', () => {
  it('sends what the API takes and leaves empty fields out', () => {
    expect(reportBody({ type: 'file', id: 'f1', name: 'a.pdf', workspaceId: 'w1', reportedUserId: 'u2' }, 'spam', '  why  ')).toEqual({
      target_type: 'file', target_id: 'f1', target_name: 'a.pdf', workspace_id: 'w1', reported_user_id: 'u2', reason: 'spam', details: 'why',
    });
    expect(reportBody({ type: 'share', id: 'l1', name: '', workspaceId: null, reportedUserId: null }, 'other', '   ')).toEqual({
      target_type: 'share', target_id: 'l1', reason: 'other',
    });
  });

  it('caps the name at what the server keeps', () => {
    expect(reportBody({ type: 'comment', id: 'c1', name: 'x'.repeat(500) }, 'hate', '').target_name).toHaveLength(REPORT_NAME_MAX);
  });
});

describe('reasons', () => {
  it('match the API list and each has a moderation label', () => {
    expect([...REPORT_REASONS]).toEqual(['illegal', 'csam', 'malware', 'phishing', 'harassment', 'hate', 'sexual', 'privacy', 'copyright', 'spam', 'other']);
    for (const r of REPORT_REASONS) expect(REPORT_REASON_LABEL[r]).toMatch(/^moderation\.label\.reason/);
  });
});

describe('requests', () => {
  it('posts a report and returns its reference', async () => {
    apiMock.mockResolvedValue({ ok: true, reference: 'ct_1' });
    await expect(submitReport({ type: 'folder', id: 'd1', name: 'Docs' }, 'malware', '')).resolves.toBe('ct_1');
    expect(apiMock).toHaveBeenCalledWith('/api/reports', {
      method: 'POST', body: JSON.stringify({ target_type: 'folder', target_id: 'd1', reason: 'malware', target_name: 'Docs' }),
    });
  });

  it('lists, blocks by id or invite token, and unblocks', async () => {
    apiMock.mockResolvedValueOnce({ ok: true, blocks: [{ id: 'u1', name: 'Ada', email: 'a@x', avatar_url: null, created_at: 1 }] });
    await expect(listBlocks()).resolves.toHaveLength(1);
    apiMock.mockResolvedValue({ ok: true });
    await blockPerson({ userId: 'u1' });
    await blockPerson({ inviteToken: 'tok' });
    await unblockPerson('u/1');
    expect(apiMock.mock.calls).toEqual([
      ['/api/me/blocks'],
      ['/api/me/blocks', { method: 'POST', body: JSON.stringify({ user_id: 'u1' }) }],
      ['/api/me/blocks', { method: 'POST', body: JSON.stringify({ invite_token: 'tok' }) }],
      ['/api/me/blocks/u%2F1', { method: 'DELETE' }],
    ]);
  });
});

describe('inviteTokenFromLink', () => {
  it('reads the token from a team invite notification only', () => {
    expect(inviteTokenFromLink('team_invite_received', '/invite/tok_abc')).toBe('tok_abc');
    expect(inviteTokenFromLink('share_received', '/invite/tok_abc')).toBeNull();
    expect(inviteTokenFromLink('team_invite_received', '/teams')).toBeNull();
    expect(inviteTokenFromLink('team_invite_received', null)).toBeNull();
  });
});

describe('blockedDisplayName', () => {
  it('falls back from name to email to id', () => {
    expect(blockedDisplayName({ id: 'u1', name: ' Ada ', email: 'a@x' })).toBe('Ada');
    expect(blockedDisplayName({ id: 'u1', name: '', email: 'a@x' })).toBe('a@x');
    expect(blockedDisplayName({ id: 'u1', name: null, email: null })).toBe('u1');
  });
});
