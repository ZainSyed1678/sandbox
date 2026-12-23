// D37e: the two models compared, with Cloudflare's neurons per million tokens (its docs, 2026-12-15).
export const MODELS = {
  glm: { id: "@cf/zai-org/glm-4.7-flash", neuronsIn: 5500, neuronsOut: 36400 },
  granite: { id: "@cf/ibm-granite/granite-4.0-h-micro", neuronsIn: 1542, neuronsOut: 10158 },
  // D39: the fallback, on Groq's own free limits, so it uses no neurons.
  groq: { id: "openai/gpt-oss-120b", neuronsIn: 0, neuronsOut: 0 },
} as const;
export type ModelName = keyof typeof MODELS;
export const isModel = (name: string | undefined): name is ModelName => name !== undefined && Object.hasOwn(MODELS, name);
