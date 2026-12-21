// "Ask coach" chat box. Talks to the Cloudflare Worker in worker/, which holds the
// Anthropic key and adds the plan and this page's data.json to every question.
// The Worker URL comes from plan.json "coach_url"; the passcode is typed once per
// browser and kept in localStorage, like the GitHub token for quick logging.

const COACH_PASS = "hyrox-coach-pass";
const COACH_URL = "hyrox-coach-url";
const COACH_CHAT = "hyrox-coach-chat";
const COACH_SUGGEST = [
  "How should I recover this week?",
  "Where did I lose the most time in the race, and what would fix it?",
  "What should my next training block look like?",
];

function coachGet(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } }
function coachSet(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* private mode */ } }

function initCoach(d) {
  const dlg = $("coach"), fab = $("coach-fab");
  if (!dlg || typeof dlg.showModal !== "function") return;
  fab.hidden = false;

  const log = $("coach-log"), input = $("coach-input"), send = $("coach-send");
  const setup = $("coach-setup"), urlRow = $("coach-url-row");
  let chat = [];
  try { chat = JSON.parse(sessionStorage.getItem(COACH_CHAT)) || []; } catch { chat = []; }
  let busy = false;

  const workerUrl = () => (d.coach_url || coachGet(COACH_URL)).replace(/\/+$/, "");
  const ready = () => !!(workerUrl() && coachGet(COACH_PASS));
  const saveChat = () => { try { sessionStorage.setItem(COACH_CHAT, JSON.stringify(chat.slice(-30))); } catch { /* ignore */ } };

  function bubble(role, text) {
    const el = document.createElement("div");
    el.className = `msg ${role}`;
    el.textContent = text;
    log.appendChild(el);
    return el;
  }

  function draw() {
    log.replaceChildren();
    setup.hidden = ready();
    urlRow.hidden = !!d.coach_url;
    if (!chat.length) {
      const empty = document.createElement("div");
      empty.className = "coach-empty";
      const p = document.createElement("p");
      p.textContent = "Ask about your training, recovery or race. I can see your plan, Garmin data, station logs and race splits.";
      const chips = document.createElement("div");
      chips.className = "chips";
      COACH_SUGGEST.forEach((q) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "chip"; b.textContent = q;
        b.addEventListener("click", () => ask(q));
        chips.appendChild(b);
      });
      empty.append(p, chips);
      log.appendChild(empty);
    }
    chat.forEach((m) => bubble(m.role, m.content));
    sync();
    log.scrollTop = log.scrollHeight;
  }

  function sync() {
    send.disabled = busy || !input.value.trim();
    input.disabled = busy;
  }

  async function ask(q) {
    q = q.trim();
    if (!q || busy) return;
    if (!ready()) { setup.hidden = false; $("coach-pass").focus(); return; }
    if (!chat.length) log.replaceChildren();
    chat.push({ role: "user", content: q });
    bubble("user", q);
    input.value = ""; autosize();
    busy = true; sync();

    const out = bubble("assistant pending", "");
    out.setAttribute("aria-busy", "true");
    log.scrollTop = log.scrollHeight;
    let text = "";
    try {
      const res = await fetch(`${workerUrl()}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${coachGet(COACH_PASS)}` },
        body: JSON.stringify({ messages: chat }),
      });
      if (res.status === 401) {
        coachSet(COACH_PASS, "");
        throw new Error("That passcode didn't work. Enter it again below.");
      }
      if (!res.ok || !res.body) throw new Error((await res.text()) || `The coach answered ${res.status}.`);
      const reader = res.body.getReader(), dec = new TextDecoder();
      out.classList.remove("pending");
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
        out.textContent = text;
        if (stick) log.scrollTop = log.scrollHeight;
      }
      if (!text.trim()) throw new Error("The coach sent an empty reply. Try again.");
      chat.push({ role: "assistant", content: text });
    } catch (e) {
      chat.pop(); // drop the question so it can be asked again
      out.remove();
      const err = bubble("error", e.message === "Failed to fetch" ? "Couldn't reach the coach. Check your connection and the coach URL." : e.message);
      err.setAttribute("role", "alert");
      input.value = q; autosize();
      setup.hidden = ready();
    } finally {
      out.removeAttribute("aria-busy");
      busy = false; sync(); saveChat();
      if (!setup.hidden) $("coach-pass").focus(); else input.focus();
    }
  }

  function autosize() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 140) + "px";
  }

  fab.addEventListener("click", () => { draw(); dlg.showModal(); (ready() ? input : $(d.coach_url ? "coach-pass" : "coach-url")).focus(); });
  $("coach-close").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  $("coach-new").addEventListener("click", () => { if (busy) return; chat = []; saveChat(); draw(); input.focus(); });
  input.addEventListener("input", () => { autosize(); sync(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover: hover)").matches) {
      e.preventDefault(); ask(input.value);
    }
  });
  $("coach-form").addEventListener("submit", (e) => { e.preventDefault(); ask(input.value); });
  $("coach-save").addEventListener("click", () => {
    const pass = $("coach-pass").value.trim(), url = $("coach-url").value.trim();
    if (!d.coach_url) {
      if (!/^https:\/\/\S+$/.test(url)) { $("coach-url").classList.add("bad"); $("coach-url").focus(); return; }
      coachSet(COACH_URL, url);
    }
    if (!pass) { $("coach-pass").classList.add("bad"); $("coach-pass").focus(); return; }
    coachSet(COACH_PASS, pass);
    $("coach-pass").value = ""; $("coach-pass").classList.remove("bad"); $("coach-url").classList.remove("bad");
    setup.hidden = true;
    input.focus();
  });
  $("coach-url").value = coachGet(COACH_URL);
}
