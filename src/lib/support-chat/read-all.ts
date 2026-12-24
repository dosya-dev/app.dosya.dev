import type { ChatMessage } from './types';

// Upper bound on pages of one thread (50 messages each unless asked for more).
const MAX_PAGES = 40;

/**
 * A whole thread over REST, oldest first. `after` is exclusive on whole seconds,
 * so each page re-asks from one second earlier and duplicates are dropped by id;
 * a page that adds nothing ends the walk.
 */
export async function readAll(readPage: (after?: number) => Promise<ChatMessage[]>): Promise<ChatMessage[]> {
  const byId = new Map<string, ChatMessage>();
  let after: number | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await readPage(after);
    let added = 0;
    for (const m of page) {
      if (!byId.has(m.id)) { byId.set(m.id, m); added++; }
    }
    if (added === 0 || page.length === 0) break;
    after = Math.max(1, page[page.length - 1].created_at - 1);
  }
  return [...byId.values()].sort((a, b) => a.created_at - b.created_at);
}
