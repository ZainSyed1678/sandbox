// Shorthand for writing a lesson's document (D29a), shared by index.ts and apps.ts.
export const LIMITS = "What the model leaves out";
export const M = (instances: number) => ({ instances, size: "M" });
export const L = (instances: number) => ({ instances, size: "L" });
export const edge = (source: string, target: string, carries = "both", ratio = 1) => ({ id: `${source}->${target}`, source, target, ratio, carries });
export const doc = (totalUsers: number, nodes: unknown[], edges: unknown[], positions: Record<string, { x: number; y: number }>) => ({
  version: 1,
  model: { settings: { totalUsers, hopMs: 1, fastFailMs: 1 }, nodes, edges },
  layout: { positions, viewport: null, notes: [], readOnly: false },
});
