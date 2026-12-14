// D34c–d: signed sessions and the daily person key. Both are HMACs under the Worker's secret; nothing is stored here.

const SESSION_MS = 3_600_000;

async function hmac(secret: string, text: string): Promise<string> {
  const utf8 = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, utf8.encode(text));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** "<expiry ms>.<hex signature>" */
export async function signSession(secret: string, now: number): Promise<string> {
  const expiry = String(now + SESSION_MS);
  return `${expiry}.${await hmac(secret, `session:${expiry}`)}`;
}

export async function sessionValid(secret: string, session: string, now: number): Promise<boolean> {
  const [expiry = "", signature = ""] = session.split(".");
  const expected = await hmac(secret, `session:${expiry}`);
  if (session !== `${expiry}.${signature}` || signature.length !== expected.length) return false;
  // Compare every character, so the time taken says nothing about where they differ.
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0 && now < Number(expiry);
}

/** One home gets a whole IPv6 /64 and can change address freely inside it, so only the first 4 groups count. */
function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...zeros, ...right].slice(0, 4).join(":");
}

/** D34d: who is asking, as a keyed hash of address and UTC date. A new day is a new key, so the count starts again. */
export function personKey(secret: string, ip: string, now: number): Promise<string> {
  return hmac(secret, `person:${new Date(now).toISOString().slice(0, 10)}:${network(ip)}`);
}
