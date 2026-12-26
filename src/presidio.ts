import { z } from "zod";
import type { Span } from "./pii";

const PRESIDIO_URL = process.env.PRESIDIO_URL ?? "http://127.0.0.1:5002";
const TIMEOUT_MS = 2000;
const MIN_SCORE = 0.6;

// Validate responses from other services like user input
const AnalyzeResult = z.array(
  z.object({
    entity_type: z.string(),
    start: z.number().int(),
    end: z.number().int(),
    score: z.number(),
  }),
);

const callOnce = async (text: string): Promise<Span[]> => {
  const res = await fetch(`${PRESIDIO_URL}/analyze`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text,
      language: "en",
      entities: ["PERSON", "LOCATION"],
      score_threshold: MIN_SCORE,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Presidio HTTP ${res.status}`);
  return AnalyzeResult.parse(await res.json())
    .filter((r) => r.entity_type === "PERSON" || r.entity_type === "LOCATION")
    .map((r) => ({ type: r.entity_type as Span["type"], start: r.start, end: r.end }));
};

export const analyze = async (text: string): Promise<Span[]> => {
  try {
    return await callOnce(text);
  } catch {
    return await callOnce(text);
  }
};
