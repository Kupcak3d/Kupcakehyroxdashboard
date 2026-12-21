import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { cleanMessages, safeEqual, systemPrompt } from "../src/index.js";

const env = {
  ANTHROPIC_API_KEY: "sk-test",
  COACH_PASSCODE: "bison",
  ALLOWED_ORIGIN: "https://kupcak3d.github.io",
  DATA_URL: "https://example.test/data.json",
  PLAN_URL: "https://example.test/plan.json",
  MODEL: "claude-opus-5-5",
  EFFORT: "medium",
};
const ctx = { waitUntil() {} };
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };

function sse(events) {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function fakeFetch(calls, stopReason = "end_turn") {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/data.json")) return Response.json({ today: "2026-12-20", note: "data" });
    if (url.endsWith("/plan.json")) return Response.json({ timezone: "America/Vancouver", name: "plan" });
    calls.push({ url, body: JSON.parse(init.body), headers: new Headers(init.headers) });
    const body = sse([
      { type: "message_start", message: { id: "m1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Easy run " } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "today." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ]);
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
}

function post(body, pass = "bison") {
  return new Request("https://coach.test/chat", {
    method: "POST",
    headers: { Origin: "https://kupcak3d.github.io", Authorization: `Bearer ${pass}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("cleanMessages keeps a valid conversation ending with the user", () => {
  assert.deepEqual(cleanMessages([{ role: "assistant", content: "hi" }, { role: "user", content: " q " }]), [{ role: "user", content: "q" }]);
  assert.equal(cleanMessages([{ role: "user", content: "q" }, { role: "assistant", content: "a" }]), null);
  assert.equal(cleanMessages([{ role: "system", content: "x" }]), null);
  assert.equal(cleanMessages("nope"), null);
  const long = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "m" + i }));
  long.push({ role: "user", content: "last" });
  const out = cleanMessages(long);
  assert.ok(out.length <= 24 && out[0].role === "user" && out.at(-1).content === "last");
});

test("safeEqual", () => {
  assert.ok(safeEqual("bison", "bison"));
  assert.ok(!safeEqual("bison", "bisons"));
  assert.ok(!safeEqual("", "bison"));
});

test("system prompt carries the plan and data, cached", () => {
  const sys = systemPrompt({ today: "2026-12-20" }, { timezone: "America/Vancouver" });
  assert.equal(sys.length, 2);
  assert.match(sys[1].text, /2026-12-20/);
  assert.deepEqual(sys[1].cache_control, { type: "ephemeral" });
});

test("wrong passcode is refused before calling Claude", async () => {
  const calls = [];
  globalThis.fetch = fakeFetch(calls);
  const res = await worker.fetch(post({ messages: [{ role: "user", content: "hi" }] }, "nope"), env, ctx);
  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});

test("CORS preflight allows the dashboard origin", async () => {
  const res = await worker.fetch(new Request("https://coach.test/chat", { method: "OPTIONS", headers: { Origin: "https://kupcak3d.github.io" } }), env, ctx);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://kupcak3d.github.io");
});

test("streams Claude's reply and sends the dashboard data", async () => {
  const calls = [];
  globalThis.fetch = fakeFetch(calls);
  const res = await worker.fetch(post({ messages: [{ role: "user", content: "What today?" }] }), env, ctx);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "Easy run today.");
  assert.equal(calls.length, 1);
  const { body, headers } = calls[0];
  assert.equal(body.model, "claude-opus-5-5");
  assert.equal(body.fallbacks, "default");
  assert.match(headers.get("anthropic-beta"), /server-side-fallback-2026-07-01/);
  assert.match(body.system[1].text, /"today":"2026-12-20"/);
  assert.deepEqual(body.messages, [{ role: "user", content: "What today?" }]);
});

test("refusal adds a note", async () => {
  globalThis.fetch = fakeFetch([], "refusal");
  const res = await worker.fetch(post({ messages: [{ role: "user", content: "x" }] }), env, ctx);
  assert.match(await res.text(), /can't help/);
});
