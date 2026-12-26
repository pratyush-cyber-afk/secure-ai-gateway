import { test } from "node:test";
import assert from "node:assert/strict";
import { createMaskState, maskSpans, maskText, unmaskText } from "../src/pii";

const KEY_A = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456";
const KEY_B = "sk-ant-api03-zyxwvutsrqponmlkjihgfedcba123456";

test("same email gets the same tag, case-insensitive", () => {
  const s = createMaskState();
  assert.equal(maskText("a@x.com b@x.com A@X.COM", s), "[EMAIL_1] [EMAIL_2] [EMAIL_1]");
});

test("+91 and bare Indian mobile get the same tag", () => {
  const s = createMaskState();
  assert.equal(maskText("+91 98765 43210 or 9876543210", s), "[PHONE_1] or [PHONE_1]");
});

test("different API keys get different tags", () => {
  const s = createMaskState();
  assert.equal(maskText(`${KEY_A} ${KEY_B}`, s), "[API_KEY_1] [API_KEY_2]");
});

test("only Luhn-valid card numbers are masked", () => {
  const s = createMaskState();
  assert.equal(
    maskText("4111 1111 1111 1111 vs 1234 5678 9012 3456", s),
    "[CARD_1] vs 1234 5678 9012 3456",
  );
});

test("versions, dates and order numbers are left alone", () => {
  const s = createMaskState();
  const text = "Release 2.4.1 on 2026-12-22, order #123456";
  assert.equal(maskText(text, s), text);
});

test("found counts every occurrence", () => {
  const s = createMaskState();
  maskText("a@x.com a@x.com 9876543210", s);
  assert.equal(s.found.EMAIL, 2);
  assert.equal(s.found.PHONE, 1);
});

test("unmask restores allowlisted types only", () => {
  const s = createMaskState();
  maskText(`a@x.com 9876543210 ${KEY_A} 4111 1111 1111 1111`, s);
  assert.equal(
    unmaskText("[EMAIL_1] [PHONE_1] [API_KEY_1] [CARD_1] [EMAIL_9]", s),
    "a@x.com 9876543210 [API_KEY_1] [CARD_1] [EMAIL_9]",
  );
});

test("maskSpans keeps positions valid with multiple spans", () => {
  const s = createMaskState();
  const text = "I am Rahul from Pune";
  const out = maskSpans(text, [
    { type: "PERSON", start: 5, end: 10 },
    { type: "LOCATION", start: 16, end: 20 },
  ], s);
  assert.equal(out, "I am [PERSON_1] from [LOCATION_1]");
});

test("overlapping spans are merged so no part of a name leaks", () => {
  const s = createMaskState();
  const text = "Mail [EMAIL_1] Rahul Sharma";
  const out = maskSpans(text, [
    { type: "PERSON", start: 15, end: 27 },
    { type: "PERSON", start: 21, end: 27 },
    { type: "LOCATION", start: 5, end: 14 },
  ], s);
  assert.equal(out, "Mail [EMAIL_1] [PERSON_1]");
});

test("same name gets one tag and restores as first written", () => {
  const s = createMaskState();
  const out = maskSpans("Rahul and rahul", [
    { type: "PERSON", start: 0, end: 5 },
    { type: "PERSON", start: 10, end: 15 },
  ], s);
  assert.equal(out, "[PERSON_1] and [PERSON_1]");
  assert.equal(unmaskText("Hi [PERSON_1]", s), "Hi Rahul");
});

test("names are numbered in reading order", () => {
  const s = createMaskState();
  const out = maskSpans("Rahul met Priya", [
    { type: "PERSON", start: 0, end: 5 },
    { type: "PERSON", start: 10, end: 15 },
  ], s);
  assert.equal(out, "[PERSON_1] met [PERSON_2]");
});
