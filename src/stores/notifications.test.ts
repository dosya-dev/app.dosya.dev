import { describe, it, expect } from "vitest";
import { applySummary } from "./notifications";

describe("applySummary", () => {
  it("does NOT flag hasNew on first load (no prior latest) - only records the id", () => {
    const r = applySummary({ lastLatestId: null }, { unread: 1, latest: { id: "ntf_a", created_at: 5 } as any });
    expect(r).toEqual({ unread: 1, lastLatestId: "ntf_a", lastLatestAt: 5, hasNew: false });
  });
  it("flags hasNew when a new notification arrives after one was already seen", () => {
    const r = applySummary({ lastLatestId: "ntf_a", lastLatestAt: 5 }, { unread: 2, latest: { id: "ntf_b", created_at: 6 } as any });
    expect(r).toEqual({ unread: 2, lastLatestId: "ntf_b", lastLatestAt: 6, hasNew: true });
  });
  it("does not flag hasNew when latest id is unchanged", () => {
    const r = applySummary({ lastLatestId: "ntf_a", lastLatestAt: 5 }, { unread: 2, latest: { id: "ntf_a", created_at: 5 } as any });
    expect(r.hasNew).toBe(false);
    expect(r.unread).toBe(2);
  });
  it("handles an empty inbox", () => {
    const r = applySummary({ lastLatestId: "ntf_a", lastLatestAt: 5 }, { unread: 0, latest: null });
    expect(r).toEqual({ unread: 0, lastLatestId: "ntf_a", lastLatestAt: 5, hasNew: false });
  });
  it("does not announce an older one that is on top because the newest was dismissed", () => {
    const r = applySummary({ lastLatestId: "ntf_b", lastLatestAt: 6 }, { unread: 1, latest: { id: "ntf_a", created_at: 5 } as any });
    expect(r).toEqual({ unread: 1, lastLatestId: "ntf_b", lastLatestAt: 6, hasNew: false });
  });
  it("announces the first one to arrive in an empty inbox", () => {
    const empty = applySummary({ lastLatestId: null, lastLatestAt: null }, { unread: 0, latest: null });
    expect(applySummary(empty, { unread: 1, latest: { id: "ntf_a", created_at: 5 } as any }).hasNew).toBe(true);
  });
});
