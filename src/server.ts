import express from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { generateText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { createMaskState, maskSpans, maskText, unmaskText } from "./pii";
import { analyze } from "./presidio";
import { checkBearer } from "./auth";
import { checkInjection } from "./injection";
import { classify } from "./classifier";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY");
  process.exit(1);
}

const GATEWAY_TOKEN = process.env.GATEWAY_TOKEN ?? "";
if (GATEWAY_TOKEN.length < 32) {
  console.error("GATEWAY_TOKEN missing or too short (min 32 chars)");
  process.exit(1);
}

const PORT = Number(process.env.PORT ?? 4000);
const MODEL = "claude-haiku-5-5";
const PII_FAIL_MODE = process.env.PII_FAIL_MODE === "open" ? "open" : "closed";
const INJECTION_CLASSIFIER =
  process.env.INJECTION_CLASSIFIER === "off" || process.env.INJECTION_CLASSIFIER === "monitor"
    ? process.env.INJECTION_CLASSIFIER
    : "block";

const SYSTEM = `Some values in this conversation are replaced with placeholders like [PERSON_1] or [EMAIL_1] for privacy.
Treat each placeholder as the real value and use it naturally. Do not comment on the placeholders.`;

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

  // Auth first: unauthenticated callers get nothing else, not even validation
  if (!checkBearer(req.get("authorization"), GATEWAY_TOKEN)) {
    log({ id, status: 401, ms: Date.now() - start });
    return res.status(401).json({ error: "Unauthorized", id });
  }

  const parsed = ChatBody.safeParse(req.body);
  if (!parsed.success) {
    log({ id, status: 400, ms: Date.now() - start });
    return res.status(400).json({ error: "Invalid request", id });
  }

  const { messages } = parsed.data;
  const charsIn = messages.reduce((n, m) => n + m.content.length, 0);

  // Cheap first layer; don't tell the caller which rule fired
  for (const m of messages) {
    const rule = checkInjection(m.content);
    if (rule) {
      log({ id, status: 400, ms: Date.now() - start, injection: rule });
      return res.status(400).json({ error: "Request blocked by input policy", id });
    }
  }

  // Mask every message: assistant turns come from the client too
  const state = createMaskState();
  const regexMasked = messages.map((m) => maskText(m.content, state));

  let presidio: "ok" | "down" = "ok";
  let masked = messages.map((m, i) => ({ ...m, content: regexMasked[i] }));
  try {
    const spans = await Promise.all(regexMasked.map((text) => analyze(text)));
    masked = messages.map((m, i) => ({
      ...m,
      content: maskSpans(regexMasked[i], spans[i], state),
    }));
  } catch {
    presidio = "down";
    if (PII_FAIL_MODE === "closed") {
      log({
        id,
        status: 503,
        ms: Date.now() - start,
        presidio,
        pii: state.found,
      });
      return res.status(503).json({ error: "PII service unavailable", id });
    }
  }

  // Runs on MASKED text: the classifier is a third-party call too
  let classifier: "off" | "safe" | "injection" | "error" = "off";
  let classifierTokens = 0;
  if (INJECTION_CLASSIFIER !== "off") {
    try {
      const check = await classify(masked);
      classifier = check.verdict;
      classifierTokens = check.tokens;
    } catch {
      classifier = "error";
    }
    if (INJECTION_CLASSIFIER === "block" && classifier !== "safe") {
      const status = classifier === "error" ? 503 : 400;
      log({ id, status, ms: Date.now() - start, classifier, classifierTokens, pii: state.found, presidio });
      return res
        .status(status)
        .json({ error: status === 503 ? "Safety check unavailable" : "Request blocked by input policy", id });
    }
  }

  try {
    const result = await generateText({
      model: anthropic(MODEL),
      system: SYSTEM,
      messages: masked,
    });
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
      classifier,
      classifierTokens,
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
      classifier,
    });
    res.status(502).json({ error: "Upstream LLM error", id });
  }
});

app.listen(PORT, () =>
  console.log(`Gateway listening on http://localhost:${PORT}`),
);
