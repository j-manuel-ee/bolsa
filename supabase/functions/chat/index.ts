// Edge Function "chat": puente seguro entre tu interfaz y Claude / Gemini.
// - Las API keys viven como secretos en Supabase, nunca en el navegador.
// - Solo responde a usuarios con sesión iniciada (y, opcionalmente, a un solo correo).
// - Le pasa al modelo tu portafolio (tablas compras, alertas_log y, si existe, precios).
import { createClient } from "npm:@supabase/supabase-js@2";

type Role = "user" | "assistant";
type Msg = { role: Role; content: string };

// Los modelos se pueden cambiar con secretos, sin tocar el código:
//   supabase secrets set CLAUDE_MODEL=... GEMINI_MODEL=...
const CLAUDE_MODEL = Deno.env.get("CLAUDE_MODEL") || "claude-sonnet-5-5";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-4-hydrogen";
// Nivel de razonamiento de Gemini. "low" = respuestas más rápidas y baratas.
// Si lo dejas vacío, Gemini usa su nivel por defecto.
const GEMINI_THINKING = Deno.env.get("GEMINI_THINKING") ?? "low";
// Si lo defines, solo ese correo puede usar el chat.
const ALLOWED_EMAIL = (Deno.env.get("ALLOWED_EMAIL") ?? "").trim().toLowerCase();

const MAX_MESSAGES = 20; // últimos mensajes de la conversación que se envían
const MAX_CHARS = 4000; // tope por mensaje

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// Supabase entrega las llaves nuevas como un JSON {"default":"sb_..."}
// y las llaves antiguas como una variable simple. Soportamos ambas.
function firstKey(jsonVar: string, legacyVar: string): string {
  const raw = Deno.env.get(jsonVar);
  if (raw) {
    try {
      const value = Object.values(JSON.parse(raw))[0];
      if (typeof value === "string" && value) return value;
    } catch {
      if (raw.startsWith("sb_")) return raw;
    }
  }
  return Deno.env.get(legacyVar) ?? "";
}

// Verifica la sesión del usuario preguntándole a Supabase Auth.
async function getUser(req: Request) {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const apikey = firstKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey },
  });
  if (!res.ok) return null;
  const user = await res.json();
  if (!user?.id) return null;
  if (ALLOWED_EMAIL && String(user.email ?? "").toLowerCase() !== ALLOWED_EMAIL) {
    return null;
  }
  return user;
}

// Lee una tabla sin suponer nombres de columnas.
// Si la tabla no existe (por ejemplo "precios" antes de la Entrega 3), devuelve null.
// deno-lint-ignore no-explicit-any
async function safeSelect(db: any, table: string, limit: number) {
  let res = await db.from(table).select("*").order("created_at", {
    ascending: false,
  }).limit(limit);
  if (res.error) res = await db.from(table).select("*").limit(limit);
  return res.error ? null : res.data;
}

async function portfolioContext(): Promise<string> {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = firstKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const [compras, alertas, precios] = await Promise.all([
    safeSelect(db, "compras", 300),
    safeSelect(db, "alertas_log", 30),
    safeSelect(db, "precios", 60),
  ]);
  const ctx: Record<string, unknown> = { compras: compras ?? [] };
  if (alertas?.length) ctx.alertas_recientes = alertas;
  if (precios?.length) ctx.precios_recientes = precios;
  return JSON.stringify(ctx);
}

function buildSystem(portfolio: string | null): string {
  const today = new Date().toISOString().slice(0, 10);
  return [
    "Eres un asistente educativo de inversiones dentro de una app personal para seguir un portafolio de acciones.",
    "La persona vive en México y ve su portafolio en USD y en MXN.",
    `Fecha de hoy: ${today}.`,
    "",
    "Reglas:",
    "- Responde en español, claro y sin jerga. Si usas un término técnico, explícalo en una frase.",
    "- Sobre el portafolio, usa SOLO los datos de abajo. Si falta un dato (por ejemplo precios actuales), dilo; no lo inventes.",
    "- Eres educativo: explica conceptos, riesgos y trade-offs. No des órdenes de comprar o vender ni prometas rendimientos. Si te piden decidir, da los factores a considerar y recuerda que no eres asesor financiero.",
    "- Al hablar de resultados en MXN, separa el efecto del precio de las acciones del efecto del tipo de cambio.",
    "- Sé breve (unas 250 palabras) salvo que pidan más detalle.",
    "",
    portfolio
      ? `Datos del portafolio (JSON, los nombres de columnas pueden estar en español):\n${portfolio}`
      : "No se compartieron datos del portafolio en esta conversación.",
  ].join("\n");
}

// Deja la conversación en un formato que ambas APIs aceptan.
function cleanMessages(input: unknown): Msg[] {
  if (!Array.isArray(input)) return [];
  const msgs: Msg[] = [];
  for (const m of input) {
    const role = m?.role === "assistant" ? "assistant" : m?.role === "user" ? "user" : null;
    const content = typeof m?.content === "string" ? m.content.trim() : "";
    if (role && content) msgs.push({ role, content: content.slice(0, MAX_CHARS) });
  }
  const last = msgs.slice(-MAX_MESSAGES);
  while (last.length && last[0].role !== "user") last.shift();
  return last;
}

async function askClaude(system: string, messages: Msg[]): Promise<string> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("Falta el secreto ANTHROPIC_API_KEY en Supabase.");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2026-10-21",
      "content-type": "application/json",
    },
    // Sin temperature/top_p/top_k: los modelos actuales los rechazan.
    // max_tokens incluye el razonamiento interno, por eso es holgado.
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 4096,
      system,
      messages,
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `Claude respondió ${res.status}: ${data?.error?.message ?? "error desconocido"}`,
    );
  }
  if (data?.stop_reason === "refusal") {
    throw new Error("Claude declinó responder esta consulta.");
  }
  // La respuesta puede traer bloques de razonamiento; solo usamos los de texto.
  const text = (data?.content ?? [])
    // deno-lint-ignore no-explicit-any
    .filter((b: any) => b.type === "text")
    // deno-lint-ignore no-explicit-any
    .map((b: any) => b.text)
    .join("\n")
    .trim();
  if (!text) throw new Error("Claude no devolvió texto.");
  return data.stop_reason === "max_tokens"
    ? `${text}\n\n(La respuesta se cortó por longitud.)`
    : text;
}

async function askGemini(system: string, messages: Msg[]): Promise<string> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Falta el secreto GEMINI_API_KEY en Supabase.");

  const call = (withThinking: boolean) =>
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            maxOutputTokens: 8192,
            ...(withThinking ? { thinkingConfig: { thinkingLevel: GEMINI_THINKING } } : {}),
          },
        }),
      },
    );

  let res = await call(Boolean(GEMINI_THINKING));
  // Si el ajuste de razonamiento no es aceptado, reintenta sin él.
  if (res.status === 400 && GEMINI_THINKING) res = await call(false);

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `Gemini respondió ${res.status}: ${data?.error?.message ?? "error desconocido"}`,
    );
  }
  const cand = data?.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    // deno-lint-ignore no-explicit-any
    .filter((p: any) => p.text && !p.thought)
    // deno-lint-ignore no-explicit-any
    .map((p: any) => p.text)
    .join("\n")
    .trim();
  if (!text) {
    const why = data?.promptFeedback?.blockReason ?? cand?.finishReason ?? "sin detalle";
    throw new Error(`Gemini no devolvió texto (${why}).`);
  }
  return text;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const user = await getUser(req);
  if (!user) return json({ error: "No autorizado. Inicia sesión." }, 401);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "El cuerpo debe ser JSON válido." }, 400);
  }

  const provider = body?.provider;
  if (provider !== "claude" && provider !== "gemini") {
    return json({ error: 'provider debe ser "claude" o "gemini".' }, 400);
  }
  const messages = cleanMessages(body?.messages);
  if (!messages.length) {
    return json({ error: "Falta al menos un mensaje del usuario." }, 400);
  }

  try {
    const portfolio = body?.include_portfolio === false ? null : await portfolioContext();
    const system = buildSystem(portfolio);
    const reply = provider === "claude"
      ? await askClaude(system, messages)
      : await askGemini(system, messages);
    return json({
      provider,
      model: provider === "claude" ? CLAUDE_MODEL : GEMINI_MODEL,
      reply,
    });
  } catch (err) {
    console.error(err);
    return json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});
