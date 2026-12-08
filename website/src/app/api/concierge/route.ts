import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { conciergeSystem } from "@/lib/knowledge";

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = "claude-opus-5-5";
const MAX_TURNS = 16;

const Body = z.object({
  locale: z.enum(["en", "pt"]),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(1200),
      }),
    )
    .min(1)
    .max(MAX_TURNS),
});

const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return plain(503, "unavailable");
  if (!sameOrigin(req)) return plain(403, "forbidden");
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) return plain(415, "unsupported");

  const ip = clientIp(req.headers);
  if (!rateLimit(`concierge:${ip}`, 24, 10 * 60_000)) return plain(429, "limit");

  const raw = await req.text();
  if (raw.length > 24_000) return plain(413, "too large");
  let parsed;
  try {
    parsed = Body.safeParse(JSON.parse(raw));
  } catch {
    return plain(400, "bad request");
  }
  if (!parsed.success) return plain(400, "bad request");
  const { locale, messages } = parsed.data;

  // Turns must alternate and end with the visitor.
  const ok = messages.every((m, i) => m.role === (i % 2 === 0 ? "user" : "assistant"));
  if (!ok || messages.at(-1)!.role !== "user") return plain(400, "bad request");

  const client = new Anthropic({ apiKey, maxRetries: 1 });
  const encoder = new TextEncoder();

  const stream = client.beta.messages.stream(
    {
      model: MODEL,
      max_tokens: 4000,
      // If the model is overloaded or unavailable, the API serves the reply from a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: conciergeSystem(locale), cache_control: { type: "ephemeral" } }],
      messages,
    },
    { signal: req.signal },
  );
  const events = stream[Symbol.asyncIterator]();

  // Wait for the first event so a failed call becomes a clean 502, not a broken stream.
  let first: IteratorResult<unknown>;
  try {
    first = await events.next();
  } catch (err) {
    console.error("concierge error", err instanceof Error ? err.message : err);
    return plain(502, "unavailable");
  }

  const textOf = (event: unknown) => {
    const e = event as { type?: string; delta?: { type?: string; text?: string } };
    return e.type === "content_block_delta" && e.delta?.type === "text_delta" ? (e.delta.text ?? "") : "";
  };

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first.done) controller.close();
      else {
        const t = textOf(first.value);
        if (t) controller.enqueue(encoder.encode(t));
      }
    },
    async pull(controller) {
      try {
        const next = await events.next();
        if (next.done) return controller.close();
        const t = textOf(next.value);
        if (t) controller.enqueue(encoder.encode(t));
      } catch (err) {
        console.error("concierge stream error", err instanceof Error ? err.message : err);
        controller.error(err);
      }
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
