import { routesClass } from "./effective";
import { byId, reachable } from "./order";
import { is } from "./registry";
import type { Issue, Model } from "./types";

/**
 * D11: notices for a valid but unfinished architecture. Analysis still runs (status "incomplete");
 * these explain why some numbers are zero. Runs only after validation passed.
 */
export function completenessNotices({ nodes, edges }: Model): Issue[] {
  const notices: Issue[] = [];
  const notice = (code: Issue["code"], message: string, nodeIds: string[] = []) =>
    notices.push({ code, severity: "notice", message, nodeIds, edgeIds: [] });

  if (nodes.length === 0) {
    notice("EMPTY_CANVAS", "Drag a client and a service onto the canvas to start");
    return notices;
  }

  const clients = nodes.filter((n) => is(n, "source")).map((n) => n.id).sort(byId);
  if (clients.length === 0) {
    notice("NO_CLIENTS", "Add a client to generate traffic");
    return notices; // every node is unreachable; saying so again adds nothing
  }

  const hasOutgoing = new Set(edges.map((e) => e.source));
  for (const id of clients) {
    if (!hasOutgoing.has(id)) notice("CLIENT_NOT_CONNECTED", `Client "${id}" isn't connected to anything`, [id]);
  }
  // D13: an LB with nowhere to send traffic fails what it receives.
  for (const id of nodes.filter((n) => is(n, "loadBalancer")).map((n) => n.id).sort(byId)) {
    if (!hasOutgoing.has(id)) notice("LB_NO_TARGETS", `Load balancer "${id}" has no targets, so requests sent to it fail`, [id]);
  }
  // D17b: same for DNS: nowhere to resolve to.
  for (const id of nodes.filter((n) => is(n, "resolver")).map((n) => n.id).sort(byId)) {
    if (!hasOutgoing.has(id)) notice("DNS_NO_TARGETS", `DNS "${id}" doesn't point anywhere, so requests sent to it fail`, [id]);
  }
  // D15: published work that nothing consumes is never processed (publishing itself still succeeds).
  for (const id of nodes.filter((n) => is(n, "queue")).map((n) => n.id).sort(byId)) {
    if (!hasOutgoing.has(id)) notice("QUEUE_NO_CONSUMERS", `Queue "${id}" has no consumers, so its messages are never processed`, [id]);
  }
  // D40e: published messages that nobody receives.
  for (const id of nodes.filter((n) => is(n, "topic")).map((n) => n.id).sort(byId)) {
    if (!hasOutgoing.has(id)) notice("TOPIC_NO_SUBSCRIBERS", `Topic "${id}" has no subscribers, so nobody gets its messages`, [id]);
  }
  // D14: cache misses with nowhere to go fail.
  const hasReadRoute = new Set(edges.filter((e) => routesClass(e, "reads")).map((e) => e.source));
  for (const id of nodes.filter((n) => is(n, "cache")).map((n) => n.id).sort(byId)) {
    if (!hasReadRoute.has(id)) notice("CACHE_NO_ORIGIN", `Cache "${id}" has no origin behind it, so cache misses fail`, [id]);
  }

  // Breadth-first search from every client at once.
  const reached = reachable(clients, edges);
  const unreachable = nodes.map((n) => n.id).filter((id) => !reached.has(id)).sort(byId);
  if (unreachable.length > 0) notice("UNREACHABLE_NODE", "No client sends traffic to these nodes", unreachable);

  return notices;
}
