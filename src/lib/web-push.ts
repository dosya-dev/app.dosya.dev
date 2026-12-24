import { API_BASE, ApiError, BACKGROUND_HEADERS } from "../api/client";
import { getVapidKey, subscribePush } from "../api/notifications";
import { useSession } from "../stores/session";

export function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function supported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window;
}

/**
 * Remembers that this person turned notifications on in this browser. It stays
 * after a sign-out, so that they have them again after the next sign-in while
 * nobody else at this browser gets any.
 */
const turnedOnKey = (userId: string) => `dosya.web-push.${userId}`;

function turnedOn(userId: string): boolean {
  try { return localStorage.getItem(turnedOnKey(userId)) === "1"; } catch { return false; }
}

function rememberTurnedOn(userId: string | undefined): void {
  if (!userId) return;
  try { localStorage.setItem(turnedOnKey(userId), "1"); } catch { /* privacy mode: turned on again by hand after a sign-out */ }
}

async function subscribe(reg: ServiceWorkerRegistration): Promise<PushSubscription> {
  const key = await getVapidKey();
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
  });
}

const deviceName = () => navigator.userAgent.slice(0, 80);

export async function enableWebPush(): Promise<"enabled" | "denied" | "unsupported"> {
  if (!supported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "denied";

  const reg = await navigator.serviceWorker.ready;
  const sub = await subscribe(reg);
  try {
    await subscribePush(sub.toJSON(), deviceName());
  } catch (err) {
    // The browser still held the subscription of the account that was signed in
    // before. The API never hands one over, so this person gets a new one.
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    await sub.unsubscribe();
    await subscribePush((await subscribe(reg)).toJSON(), deviceName());
  }
  rememberTurnedOn(useSession.getState().user?.id);
  return "enabled";
}

/**
 * Tells the API which sign-in the subscription belongs to now. Not api(): that
 * would count every start of the app as the person turning notifications on.
 */
function post(sub: PushSubscription): Promise<Response> {
  const { endpoint, keys } = sub.toJSON();
  return fetch(`${API_BASE}/api/notifications/push/subscribe`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...BACKGROUND_HEADERS },
    body: JSON.stringify({ endpoint, keys, device_name: deviceName() }),
  });
}

/**
 * At every signed-in start. The API stops the notifications of a browser with
 * the sign-in they were posted with, so they are posted again for this one, and
 * made again after a sign-out took them away. Never asks, never rejects: what
 * fails here is tried again at the next start.
 */
export async function resumeWebPush(userId: string): Promise<void> {
  try {
    if (!supported()) return;
    // Not `ready`, which never settles in a browser without the worker.
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      const res = await post(sub);
      if (res.ok) rememberTurnedOn(userId);
      if (res.status !== 409) return;
      // Somebody else's, whose sign-in here ended without a sign-out.
      await sub.unsubscribe();
    }
    if (turnedOn(userId) && Notification.permission === "granted") await post(await subscribe(reg));
  } catch { /* see above */ }
}

/** How long a sign-out waits for the browser to let go of the subscription. */
const DROP_LIMIT_MS = 2_000;

/**
 * At a sign-out. The API stops sending by itself, but only once it has heard of
 * the sign-out, and this browser may be offline. Never rejects.
 */
export async function dropWebPush(): Promise<void> {
  if (!supported()) return;
  const drop = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    await sub?.unsubscribe();
  };
  await Promise.race([drop().catch(() => {}), new Promise((resolve) => setTimeout(resolve, DROP_LIMIT_MS))]);
}
