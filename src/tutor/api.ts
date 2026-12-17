// D34c, D35g: the browser's side of the AI Worker: one session, then one call per model turn.

/** The Worker's error codes (D34e), plus two of the browser's own. */
export type TutorCode =
  | "BAD_REQUEST" | "TOO_LARGE" | "BOT_CHECK_FAILED" | "SESSION_EXPIRED" | "PERSON_LIMIT" | "QUOTA_USED" | "AI_UNAVAILABLE"
  | "NOT_SET_UP" | "STOPPED";
const CODES: string[] = ["BAD_REQUEST", "TOO_LARGE", "BOT_CHECK_FAILED", "SESSION_EXPIRED", "PERSON_LIMIT", "QUOTA_USED"] satisfies TutorCode[];

export class TutorError extends Error {
  constructor(readonly code: TutorCode) {
    super(code);
  }
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export interface Reply {
  role: "assistant";
  content: string;
  tool_calls?: ToolCall[];
}
export type ChatMessage = Reply | { role: "user"; content: string } | { role: "tool"; tool_call_id: string; content: string };
export type Mode = "sandbox" | "scenario" | "draft";

type Fetcher = (path: string, init: RequestInit) => Promise<Response>;

/** `getToken`: passes the bot check. The session it buys is kept in memory for this page only. */
export function createApi(getToken: () => Promise<string>, fetcher: Fetcher = (path, init) => fetch(path, init)) {
  let session: string | null = null;

  async function post<T>(path: string, body: object, signal?: AbortSignal): Promise<T> {
    let status: number;
    let json: { error?: string };
    try {
      const r = await fetcher(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
      status = r.status;
      json = (await r.json()) as { error?: string };
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new TutorError("AI_UNAVAILABLE"); // offline, or not our Worker answering
    }
    if (status !== 200) throw new TutorError(CODES.includes(json.error ?? "") ? (json.error as TutorCode) : "AI_UNAVAILABLE");
    return json as T;
  }

  return async (messages: ChatMessage[], mode: Mode, signal?: AbortSignal): Promise<Reply> => {
    for (let renewed = false; ; renewed = true) {
      session ??= (await post<{ session: string }>("/api/session", { token: await getToken() }, signal)).session;
      try {
        return (await post<{ message: Reply }>("/api/chat", { session, mode, messages }, signal)).message;
      } catch (e) {
        if (!(e instanceof TutorError && e.code === "SESSION_EXPIRED")) throw e;
        session = null;
        if (renewed) throw e;
      }
    }
  };
}
