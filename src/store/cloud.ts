// D42(e): designs kept in the account. The pad remembers which one it came from, so Save goes back to the right place.
import { createStore } from "zustand/vanilla";
import type { AccountCode, Answer, Call } from "./account";

/** The cloud design on the pad, and the revision it was opened or last saved at. */
export interface Link {
  id: number;
  name: string;
  revision: number;
}
export interface Listed extends Link {
  updated: number;
}
export const LINK_KEY = "sds:cloud";

export function parseLink(text: string | null): Link | null {
  try {
    const { id, name, revision } = JSON.parse(text ?? "") as Record<string, unknown>;
    return Number.isInteger(id) && typeof name === "string" && Number.isInteger(revision) ? ({ id, name, revision } as Link) : null;
  } catch {
    return null;
  }
}

export function createCloud(call: Call) {
  const store = createStore<{ link: Link | null }>()(() => ({ link: null }));
  /** Goes up each time another design takes the pad. */
  let pad = 0;

  async function send(method: string, path: string, body: object): Promise<"saved" | AccountCode> {
    const from = pad;
    const r = await call<Link>(method, path, body);
    if (from === pad) {
      if (r.ok) store.setState({ link: { id: r.body.id, name: r.body.name, revision: r.body.revision } });
      else if (r.code === "NOT_FOUND") store.setState({ link: null });
    }
    return r.ok ? "saved" : r.code;
  }
  const put = (id: number, revision: number, document: string) => send("PUT", `/api/designs/${id}`, { revision, document });
  const list = () => call<{ designs: Listed[] }>("GET", "/api/designs");

  return {
    store,
    list,
    /** Another design took the pad: a cloud design, or (null) anything else. */
    opened(link: Link | null) {
      pad++;
      store.setState({ link });
    },
    /** Over the design the pad came from. CONFLICT: the cloud copy is newer, and nothing changed. */
    async save(document: string): Promise<"saved" | AccountCode> {
      const { link } = store.getState();
      return link ? put(link.id, link.revision, document) : "NOT_FOUND";
    },
    saveNew: (name: string, document: string) => send("POST", "/api/designs", { name, document }),
    /** The student chose to replace the newer cloud copy. */
    async replace(document: string): Promise<"saved" | AccountCode> {
      const { link } = store.getState();
      const r = await list();
      if (!r.ok) return r.code;
      const newest = r.body.designs.find((d) => d.id === link?.id);
      return newest ? put(newest.id, newest.revision, document) : "NOT_FOUND";
    },
    get: (id: number): Promise<Answer<Link & { document: string }>> => call("GET", `/api/designs/${id}`),
    async remove(id: number): Promise<"done" | AccountCode> {
      const r = await call("DELETE", `/api/designs/${id}`);
      if ((r.ok || r.code === "NOT_FOUND") && store.getState().link?.id === id) store.setState({ link: null });
      return r.ok ? "done" : r.code;
    },
  };
}
