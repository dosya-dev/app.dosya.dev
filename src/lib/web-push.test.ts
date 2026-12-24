import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { useSession } from "@/stores/session";
import { dropWebPush, enableWebPush, resumeWebPush, urlBase64ToUint8Array } from "./web-push";
import { pushBrowser, removePushBrowser } from "./web-push.test-helper";

describe("urlBase64ToUint8Array", () => {
  it("decodes a url-safe base64 VAPID key to bytes", () => {
    // "hello" in standard base64 is "aGVsbG8="; url-safe without padding: "aGVsbG8"
    const bytes = urlBase64ToUint8Array("aGVsbG8");
    expect(Array.from(bytes)).toEqual([104, 101, 108, 108, 111]); // h e l l o
  });
});

describe("the notifications of this browser", () => {
  /** The API: an address belongs to the account that posted it first, for good. */
  let owners: Map<string, string>;
  let requests: { method: string; path: string; headers: Headers }[];
  let answer: (() => Response | Promise<Response>) | null;

  beforeEach(() => {
    owners = new Map();
    requests = [];
    answer = null;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const path = new URL(String(url), "https://app.test").pathname;
      requests.push({ method: init.method ?? "GET", path, headers: new Headers(init.headers) });
      if (answer) return answer();
      if (path === "/api/notifications/push/vapid-key") return Response.json({ ok: true, key: "aGVsbG8" });
      const { endpoint } = JSON.parse(String(init.body)) as { endpoint: string };
      const me = useSession.getState().user?.id;
      if (!me) return Response.json({ ok: false }, { status: 401 });
      if ((owners.get(endpoint) ?? me) !== me) return Response.json({ ok: false }, { status: 409 });
      owners.set(endpoint, me);
      return Response.json({ ok: true }, { status: 201 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    removePushBrowser();
    localStorage.clear();
    useSession.setState({ user: null });
  });

  const signIn = (id: string) => {
    useSession.setState({ user: { id } as never });
    return resumeWebPush(id);
  };
  const signOut = async () => {
    await dropWebPush();
    useSession.setState({ user: null });
  };
  /** The sign-in ended without this browser: in the device list, or by itself. */
  const sessionEnds = () => useSession.setState({ user: null });

  it("are posted again at every signed-in start, as something the person did not do", async () => {
    const browser = pushBrowser({ subscribed: true });
    owners.set(browser.endpoint!, "u_1");
    await signIn("u_1");
    await signIn("u_1");
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(["POST /api/notifications/push/subscribe", "POST /api/notifications/push/subscribe"]);
    expect(requests[0].headers.get("X-Dosya-Background")).toBe("1");
    expect(browser.askPermission).not.toHaveBeenCalled();
  });

  it("come back for the same person after a sign-out, without a question", async () => {
    const browser = pushBrowser();
    await signIn("u_1");
    expect(await enableWebPush()).toBe("enabled");
    browser.askPermission.mockClear();

    await signOut();
    expect(browser.endpoint).toBeNull();

    await signIn("u_1");
    expect(owners.get(browser.endpoint!)).toBe("u_1");
    expect(browser.askPermission).not.toHaveBeenCalled();
  });

  it("never pass to the next person at the browser", async () => {
    const browser = pushBrowser();
    await signIn("u_1");
    await enableWebPush();

    await signOut();
    await signIn("u_2");
    expect(browser.endpoint).toBeNull();

    // u_1 again, and this time the sign-in ended without a sign-out here.
    await signOut();
    await signIn("u_1");
    expect(browser.endpoint).not.toBeNull();
    sessionEnds();
    await signIn("u_2");
    expect(browser.endpoint).toBeNull();
    expect([...owners.values()]).not.toContain("u_2");
  });

  it("can be turned on by the next person although the last one never signed out", async () => {
    const browser = pushBrowser({ subscribed: true });
    owners.set(browser.endpoint!, "u_1");
    useSession.setState({ user: { id: "u_2" } as never });
    expect(await enableWebPush()).toBe("enabled");
    expect(owners.get(browser.endpoint!)).toBe("u_2");
  });

  it("are kept apart for two people who both want them", async () => {
    const browser = pushBrowser();
    for (const id of ["u_1", "u_2"]) {
      await signIn(id);
      await enableWebPush();
      await signOut();
    }
    for (const id of ["u_1", "u_2", "u_1"]) {
      await signIn(id);
      expect(owners.get(browser.endpoint!)).toBe(id);
      sessionEnds();
    }
  });

  it("stay away once the browser does not allow them any more", async () => {
    const browser = pushBrowser();
    await signIn("u_1");
    await enableWebPush();
    await signOut();
    browser.permission = "denied";
    browser.subscribe.mockClear();
    await signIn("u_1");
    expect(browser.subscribe).not.toHaveBeenCalled();
  });

  it("cost a browser that never had them nothing", async () => {
    const browser = pushBrowser();
    await signIn("u_1");
    expect(requests).toEqual([]);
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(browser.askPermission).not.toHaveBeenCalled();
  });

  it.each([
    ["an error", () => new Response("no", { status: 500 })],
    ["a refusal", () => Response.json({ ok: false, error: "impersonation" }, { status: 403 })],
    ["no network", () => Promise.reject(new TypeError("offline"))],
  ])("survive %s at the start", async (_name, reply) => {
    const browser = pushBrowser({ subscribed: true });
    const before = browser.endpoint;
    answer = reply;
    await signIn("u_1");
    expect(browser.endpoint).toBe(before);
  });

  it("never get in the way where they do not exist or the browser refuses", async () => {
    await expect(signIn("u_1")).resolves.toBeUndefined();
    await expect(dropWebPush()).resolves.toBeUndefined();

    for (const getRegistration of [
      () => Promise.reject(new Error("SecurityError")),
      () => { throw new Error("SecurityError"); },
      () => Promise.resolve(undefined),
    ]) {
      pushBrowser({ subscribed: true });
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration } });
      await expect(signIn("u_1")).resolves.toBeUndefined();
      await expect(dropWebPush()).resolves.toBeUndefined();
    }
  });
});
