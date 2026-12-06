import { routesClass } from "./effective";
import { byId } from "./order";
import type { Issue, Model } from "./types";

/**
 * Computable-but-suspicious designs (D11 warnings). Runs on valid models; never blocks analysis.
 *
 * DOUBLE_COUNT_READS (D5): node n sends reads to cache C and also directly to X, while C sends its
 * misses to X. X then receives every read twice: once directly, once per miss. Usually the direct
 * edge was meant to carry writes only (cache-aside).
 */
export function lintWarnings({ nodes, edges }: Model): Issue[] {
  const warnings: Issue[] = [];
  const caches = new Set(nodes.filter((n) => n.type === "cache").map((n) => n.id));
  const readEdges = edges.filter((e) => routesClass(e, "reads")).sort((a, b) => byId(a.id, b.id));

  for (const toCache of readEdges) {
    if (!caches.has(toCache.target)) continue;
    const [n, cache] = [toCache.source, toCache.target];
    for (const miss of readEdges) {
      if (miss.source !== cache) continue;
      const direct = readEdges.find((e) => e.source === n && e.target === miss.target);
      if (!direct) continue;
      warnings.push({
        code: "DOUBLE_COUNT_READS",
        severity: "warning",
        message: `Reads may be double-counted: "${n}" reads "${miss.target}" both directly and through cache "${cache}". Set ${direct.id} to carries: writes.`,
        nodeIds: [n, cache, miss.target],
        edgeIds: [direct.id],
      });
    }
  }
  return warnings;
}
