import Anthropic from "@anthropic-ai/sdk";

/** Shared Claude client + structured-output helper for the inbox agent and the AI Chat. */

export const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
export const AGENT_MODEL = "claude-opus-5-5";

/**
 * Which model each kind of work uses: the cheapest one that does it well.
 * - Opus 5.5 ($4/$20 per M tokens): what the client reads — email replies — and
 *   chat requests that write or rework an email.
 * - Sonnet 5.5 ($2/$10): reading and sorting emails, learning rules for the
 *   guide, everyday COME AI questions and record changes (always confirmed).
 */
export const MODELS = { top: "claude-opus-5-5", standard: "claude-sonnet-5-5" } as const;
export const TASK_MODEL = {
  replyDraft: MODELS.top,
  inboxExtract: MODELS.standard,
  guideLessons: MODELS.standard,
  guideConflicts: MODELS.standard,
  chat: MODELS.standard,
  chatEmailWriting: MODELS.top,
} as const;

/** Chat: Opus only when the request is about writing or reworking an email. */
export function chatModelFor(lastUserText: string, onEmailPage: boolean): string {
  const writing = /\b(respo?nd|resposta|rascunho|escrev|reescrev|redig|email|e-mail|mail|reply|draft|write|rewrite|tom\b|tone)/i.test(lastUserText);
  return onEmailPage || writing ? TASK_MODEL.chatEmailWriting : TASK_MODEL.chat;
}

/** JSON schema for a value that may be null. */
export const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
export const str = { type: "string" } as const;
export const int = { type: "integer" } as const;
export const num = { type: "number" } as const;
export const bool = { type: "boolean" } as const;
export const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
export const arr = (items: unknown) => ({ type: "array", items });

export class AiRefusalError extends Error {}

/**
 * One request whose answer must match `schema` (structured outputs).
 * `content` is the user turn: text and/or document/image blocks.
 */
export async function structured<T>(opts: {
  system: string;
  /** Text that is the same across many requests (e.g. the company guide): sent
   *  first and cached, so repeats cost a fraction. */
  cachedSystem?: string;
  model?: string;
  content: string | Anthropic.ContentBlockParam[];
  schema: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
}): Promise<T> {
  const response = await anthropic.messages.create({
    model: opts.model ?? AGENT_MODEL,
    max_tokens: opts.maxTokens ?? 16000,
    system: [
      ...(opts.cachedSystem?.trim() ? [{ type: "text" as const, text: opts.cachedSystem, cache_control: { type: "ephemeral" as const } }] : []),
      { type: "text" as const, text: opts.system },
    ],
    output_config: { effort: opts.effort ?? "medium", format: { type: "json_schema", schema: opts.schema } },
    messages: [{ role: "user", content: opts.content }],
  });
  if (response.stop_reason === "refusal") throw new AiRefusalError("O modelo recusou este pedido.");
  if (response.stop_reason === "max_tokens") throw new Error("Resposta do AI cortada (max_tokens).");
  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  return JSON.parse(text) as T;
}
