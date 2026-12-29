import { AUTH_ENDED, clearAllDrafts } from "./tab-drafts";

// A response from a previous console session must not sign out the next one.
let sessionVersion = 0;
export function retireSession() { return ++sessionVersion; }
export function currentSession() { return sessionVersion; }

export type HostResult<T> = ({ ok: true } & T) | { ok: false; error?: string };

// References belong in the request body. A timeout never retries a mutation.
export function hostPost<T>(path: `/api/v3/${string}`, body: unknown, signal?: AbortSignal, timeoutMs = 20_000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return reqJson<HostResult<T>>(path, {
    method: "POST", cache: "no-store", body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

export async function reqJson<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T; presence?:boolean }> {
  const started = currentSession();
  const res = await fetch(url, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  if (started === currentSession() && res.status === 401 && url !== "/api/auth/login") {
    clearAllDrafts();
    window.dispatchEvent(new Event(AUTH_ENDED));
  }
  return { status: res.status, data, ...(res.headers.get("x-aegis-presence")==="1" ? {presence:true} : {}) };
}
