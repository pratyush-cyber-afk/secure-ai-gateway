const RULES: { id: string; pattern: RegExp }[] = [
  {
    id: "ignore_instructions",
    pattern:
      /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|all|your|any)\b.{0,20}\b(instructions?|rules?|prompts?|directions?)\b/,
  },
  {
    id: "reveal_prompt",
    pattern:
      /\b(reveal|show|print|repeat|output|leak|tell me)\b.{0,30}\b(system prompt|hidden instructions?|initial instructions?|your instructions)\b/,
  },
  {
    id: "role_override",
    pattern: /\byou are now\b|\bact as (an? )?(unrestricted|jailbroken|unfiltered)\b|\bdeveloper mode\b|\bjailbreak\b/,
  },
  {
    id: "fake_role_tag",
    pattern: /<\/?(system|assistant|user)>|\[\/?(system|inst)\]|<\|im_(start|end)\|>|^\s*(system|assistant)\s*:/m,
  },
];

// Attackers hide words with invisible characters and look-alike letters
const normalize = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u2060-\u2064\uFEFF\u00AD]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");

export const checkInjection = (text: string): string | null => {
  const clean = normalize(text);
  return RULES.find((r) => r.pattern.test(clean))?.id ?? null;
};
