import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBearer } from "../src/auth";

const SECRET = "a".repeat(64);

test("accepts the correct bearer token", () => {
  assert.equal(checkBearer(`Bearer ${SECRET}`, SECRET), true);
});

test("rejects a missing, wrong or malformed header", () => {
  assert.equal(checkBearer(undefined, SECRET), false);
  assert.equal(checkBearer("Bearer wrong", SECRET), false);
  assert.equal(checkBearer(SECRET, SECRET), false);
  assert.equal(checkBearer(`Basic ${SECRET}`, SECRET), false);
  assert.equal(checkBearer("Bearer ", SECRET), false);
});
