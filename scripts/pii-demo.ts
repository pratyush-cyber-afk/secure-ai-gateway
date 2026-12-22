// Quick manual check: npx tsx scripts/pii-demo.ts
import { createMaskState, maskText } from "../src/pii";

const samples = [
  "I'm Rahul. Email rahul@gmail.com and priya@corp.com the refund status.",
  "Call me on +91 98765 43210 or 9876543210 tomorrow.",
  "My card is 4111 1111 1111 1111, not 1234 5678 9012 3456.",
  "Oops, here is my key sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456",
  "Release 2.4.1 shipped on 2026-12-22, order #123456.",
  "Write to RAHUL@gmail.com again.",
];

const state = createMaskState(); // one state = one "request"
for (const s of samples) {
  console.log("IN :", s);
  console.log("OUT:", maskText(s, state));
  console.log();
}
console.log("Counts (safe to log):", state.found);
