const prefix = "aegispi:v2:tab-draft:";
const legacy = "aegispi:v2:chat:";
const memory = new Map<string, unknown>();
export const AUTH_ENDED = "aegispi:auth-session-ended";
export const AUTH_CHANNEL = "aegispi:auth-session";

function conversationPrefix(principal: string, epoch: string, conversation: string) {
  return prefix + [principal, epoch, conversation].map(encodeURIComponent).join(":") + ":";
}

export function draftKey(principal: string, epoch: string, conversation: string,
  kind: "chat" | "retry" | "approval" | "decision" | "routine" | "memory", id = "") {
  return conversationPrefix(principal, epoch, conversation) + kind + ":" + encodeURIComponent(id);
}

export function readDraft<T>(key: string): T | undefined {
  if (memory.has(key)) return memory.get(key) as T;
  try {
    const raw = sessionStorage.getItem(key);
    if (raw !== null) {
      const value = JSON.parse(raw) as T;
      memory.set(key, value);
      return value;
    }
  } catch { /* The in-memory draft remains available. */ }
}

function containsCredential(value: unknown): boolean {
  if (typeof value === "string") return /\b(?:sk-|tvly-|gh[pousr]_|github_pat_|AIza|AKIA)[\w-]{12,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[\w.~+\/-]{8,}/i.test(value) ||
    /\b(?:authorization|api[-_ ]?key|password|secret|access[-_ ]?token)\s*[:=]\s*["']?[^\s"',;]{4,}/i.test(value);
  return value !== null && typeof value === "object" && Object.values(value).some(containsCredential);
}

export function writeDraft(key: string, value: unknown, persist = true) {
  memory.set(key, value);
  try {
    const raw = JSON.stringify(value);
    if (persist && raw.length <= 128 * 1024 && !containsCredential(value)) sessionStorage.setItem(key, raw);
    else sessionStorage.removeItem(key);
  } catch { /* The in-memory draft remains available. */ }
}

export function clearDraft(key: string) {
  memory.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}

type Retry = { key:string; fingerprint:string; conversation?:string };

export function retries(slot:string): Retry[] {
  const saved = readDraft<Retry | Retry[]>(slot);
  return !saved ? [] : Array.isArray(saved) ? saved : [saved];
}

export function rememberRetry(slot:string, item:Retry) {
  const others = retries(slot).filter(r => r.key !== item.key);
  if (others.length >= 64) throw new Error("Too many unresolved submissions");
  writeDraft(slot, [item, ...others]);
}

export function forgetRetry(slot:string, key:string) {
  const items = retries(slot);
  const rest = items.filter(r => r.key !== key);
  if (rest.length === items.length) return;
  if (rest.length) writeDraft(slot, rest);
  else clearDraft(slot);
}

export async function chatFingerprint(parts:unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
}

function clearMatching(match: (key: string) => boolean) {
  for (const key of memory.keys()) if (match(key)) memory.delete(key);
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key && match(key)) sessionStorage.removeItem(key);
    }
  } catch { /* Storage may be disabled. */ }
}

export function clearConversationDrafts(principal: string, epoch: string, conversation: string) {
  const own = conversationPrefix(principal, epoch, conversation);
  clearMatching((key) => key.startsWith(own));
}

export function clearLegacyChatRetries() {
  clearMatching((key) => key.startsWith(legacy));
}

export function clearAllDrafts() {
  clearMatching((key) => key.startsWith(prefix) || key.startsWith(legacy));
}

export function broadcastAuthEnded() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(AUTH_CHANNEL);
  channel.postMessage(AUTH_ENDED);
  channel.close();
}
