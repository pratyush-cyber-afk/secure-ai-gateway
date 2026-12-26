import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { generateText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { createMaskState, maskSpans, maskText, unmaskText } from "./pii";
import { analyze } from "./presidio";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY");
  process.exit(1);
}

const PORT = Number(process.env.PORT ?? 4000);
const MODEL = "claude-haiku-5-5";
// Fail closed unless explicitly set to "open"
const PII_FAIL_MODE = process.env.PII_FAIL_MODE === "open" ? "open" : "closed";

const ChatBody = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(4000),
      }),
    )
    .min(1)
    .max(50),
});

const app = express();
app.use(express.json({ limit: "100kb" }));

// Metadata only, never message text
const log = (entry: Record<string, unknown>) => {
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      route: "/chat",
      ...entry,
    }),
  );
};

app.post("/chat", async (req, res) => {
  const id = randomUUID();
  const start = Date.now();

  const parsed = ChatBody.safeParse(req.body);
  if (!parsed.success) {
    log({ id, status: 400, ms: Date.now() - start });
    return res.status(400).json({ error: "Invalid request", id });
  }

  const { messages } = parsed.data;
  const charsIn = messages.reduce((n, m) => n + m.content.length, 0);

  // Mask every message: assistant turns come from the client too
  const state = createMaskState();
  const regexMasked = messages.map((m) => maskText(m.content, state));

  let presidio: "ok" | "down" = "ok";
  let masked = messages.map((m, i) => ({ ...m, content: regexMasked[i] }));
  try {
    const spans = await Promise.all(regexMasked.map((text) => analyze(text)));
    masked = messages.map((m, i) => ({ ...m, content: maskSpans(regexMasked[i], spans[i], state) }));
  } catch {
    presidio = "down";
    if (PII_FAIL_MODE === "closed") {
      log({ id, status: 503, ms: Date.now() - start, presidio, pii: state.found });
      return res.status(503).json({ error: "PII service unavailable", id });
    }
  }

  try {
    const result = await generateText({ model: anthropic(MODEL), messages: masked });
    const text = unmaskText(result.text, state);
    log({
      id,
      status: 200,
      ms: Date.now() - start,
      messages: messages.length,
      charsIn,
      charsOut: result.text.length,
      tokensIn: result.usage.inputTokens,
      tokensOut: result.usage.outputTokens,
      pii: state.found,
      presidio,
    });
    res.json({ id, text });
  } catch (err) {
    log({
      id,
      status: 502,
      ms: Date.now() - start,
      error: err instanceof Error ? err.name : "unknown",
      pii: state.found,
      presidio,
    });
    res.status(502).json({ error: "Upstream LLM error", id });
  }
});

app.listen(PORT, () =>
  console.log(`Gateway listening on http://localhost:${PORT}`),
);
