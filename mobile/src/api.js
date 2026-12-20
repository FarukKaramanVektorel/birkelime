// HTTP calls to the game server (daily puzzle). Errors come back as { ok: false, error } like socket acks.
import { SERVER_URL } from "./protocol";

export async function api(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(SERVER_URL + path, body === undefined
      ? { signal: controller.signal }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && data.ok === undefined) return { ok: false, error: res.status === 429 ? "RATE_LIMIT" : "SERVER_ERROR" };
    return data;
  } catch {
    return { ok: false, error: "BAĞLANTI_YOK" };
  } finally {
    clearTimeout(timer);
  }
}
