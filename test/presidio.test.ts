import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

let server: http.Server;
let mode: "ok" | "bad" | "hang" = "ok";

before(async () => {
  server = http.createServer((req, res) => {
    if (mode === "hang") return;
    res.setHeader("content-type", "application/json");
    if (mode === "bad") return res.end(JSON.stringify({ oops: true }));
    res.end(JSON.stringify([
      { entity_type: "PERSON", start: 0, end: 5, score: 0.85 },
      { entity_type: "URL", start: 6, end: 10, score: 0.9 },
    ]));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.PRESIDIO_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const load = async () => (await import("../src/presidio")).analyze;

test("returns only PERSON/LOCATION spans", async () => {
  mode = "ok";
  const analyze = await load();
  assert.deepEqual(await analyze("Rahul test"), [{ type: "PERSON", start: 0, end: 5 }]);
});

test("rejects an unexpected response shape", async () => {
  mode = "bad";
  const analyze = await load();
  await assert.rejects(analyze("x"));
});

test("rejects when Presidio hangs instead of waiting forever", async () => {
  mode = "hang";
  const analyze = await load();
  const t0 = Date.now();
  await assert.rejects(analyze("x"));
  assert.ok(Date.now() - t0 < 6000);
});
