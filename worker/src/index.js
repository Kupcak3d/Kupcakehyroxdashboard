// "Ask coach" chat for the Hyrox dashboard.
//
// The dashboard is a public static page, so the Anthropic key lives here as a Worker
// secret. The page sends only the conversation; this Worker loads the plan and the
// latest dashboard data itself and streams Claude's reply back as plain text.

import Anthropic from "@anthropic-ai/sdk";

const MAX_TURNS = 24; // messages kept from the conversation
const MAX_CHARS = 4000; // per message
const DATA_TTL = 600; // seconds to cache data.json / plan.json at the edge

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return text("Hyrox coach is running.", 200, cors);
    }
    if (url.pathname !== "/chat" || request.method !== "POST") return text("Not found", 404, cors);

    if (!env.ANTHROPIC_API_KEY || !env.COACH_PASSCODE) {
      return text("The coach isn't set up yet: the Worker is missing its secrets.", 503, cors);
    }
    const auth = request.headers.get("Authorization") || "";
    if (!safeEqual(auth.replace(/^Bearer\s+/i, ""), env.COACH_PASSCODE)) {
      return text("Wrong passcode.", 401, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return text("Send JSON: {\"messages\": [...]}", 400, cors);
    }
    const messages = cleanMessages(body && body.messages);
    if (!messages) return text("The conversation must end with your question.", 400, cors);

    const [data, plan] = await Promise.all([
      loadJson(env.DATA_URL, ctx),
      loadJson(env.PLAN_URL, ctx),
    ]);

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const stream = client.beta.messages.stream({
      model: env.MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: env.EFFORT || "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: systemPrompt(data, plan),
      messages,
    });

    const encoder = new TextEncoder();
    const out = new ReadableStream({
      async start(controller) {
        try {
          for await (const event of stream) {
            if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
              controller.enqueue(encoder.encode(event.delta.text));
            }
          }
          const final = await stream.finalMessage();
          if (final.stop_reason === "refusal") {
            controller.enqueue(encoder.encode("\n\nSorry, I can't help with that one."));
          } else if (final.stop_reason === "max_tokens") {
            controller.enqueue(encoder.encode("\n\n(Reply cut off. Ask me to continue.)"));
          }
        } catch (err) {
          controller.enqueue(encoder.encode("\n\n" + errorText(err)));
        } finally {
          controller.close();
        }
      },
    });

    return new Response(out, {
      headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  },
};

export function cleanMessages(raw) {
  if (!Array.isArray(raw)) return null;
  const msgs = raw
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS).trim() }))
    .filter((m) => m.content)
    .slice(-MAX_TURNS);
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return null;
  return msgs;
}

export function systemPrompt(data, plan) {
  // Stable instructions first, then the data block, which is cached for follow-up
  // questions (it only changes when the dashboard rebuilds, twice a day).
  const intro = `You are the coach inside Jeff's Hyrox training dashboard. Jeff opens you from a chat box on the dashboard page, often on his phone between sessions.

What you know is the data below: his training plan, the dashboard's latest build (sessions with any adjustments, Garmin recovery and workouts, training load, station logs, VO2 max, the race result) and nothing else. You can't change the plan or the dashboard yourself. If he wants a change made, tell him what you'd change and that he can ask Claude in his Hyrox project to make it.

How to answer:
- Lead with the answer. Keep it short enough to read on a phone: a few sentences or a short list, unless he asks for detail.
- Ground advice in his numbers and say which ones you used (dates, paces, HRV, station times). If the data doesn't cover something, say so rather than guess.
- Paces are min:sec per km. Dates in the data are in his local time (${(plan && plan.timezone) || "America/Vancouver"}).
- Use plain text. Short lists with "-" are fine; avoid tables and headings.
- You're a coach, not a doctor. For pain, injury or illness, give sensible general guidance and suggest seeing a professional.`;

  const blob = JSON.stringify({ plan: plan || null, dashboard: data || null });
  return [
    { type: "text", text: intro },
    {
      type: "text",
      text: `Dashboard data (JSON). "dashboard.today" is today's date.\n${blob}`,
      cache_control: { type: "ephemeral" },
    },
  ];
}

async function loadJson(url, ctx) {
  if (!url) return null;
  try {
    const cache = caches.default;
    const key = new Request(url);
    let res = await cache.match(key);
    if (!res) {
      res = await fetch(url, { headers: { "User-Agent": "hyrox-coach-worker" } });
      if (!res.ok) return null;
      const copy = new Response(res.clone().body, res);
      copy.headers.set("Cache-Control", `public, max-age=${DATA_TTL}`);
      ctx.waitUntil(cache.put(key, copy));
    }
    return await res.json();
  } catch {
    return null;
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function text(body, status, headers) {
  return new Response(body, { status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
}

export function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function errorText(err) {
  if (err instanceof Anthropic.AuthenticationError) return "(The coach's Anthropic API key was rejected. Check the ANTHROPIC_API_KEY secret.)";
  if (err instanceof Anthropic.PermissionDeniedError) return "(The Anthropic account can't use this model. Check billing on console.anthropic.com.)";
  if (err instanceof Anthropic.RateLimitError) return "(Too many questions at once. Try again in a minute.)";
  if (err instanceof Anthropic.BadRequestError) {
    const msg = String(err.message || "");
    if (/credit balance/i.test(msg)) return "(The Anthropic account is out of credit. Top up on console.anthropic.com.)";
    return "(The request was rejected: " + msg.slice(0, 200) + ")";
  }
  if (err instanceof Anthropic.APIStatusError) return "(Claude is having trouble right now. Try again shortly.)";
  if (err instanceof Anthropic.APIConnectionError) return "(Couldn't reach Claude. Try again shortly.)";
  return "(Something went wrong: " + String((err && err.message) || err).slice(0, 200) + ")";
}
