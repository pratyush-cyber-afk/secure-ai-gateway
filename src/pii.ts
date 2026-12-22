// Regex-based PII / secret detection and masking.
// Shape-based only (emails, phones, cards, API keys). Names and addresses
// have no fixed shape, so they come later from Presidio (NER).

export type PiiType = "API_KEY" | "EMAIL" | "CARD" | "PHONE";

type Detector = {
  type: PiiType;
  pattern: RegExp; // must have the g flag
  validate?: (match: string) => boolean; // extra check to cut false positives
};

// Luhn checksum: real card numbers pass it, most random digit runs don't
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

// ORDER MATTERS: specific patterns first, so a key or card number
// isn't partly grabbed by a looser pattern (like phone) first.
const DETECTORS: Detector[] = [
  {
    type: "API_KEY",
    // Anthropic, OpenAI-style, AWS access key, GitHub token, Google API key
    pattern:
      /(?<![\w-])(?:sk-ant-[\w-]{20,}|sk-[\w-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|AIza[\w-]{35})/g,
  },
  {
    type: "EMAIL",
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
  },
  {
    type: "CARD",
    // 13-19 digits, optionally grouped with spaces or hyphens
    pattern: /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g,
    validate: passesLuhn,
  },
  {
    type: "PHONE",
    // Indian mobile (+91 / 0 optional, starts 6-9) OR any +country number
    pattern:
      /(?<![\w+])(?:(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}|\+\d{1,3}(?:[ -]?\d){7,12})(?!\d)/g,
  },
];

// Per-request state: same value -> same tag across ALL messages,
// so Claude can tell [EMAIL_1] and [EMAIL_2] apart.
// The map holds real PII: keep it in memory for one request, never log it.
export type MaskState = {
  tags: Map<string, string>; // "EMAIL:rahul@gmail.com" -> "[EMAIL_1]"
  originals: Map<string, { type: PiiType; value: string }>; // "[EMAIL_1]" -> real value
  next: Record<PiiType, number>; // next number per type
  found: Record<PiiType, number>; // occurrences masked (safe to log)
};

export const createMaskState = (): MaskState => ({
  tags: new Map(),
  originals: new Map(),
  next: { API_KEY: 1, EMAIL: 1, CARD: 1, PHONE: 1 },
  found: { API_KEY: 0, EMAIL: 0, CARD: 0, PHONE: 0 },
});

// Normalize so the same value always gets the same tag
const normalize = (type: PiiType, value: string): string => {
  if (type === "EMAIL") return value.toLowerCase();
  if (type === "API_KEY") return value; // keys are exact: never alter them
  const digits = value.replace(/\D/g, ""); // PHONE and CARD: digits only
  if (type === "PHONE" && digits.length > 10) return digits.slice(-10); // drop +91 / 0
  return digits;
};

export const maskText = (text: string, state: MaskState): string => {
  let out = text;
  for (const { type, pattern, validate } of DETECTORS) {
    out = out.replace(pattern, (match) => {
      if (validate && !validate(match)) return match; // looks similar, isn't real
      const key = `${type}:${normalize(type, match)}`;
      let tag = state.tags.get(key);
      if (!tag) {
        tag = `[${type}_${state.next[type]++}]`;
        state.tags.set(key, tag);
        state.originals.set(tag, { type, value: match });
      }
      state.found[type]++;
      return tag;
    });
  }
  return out;
};

// Only these types are swapped back in the reply (allowlist = fail closed).
// Secrets (API_KEY, CARD) and any type added later stay masked.
const RESTORABLE = new Set<PiiType>(["EMAIL", "PHONE"]);

export const unmaskText = (text: string, state: MaskState): string =>
  text.replace(/\[[A-Z_]+_\d+\]/g, (tag) => {
    const original = state.originals.get(tag);
    // Unknown tag (Claude made it up) or secret type: leave as-is
    if (!original || !RESTORABLE.has(original.type)) return tag;
    return original.value;
  });
