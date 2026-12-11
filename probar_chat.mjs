// Prueba la función "chat" desde la terminal (sin interfaz).
// Requiere Node 18 o superior (node -v).
//
// Uso:
//   node probar_chat.mjs claude "¿Cómo va mi portafolio?"
//   node probar_chat.mjs gemini "Explícame qué es el efecto cambiario"
//
// No guardes tu contraseña en este archivo: se pide al ejecutar.
import readline from "node:readline/promises";

// 1) Edita estas dos líneas (Supabase > Project Settings > API Keys).
//    La publishable key (sb_publishable_...) es pública por diseño.
const SUPABASE_URL = "https://dxtldduivegliyjqbymn.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_JaF2WILIOmqdlAEzHrsnXA_7QcYn6Uf";

const [provider = "claude", ...rest] = process.argv.slice(2);
const pregunta = rest.join(" ") || "Resume mi portafolio en tres frases.";

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const email = (await rl.question("Correo de Supabase: ")).trim();
const password = (await rl.question("Contraseña: ")).trim();
rl.close();

// 2) Iniciar sesión para obtener un token de usuario.
const login = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
const sesion = await login.json();
if (!login.ok) {
  console.error("No se pudo iniciar sesión:", sesion.error_description ?? sesion.msg ?? sesion);
  process.exit(1);
}

// 3) Llamar a la Edge Function.
console.log(`\nPreguntando a ${provider}...\n`);
const res = await fetch(`${SUPABASE_URL}/functions/v1/chat`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${sesion.access_token}`,
    apikey: SUPABASE_PUBLISHABLE_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    provider,
    messages: [{ role: "user", content: pregunta }],
  }),
});
const data = await res.json().catch(() => ({}));

if (!res.ok) {
  console.error(`Error ${res.status}:`, data.error ?? data);
  process.exit(1);
}
console.log(`[${data.model}]\n`);
console.log(data.reply);
