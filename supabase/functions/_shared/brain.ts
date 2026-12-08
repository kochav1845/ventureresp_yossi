// The AI behind the chat and the email readers. Drop-in for
//   fetch("https://api.openai.com/v1/chat/completions", { ..., body })
// It takes the same body and gives back something with the same .ok / .status / .json().
//
// The request goes to the owner's PC first (public.ai_brain_jobs, answered by
// vr-devbot/brain.mjs). OpenAI is only the fallback, for when the PC is not checked in
// or does not answer, and only if a key is set. Since 2026-12-08: OpenAI ran out of
// credit and took every AI feature of the site down with it.
const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

const PC_FRESH_MS = 60_000;   // the worker checks in every 15 s
const WAIT_MS = 120_000;      // one answer; the worker itself gives up at 100 s
const POLL_MS = 500;

export interface AiResponse { ok: boolean; status: number; json: () => Promise<any>; via: "pc" | "openai" | "none" }

const reply = (ok: boolean, status: number, body: unknown, via: AiResponse["via"]): AiResponse =>
  ({ ok, status, via, json: () => Promise.resolve(body) });

async function pcIsUp(): Promise<boolean> {
  try {
    const r = await fetch(`${URL_}/rest/v1/ai_brain_worker?id=eq.1&select=last_seen`, { headers: H });
    if (!r.ok) return false;
    const rows = await r.json();
    const seen = rows?.[0]?.last_seen;
    return !!seen && Date.now() - new Date(seen).getTime() < PC_FRESH_MS;
  } catch { return false; }
}

async function askPc(source: string, body: unknown): Promise<{ response?: any; error?: string }> {
  const ins = await fetch(`${URL_}/rest/v1/ai_brain_jobs`, {
    method: "POST", headers: { ...H, Prefer: "return=representation" },
    body: JSON.stringify({ source, request: body }),
  });
  if (!ins.ok) return { error: `could not queue (${ins.status})` };
  const id = (await ins.json())?.[0]?.id;
  if (!id) return { error: "could not queue" };

  const until = Date.now() + WAIT_MS;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const r = await fetch(`${URL_}/rest/v1/ai_brain_jobs?id=eq.${id}&select=status,response,error`, { headers: H });
    if (!r.ok) continue;
    const row = (await r.json())?.[0];
    if (row?.status === "done" && row.response) return { response: row.response };
    if (row?.status === "error") return { error: row.error || "the PC could not answer" };
  }
  return { error: "the PC did not answer in time" };
}

async function askOpenAi(body: unknown, openaiKey: string): Promise<AiResponse> {
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({ error: { message: `OpenAI answered ${r.status}` } }));
  return reply(r.ok, r.status, j, "openai");
}

/** `source` only labels the job (which function asked). `openaiKey` is the optional fallback. */
export async function aiChat(source: string, body: unknown, openaiKey?: string | null): Promise<AiResponse> {
  let why = "the assistant's computer is not checked in";
  if (await pcIsUp()) {
    const a = await askPc(source, body);
    if (a.response) return reply(true, 200, a.response, "pc");
    why = a.error || why;
    console.error(`aiChat(${source}): PC failed: ${why}`);
  }
  if (openaiKey) {
    const o = await askOpenAi(body, openaiKey);
    const j = await o.json();
    if (o.ok && !j?.error) return o;
    console.error(`aiChat(${source}): OpenAI fallback failed: ${j?.error?.message ?? o.status}`);
  }
  return reply(false, 503, {
    error: { message: `The assistant cannot answer right now (${why}). Please try again in a few minutes.` },
  }, "none");
}
