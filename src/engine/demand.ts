import type { ClientParams, Flow } from "./types";

/**
 * D3: demand per client, in requests/sec, split into reads and writes.
 *
 *   users_c  = totalUsers × share_c / Σ share
 *   demand_c = users_c × requestsPerUserPerMin_c / 60
 *   reads    = demand_c × readRatio_c,  writes = demand_c × (1 − readRatio_c)
 *
 * No rounding. Input validation (e.g. all shares 0) arrives in M2.
 */
export function clientDemand(
  totalUsers: number,
  clients: Record<string, ClientParams>,
): Record<string, Flow> {
  const totalShare = Object.values(clients).reduce((sum, c) => sum + c.userShare, 0);
  const result: Record<string, Flow> = {};

  for (const [id, c] of Object.entries(clients)) {
    const users = (totalUsers * c.userShare) / totalShare;
    const demand = (users * c.requestsPerUserPerMin) / 60;
    result[id] = { reads: demand * c.readRatio, writes: demand * (1 - c.readRatio) };
  }
  return result;
}
