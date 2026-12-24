import { describe, it, expect, vi, afterEach } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { createBlankFile, folderHasName } = await import('./new-file');
const { ApiError } = await import('@/api/client');

afterEach(() => { apiMock.mockReset(); });

function serve(listing: { files?: { name: string }[]; folders?: { name: string }[] }, upload = () => Promise.resolve<unknown>({ ok: true, file: { id: 'file_new', name: 'Plan.md' } })) {
  apiMock.mockImplementation((path: string) => {
    if (path.startsWith('/api/files?')) return Promise.resolve({ ok: true, ...listing });
    if (path.startsWith('/api/upload/file?')) return upload();
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}
const uploads = () => apiMock.mock.calls
  .filter(([p]) => p.startsWith('/api/upload/'))
  .map(([p, init]) => ({ query: Object.fromEntries(new URL(p, 'https://x').searchParams), init: init as RequestInit }));

describe('folderHasName', () => {
  it('asks the folder with the listing params and matches exactly, ignoring case', async () => {
    serve({ files: [{ name: 'plan.MD' }], folders: [] });
    expect(await folderHasName({ workspaceId: 'ws_1', folderId: 'fld_1', name: 'Plan.md', unlockToken: 'tok' })).toBe(true);
    const url = new URL(apiMock.mock.calls[0][0], 'https://x');
    expect(url.pathname).toBe('/api/files');
    expect(url.searchParams.get('workspace_id')).toBe('ws_1');
    expect(url.searchParams.get('folder_id')).toBe('fld_1');
    expect(url.searchParams.get('q')).toBe('Plan.md');
    expect(url.searchParams.get('ut')).toBe('tok');
  });
  it('counts folders, and ignores substring hits', async () => {
    serve({ files: [{ name: 'Plan.md.bak' }], folders: [{ name: 'PLAN.MD' }] });
    expect(await folderHasName({ workspaceId: 'ws_1', folderId: null, name: 'Plan.md' })).toBe(true);
    serve({ files: [{ name: 'Plan.md.bak' }], folders: [] });
    expect(await folderHasName({ workspaceId: 'ws_1', folderId: null, name: 'Plan.md' })).toBe(false);
  });
  it('sends no folder_id at the root', async () => {
    serve({});
    await folderHasName({ workspaceId: 'ws_1', folderId: null, name: 'a.txt' });
    expect(new URL(apiMock.mock.calls[0][0], 'https://x').searchParams.has('folder_id')).toBe(false);
  });
});

describe('createBlankFile', () => {
  it('a taken name never reaches the upload API', async () => {
    serve({ files: [{ name: 'Plan.md' }] });
    const res = await createBlankFile({ workspaceId: 'ws_1', folderId: 'fld_1', name: 'Plan.md', kind: 'md' });
    expect(res).toEqual({ ok: false, conflict: true });
    expect(uploads()).toEqual([]);
  });

  it('PUTs the blank bytes into the folder in one request, without file_id, and returns the new id', async () => {
    serve({});
    const res = await createBlankFile({ workspaceId: 'ws_1', folderId: 'fld_1', name: 'Plan & more.md', kind: 'md' });
    expect(res).toEqual({ ok: true, fileId: 'file_new', name: 'Plan.md' });
    // Version 0: only as a new file, so nothing of that name can be replaced.
    expect(uploads()).toEqual([{
      query: { workspace_id: 'ws_1', folder_id: 'fld_1', file_name: 'Plan & more.md', expected_version: '0' },
      init: { method: 'PUT', headers: { 'Content-Type': 'text/markdown' }, body: expect.any(Blob) },
    }]);
    expect((uploads()[0].init.body as Blob).size).toBe(0);
  });

  it('a Word document uploads the 1735-byte blank docx, at the root without a folder_id', async () => {
    serve({});
    await createBlankFile({ workspaceId: 'ws_1', folderId: null, name: 'Letter.docx', kind: 'docx' });
    const [{ query, init }] = uploads();
    expect(query).toEqual({ workspace_id: 'ws_1', file_name: 'Letter.docx', expected_version: '0' });
    expect(init.headers).toEqual({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect((init.body as Blob).size).toBe(1735);
  });

  // The folder has the file, but the listing did not say so: it was made a
  // moment ago, or this person may not see it. Asked for a new file, the server
  // refuses; not asked, it stores the empty file as the next version of that one.
  it.each([
    ['made a moment ago', { ok: false, error: 'version_conflict', current_version: 3 }],
    ['this person may not see', { ok: false, error: 'A file with this name already exists in this folder', code: 'name_conflict' }],
  ])('a file the listing missed, %s, is reported as taken', async (_which, answer) => {
    serve({}, () => Promise.reject(new ApiError(409, JSON.stringify(answer))));
    const res = await createBlankFile({ workspaceId: 'ws_1', folderId: 'fld_1', name: 'Plan.md', kind: 'md' });
    expect(res).toEqual({ ok: false, conflict: true });
    expect(uploads().map((u) => u.query.expected_version)).toEqual(['0']);
  });

  it('any other 409 is not taken for a name', async () => {
    const refusal = new ApiError(409, JSON.stringify({ ok: false, error: 'Too many uploads at once' }));
    serve({}, () => Promise.reject(refusal));
    await expect(createBlankFile({ workspaceId: 'ws_1', folderId: null, name: 'a.txt', kind: 'txt' })).rejects.toBe(refusal);
  });

  it('a refusal reaches the caller as the API error it is', async () => {
    const refused = new ApiError(413, JSON.stringify({ ok: false, error: 'Storage limit reached' }));
    serve({}, () => Promise.reject(refused));
    await expect(createBlankFile({ workspaceId: 'ws_1', folderId: null, name: 'a.txt', kind: 'txt' })).rejects.toBe(refused);
  });

  it('an answer without a file is an error, not a new file', async () => {
    serve({}, () => Promise.resolve({ ok: true }));
    const res = await createBlankFile({ workspaceId: 'ws_1', folderId: null, name: 'a.txt', kind: 'txt' });
    expect(res.ok).toBe(false);
  });
});
