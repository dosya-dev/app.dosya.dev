import { describe, it, expect, vi } from "vitest";

vi.mock("@/api/client", () => ({ API_BASE: "https://api.example.com" }));

const { fileRawUrl, fileThumbUrl, fileDownloadUrl, isFileIdShape } = await import("./file-url");

describe("fileRawUrl", () => {
  it("always includes API_BASE (dashboard.tsx used to omit it and broke in prod)", () => {
    expect(fileRawUrl({ fileId: "f1" })).toBe("https://api.example.com/api/files/f1/raw");
  });

  it("adds a version param when given one", () => {
    expect(fileRawUrl({ fileId: "f1", version: 3 })).toBe(
      "https://api.example.com/api/files/f1/raw?version=3",
    );
  });

  it("omits the version param for the current version", () => {
    expect(fileRawUrl({ fileId: "f1", version: 0 })).toBe("https://api.example.com/api/files/f1/raw");
  });

  it("merges extra query params (unlock token, cache-buster)", () => {
    expect(fileRawUrl({ fileId: "f1", query: "ut=tok123" })).toBe(
      "https://api.example.com/api/files/f1/raw?ut=tok123",
    );
    expect(fileRawUrl({ fileId: "f1", version: 2, query: "ut=tok123" })).toBe(
      "https://api.example.com/api/files/f1/raw?version=2&ut=tok123",
    );
  });
});

describe("fileThumbUrl", () => {
  it("points at the thumb endpoint with the size", () => {
    expect(fileThumbUrl({ fileId: "f1", size: 256 })).toBe(
      "https://api.example.com/api/files/f1/thumb?w=256",
    );
  });

  it("carries version and extra query params", () => {
    expect(fileThumbUrl({ fileId: "f1", version: 3, query: "ut=tok", size: 128 })).toBe(
      "https://api.example.com/api/files/f1/thumb?version=3&ut=tok&w=128",
    );
  });
});

// Bounty report 2026-12-20 (ct_2V3m): an id taken from the page URL went into
// /api/files/<id>/thumb raw, so `../../auth/logout#` made an <img> GET another
// API path with the user's cookies.
describe("hostile file ids", () => {
  const hostile = ["../../auth/logout#", "../share/TOKEN/download#", "..", "a/b", "x?y=1", "x#y", "", "a".repeat(65)];

  it("isFileIdShape refuses anything that is not an id", () => {
    for (const id of hostile) expect(isFileIdShape(id), id).toBe(false);
    expect(isFileIdShape(null)).toBe(false);
    expect(isFileIdShape(undefined)).toBe(false);
    expect(isFileIdShape("file_1-AbC")).toBe(true);
  });

  it("every builder keeps the id inside one path segment", () => {
    for (const id of hostile.filter(Boolean)) {
      for (const url of [fileRawUrl({ fileId: id }), fileThumbUrl({ fileId: id, size: 256 }), fileDownloadUrl({ fileId: id })]) {
        const u = new URL(url);
        expect(u.pathname.startsWith("/api/files/"), url).toBe(true);
        expect(u.pathname.split("/").length, url).toBe(5);
        expect(u.hash, url).toBe("");
      }
    }
  });

  it("leaves a normal id untouched", () => {
    expect(fileDownloadUrl({ fileId: "f1" })).toBe("https://api.example.com/api/files/f1/download");
    expect(fileDownloadUrl({ fileId: "f1", version: 2 })).toBe("https://api.example.com/api/files/f1/download?version=2");
    expect(fileThumbUrl({ fileId: "f1", size: 256 })).toBe("https://api.example.com/api/files/f1/thumb?w=256");
  });
});
