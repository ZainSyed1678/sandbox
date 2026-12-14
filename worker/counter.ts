// D34d: one person's model calls for one day. The key already contains the date (session.ts).

export const CALLS_PER_DAY = 60;
const DAY_MS = 86_400_000;

export interface CountStorage {
  get(key: string): Promise<number | undefined>;
  put(key: string, value: number): Promise<void>;
  setAlarm(time: number): Promise<void>;
}

/** Counts one call. Returns the calls left, or null when the day's allowance is gone. */
export async function takeCall(storage: CountStorage, now: number): Promise<number | null> {
  const used = (await storage.get("calls")) ?? 0;
  if (used >= CALLS_PER_DAY) return null;
  await storage.put("calls", used + 1);
  // The alarm deletes the count at the next midnight UTC.
  if (used === 0) await storage.setAlarm((Math.floor(now / DAY_MS) + 1) * DAY_MS);
  return CALLS_PER_DAY - used - 1;
}
