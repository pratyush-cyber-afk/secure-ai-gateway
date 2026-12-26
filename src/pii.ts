export type PiiType = "API_KEY" | "EMAIL" | "CARD" | "PHONE" | "PERSON" | "LOCATION";

type Detector = {
  type: PiiType;
  pattern: RegExp;
  validate?: (match: string) => boolean;
};

const passesLuhn = (value: string): boolean => {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
};

// Order matters: specific patterns run first
const DETECTORS: Detector[] = [
  {
    type: "API_KEY",
    pattern:
      /(?<![\w-])(?:sk-ant-[\w-]{20,}|sk-[\w-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|AIza[\w-]{35})/g,
  },
  {
    type: "EMAIL",
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  },
  {
    type: "CARD",
    pattern: /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g,
    validate: passesLuhn,
  },
  {
    type: "PHONE",
    pattern:
      /(?<![\w+])(?:(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}|\+\d{1,3}(?:[ -]?\d){7,12})(?!\d)/g,
  },
];

// Holds real PII: one request only, never log it
export type MaskState = {
  tags: Map<string, string>;
  originals: Map<string, { type: PiiType; value: string }>;
  next: Record<PiiType, number>;
  found: Record<PiiType, number>;
};

export const createMaskState = (): MaskState => ({
  tags: new Map(),
  originals: new Map(),
  next: { API_KEY: 1, EMAIL: 1, CARD: 1, PHONE: 1, PERSON: 1, LOCATION: 1 },
  found: { API_KEY: 0, EMAIL: 0, CARD: 0, PHONE: 0, PERSON: 0, LOCATION: 0 },
});

const normalize = (type: PiiType, value: string): string => {
  if (type === "EMAIL" || type === "PERSON" || type === "LOCATION")
    return value.trim().toLowerCase();
  if (type === "API_KEY") return value;
  const digits = value.replace(/\D/g, "");
  if (type === "PHONE" && digits.length > 10) return digits.slice(-10);
  return digits;
};

const tagFor = (type: PiiType, value: string, state: MaskState): string => {
  const key = `${type}:${normalize(type, value)}`;
  let tag = state.tags.get(key);
  if (!tag) {
    tag = `[${type}_${state.next[type]++}]`;
    state.tags.set(key, tag);
    state.originals.set(tag, { type, value });
  }
  state.found[type]++;
  return tag;
};

export const maskText = (text: string, state: MaskState): string => {
  let out = text;
  for (const { type, pattern, validate } of DETECTORS) {
    out = out.replace(pattern, (match) => {
      if (validate && !validate(match)) return match;
      return tagFor(type, match, state);
    });
  }
  return out;
};

export type Span = { type: PiiType; start: number; end: number };

export const maskSpans = (text: string, spans: Span[], state: MaskState): string => {
  const valid = spans
    .filter((s) => s.start >= 0 && s.end <= text.length && s.end > s.start)
    .filter((s) => !/[[\]]/.test(text.slice(s.start, s.end)))
    .sort((a, b) => a.start - b.start || b.end - a.end);

  // Merge overlaps: masking a bit too much is safer than leaking part of a name
  const merged: Span[] = [];
  for (const s of valid) {
    const last = merged.at(-1);
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }

  // Tag in reading order, replace from the end so positions stay valid
  const tagged = merged.map((s) => ({ ...s, tag: tagFor(s.type, text.slice(s.start, s.end), state) }));
  let out = text;
  for (const { start, end, tag } of tagged.reverse()) out = out.slice(0, start) + tag + out.slice(end);
  return out;
};

// Allowlist: secrets and any new type stay masked
const RESTORABLE = new Set<PiiType>(["EMAIL", "PHONE", "PERSON", "LOCATION"]);

export const unmaskText = (text: string, state: MaskState): string =>
  text.replace(/\[[A-Z_]+_\d+\]/g, (tag) => {
    const original = state.originals.get(tag);
    if (!original || !RESTORABLE.has(original.type)) return tag;
    return original.value;
  });
