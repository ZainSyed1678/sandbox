// D27: share links. #d=<base64url(deflate-raw(document JSON))>; decoding goes through parseDocument (D23b).
import { parseDocument, type LoadIssue, type SavedDocument } from "./document";

/** D27a: longest payload accepted either way, and the most text a payload may expand to. */
export const MAX_PAYLOAD = 100_000;
const MAX_TEXT_BYTES = 1_000_000;

export type ShareIssue = { code: LoadIssue["code"] | "BAD_LINK" | "TOO_LARGE"; message: string };
const TOO_LARGE: ShareIssue = { code: "TOO_LARGE", message: "This design is too large for a link. Use Export to share it as a file." };
const BAD_LINK: ShareIssue = { code: "BAD_LINK", message: "This link is damaged: it couldn't be decoded. Ask for the link again." };

const toBase64url = (bytes: Uint8Array) => {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export async function encodeShare(doc: SavedDocument): Promise<{ ok: true; payload: string } | { ok: false; errors: ShareIssue[] }> {
  const stream = new Blob([JSON.stringify(doc)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const payload = toBase64url(new Uint8Array(await new Response(stream).arrayBuffer()));
  return payload.length > MAX_PAYLOAD ? { ok: false, errors: [TOO_LARGE] } : { ok: true, payload };
}

export async function decodeShare(payload: string): Promise<{ ok: true; doc: SavedDocument } | { ok: false; errors: ShareIssue[] }> {
  if (payload.length > MAX_PAYLOAD) return { ok: false, errors: [TOO_LARGE] };
  if (!/^[A-Za-z0-9_-]+$/.test(payload)) return { ok: false, errors: [BAD_LINK] };

  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64url(payload);
  } catch {
    return { ok: false, errors: [BAD_LINK] };
  }
  // Read the decompressed text chunk by chunk and stop past the limit, so a tiny link can't expand without bound.
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_TEXT_BYTES) {
        await reader.cancel();
        return { ok: false, errors: [TOO_LARGE] };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, errors: [BAD_LINK] };
  }
  const text = new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
  return parseDocument(text);
}
