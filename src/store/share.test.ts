// D27: share links. The payload is base64url(deflate-raw(document JSON)); decoding goes through parseDocument.
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../templates";
import { parseDocument, type SavedDocument } from "./document";
import { decodeShare, encodeShare, MAX_PAYLOAD } from "./share";

const docOf = (id: string): SavedDocument => {
  const parsed = parseDocument(JSON.stringify(TEMPLATES.find((t) => t.id === id)!.document));
  if (!parsed.ok) throw new Error("template did not parse");
  return parsed.doc;
};
const codes = (r: Awaited<ReturnType<typeof decodeShare>>) => (r.ok ? [] : r.errors.map((e) => e.code));

/** base64url of raw bytes, for hand-made payloads. */
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function deflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe("D27a: encoding", () => {
  it("every template round-trips to the document parseDocument gives", async () => {
    for (const t of TEMPLATES) {
      const doc = docOf(t.id);
      const encoded = await encodeShare(doc);
      expect(encoded.ok, t.id).toBe(true);
      if (!encoded.ok) continue;
      expect(await decodeShare(encoded.payload), t.id).toEqual({ ok: true, doc });
    }
  });

  it("the payload is URL-safe base64 and shorter than the JSON", async () => {
    const doc = docOf("read-heavy");
    const encoded = await encodeShare(doc);
    if (!encoded.ok) throw new Error("encode failed");
    expect(encoded.payload).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encoded.payload.length).toBeLessThan(JSON.stringify(doc).length);
  });

  it("refuses a design whose link would pass the limit", async () => {
    const doc = docOf("monolith");
    // Random-looking text doesn't compress, so this note alone makes the payload too long.
    let text = "";
    for (let i = 0; text.length < 2 * MAX_PAYLOAD; i++) text += ((i * 2654435761) >>> 0).toString(36);
    const big = { ...doc, layout: { ...doc.layout, notes: [{ id: "note1", text, x: 0, y: 0 }] } };
    const encoded = await encodeShare(big);
    expect(encoded).toEqual({ ok: false, errors: [{ code: "TOO_LARGE", message: expect.stringContaining("Export") }] });
  });
});

describe("D27b: damaged or hostile links list their problem", () => {
  it("BAD_LINK: characters outside base64url, or bytes that aren't deflate data", async () => {
    expect(codes(await decodeShare("abc$def"))).toEqual(["BAD_LINK"]);
    expect(codes(await decodeShare(b64url(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff]))))).toEqual(["BAD_LINK"]);
    expect(codes(await decodeShare(""))).toEqual(["BAD_LINK"]);
  });

  it("well-encoded bad documents fail parseDocument's checks", async () => {
    expect(codes(await decodeShare(b64url(await deflate("{ nope"))))).toEqual(["NOT_JSON"]);
    expect(codes(await decodeShare(b64url(await deflate(JSON.stringify({ version: 2, model: {} })))))).toEqual(["UNSUPPORTED_VERSION"]);
  });

  it("TOO_LARGE: an over-long payload is refused before decoding", async () => {
    expect(codes(await decodeShare("A".repeat(MAX_PAYLOAD + 1)))).toEqual(["TOO_LARGE"]);
  });

  it("TOO_LARGE: a small payload that expands past 1 MB", async () => {
    const bomb = b64url(await deflate(" ".repeat(2_000_000)));
    expect(bomb.length).toBeLessThan(10_000);
    expect(codes(await decodeShare(bomb))).toEqual(["TOO_LARGE"]);
  });
});

describe("changed assumptions (D40b)", () => {
  it("travel with a share link", async () => {
    const api = { id: "api1", type: "api", params: { instances: 1, size: "M", assumptions: { workMs: 8 } } };
    const parsed = parseDocument(JSON.stringify({ version: 1, model: { settings: { totalUsers: 1, hopMs: 1, fastFailMs: 1 }, nodes: [api], edges: [] }, layout: {} }));
    if (!parsed.ok) throw new Error("document did not parse");
    const encoded = await encodeShare(parsed.doc);
    if (!encoded.ok) throw new Error("not encoded");
    const decoded = await decodeShare(encoded.payload);
    expect(decoded.ok && decoded.doc.model.nodes).toEqual([api]);
  });
});
