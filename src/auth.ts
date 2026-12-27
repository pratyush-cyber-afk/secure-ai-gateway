import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

// Constant-time compare: === stops at the first wrong character, which leaks timing
export const checkBearer = (header: string | undefined, expected: string): boolean => {
  const token = header?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return false;
  return timingSafeEqual(digest(token), digest(expected));
};
