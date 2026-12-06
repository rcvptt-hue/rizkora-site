// ════════════════════════════════════════════════════════════════
// Rizkora Lab — función "lab" (Supabase Edge Function, Deno)
// ════════════════════════════════════════════════════════════════
// Una sola URL, varias acciones (POST JSON con { action, ... }):
//   register    → guarda nombre, correo, fecha de nacimiento y consentimientos
//   send_otp    → envía un código de 6 dígitos por WhatsApp
//   verify_otp  → valida el código y abre la sesión del recorrido
//   me          → devuelve el perfil y el avance de quien regresa
//   progress    → guarda que abrió / completó una herramienta
//
// Secretos (Supabase → Edge Functions → Secrets). Ver docs/RIZKORA-LAB.md.

import { createClient } from "npm:@supabase/supabase-js@2";

// ── Configuración ────────────────────────────────────────────────
const env = (k: string, d = "") => Deno.env.get(k) ?? d;
const DEV = env("LAB_DEV_MODE") === "true";
const LAB_SECRET = env("LAB_SECRET");
const ALLOWED = env("ALLOWED_ORIGINS", "https://rizkora.com,https://www.rizkora.com")
  .split(",").map((s) => s.trim()).filter(Boolean);
const TURNSTILE_SECRET = env("TURNSTILE_SECRET");
const PROVIDER = env("WHATSAPP_PROVIDER", "meta"); // meta | twilio | consola (solo en LAB_DEV_MODE)

const OTP_TTL_S = 5 * 60;          // vigencia del código
const RESEND_S = 60;               // espera para pedir otro
const OTP_MAX_ATTEMPTS = 5;        // intentos por código
const PENDING_TTL_S = 24 * 3600;   // para terminar el registro
const SESSION_TTL_S = 180 * 24 * 3600;
const LIM = {
  registrosPorIpHora: Number(env("LIM_REGISTROS_IP_HORA", "10")),
  codigosPorUsuarioDia: Number(env("LIM_CODIGOS_USUARIO_DIA", "6")),
  codigosPorTelefonoHora: Number(env("LIM_CODIGOS_TELEFONO_HORA", "4")),
  codigosPorIpHora: Number(env("LIM_CODIGOS_IP_HORA", "15")),
  codigosGlobalDia: Number(env("LIM_CODIGOS_GLOBAL_DIA", "500")), // freno de costo
};

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ── Utilidades ───────────────────────────────────────────────────
const enc = new TextEncoder();
let hmacKey: CryptoKey | null = null;
async function hmac(data: string): Promise<string> {
  if (!hmacKey) {
    hmacKey = await crypto.subtle.importKey("raw", enc.encode(LAB_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  }
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, enc.encode(data)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomCode(): string {
  // Uniforme en 000000–999999 (muestreo por rechazo)
  const limite = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limite);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}
const ahora = () => new Date();
const masSeg = (s: number) => new Date(Date.now() + s * 1000).toISOString();
const haceSeg = (s: number) => new Date(Date.now() - s * 1000).toISOString();

class LabError extends Error {
  constructor(public code: string, public status = 400, public extra: Record<string, unknown> = {}) { super(code); }
}

function cors(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED.includes(origin) ? origin : ALLOWED[0] ?? "";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(origin) },
  });
}
function clientIp(req: Request): string {
  return (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "0.0.0.0").trim();
}
function edad(fecha: string): number {
  const [y, m, d] = fecha.split("-").map(Number);
  const h = ahora();
  let e = h.getUTCFullYear() - y;
  if (h.getUTCMonth() + 1 < m || (h.getUTCMonth() + 1 === m && h.getUTCDate() < d)) e--;
  return e;
}
const primerNombre = (n: string) => n.trim().split(/\s+/)[0].slice(0, 40);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ── Teléfonos ────────────────────────────────────────────────────
// [código de país, longitudes válidas del número nacional]
const PAISES: Record<string, [string, number[]]> = {
  MX: ["52", [10]], US: ["1", [10]], CA: ["1", [10]], ES: ["34", [9]], CO: ["57", [10]],
  AR: ["54", [10]], CL: ["56", [9]], PE: ["51", [9]], GT: ["502", [8]], BZ: ["501", [7]],
  CR: ["506", [8]], EC: ["593", [9]],
};
function normalizarTelefono(pais: string, telefono: string): { e164: string; cc: string } {
  const def = PAISES[pais];
  if (!def) throw new LabError("telefono_invalido");
  const [cc, lens] = def;
  let n = telefono.replace(/\D/g, "");
  if (n.startsWith(cc) && !lens.includes(n.length)) n = n.slice(cc.length); // pegaron el código de país
  if (pais === "MX" && n.length === 11 && n.startsWith("1")) n = n.slice(1); // formato antiguo +52 1
  if (pais === "AR" && n.length === 11 && n.startsWith("9")) n = n.slice(1); // ya traía el 9 de móvil
  if (!lens.includes(n.length)) throw new LabError("telefono_invalido");
  if (pais === "AR") n = "9" + n;                                             // móviles AR en WhatsApp
  const e164 = `+${cc}${n}`;
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) throw new LabError("telefono_invalido");
  return { e164, cc };
}
const enmascarar = (e164: string, cc: string) => `+${cc} ••• ••• ${e164.slice(-4)}`;

// ── Turnstile (anti-bots) ────────────────────────────────────────
async function verificarTurnstile(token: string, ip: string) {
  if (!TURNSTILE_SECRET) {
    if (DEV) return;
    throw new LabError("servicio", 500); // en producción es obligatorio
  }
  if (!token) throw new LabError("captcha");
  const form = new FormData();
  form.append("secret", TURNSTILE_SECRET);
  form.append("response", token);
  form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const d = await r.json().catch(() => ({}));
  if (!d.success) throw new LabError("captcha");
}

// ── Envío por WhatsApp ───────────────────────────────────────────
async function enviarWhatsapp(e164: string, codigo: string): Promise<string | null> {
  if (PROVIDER === "meta") {
    // WhatsApp Cloud API (Meta) con plantilla de categoría AUTENTICACIÓN y botón "Copiar código"
    const version = env("WHATSAPP_GRAPH_VERSION", "v23.0");
    const r = await fetch(`https://graph.facebook.com/${version}/${env("WHATSAPP_PHONE_NUMBER_ID")}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: e164.replace("+", ""),
        type: "template",
        template: {
          name: env("WHATSAPP_TEMPLATE_NAME", "rizkora_lab_codigo"),
          language: { code: env("WHATSAPP_TEMPLATE_LANG", "es_MX") },
          components: [
            { type: "body", parameters: [{ type: "text", text: codigo }] },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: codigo }] },
          ],
        },
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.error("meta_whatsapp_error", r.status, JSON.stringify(d?.error ?? d)); throw new LabError("envio_fallido", 502); }
    return d?.messages?.[0]?.id ?? null;
  }

  if (PROVIDER === "twilio") {
    // Twilio + plantilla de contenido aprobada por WhatsApp con la variable {{1}}
    const sid = env("TWILIO_ACCOUNT_SID");
    const body = new URLSearchParams({
      From: env("TWILIO_WHATSAPP_FROM"), // p. ej. whatsapp:+529991234567
      To: `whatsapp:${e164}`,
      ContentSid: env("TWILIO_CONTENT_SID"),
      ContentVariables: JSON.stringify({ "1": codigo }),
    });
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: "Basic " + btoa(`${sid}:${env("TWILIO_AUTH_TOKEN")}`), "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.error("twilio_error", r.status, d?.code, d?.message); throw new LabError("envio_fallido", 502); }
    return d?.sid ?? null;
  }

  if (PROVIDER === "consola" && DEV) {
    console.log(`[LAB_DEV_MODE] Código para …${e164.slice(-4)}: ${codigo}`);
    return "dev";
  }
  throw new LabError("servicio", 500);
}

// ── Acceso a datos ───────────────────────────────────────────────
async function usuarioPendiente(token: unknown) {
  if (typeof token !== "string" || token.length < 20) throw new LabError("token_invalido", 401);
  const { data, error } = await db.from("lab_users")
    .select("id, nombre, fecha_nacimiento, pending_expires_at")
    .eq("pending_token_hash", await hmac("p:" + token)).eq("estado", "pendiente").maybeSingle();
  if (error) throw error;
  if (!data || new Date(data.pending_expires_at) < ahora()) throw new LabError("token_invalido", 401);
  return data;
}
async function usuarioSesion(token: unknown) {
  if (typeof token !== "string" || token.length < 20) throw new LabError("sesion_invalida", 401);
  const { data, error } = await db.from("lab_users")
    .select("id, nombre, fecha_nacimiento, session_expires_at")
    .eq("session_token_hash", await hmac("s:" + token)).eq("estado", "verificado").maybeSingle();
  if (error) throw error;
  if (!data || new Date(data.session_expires_at) < ahora()) throw new LabError("sesion_invalida", 401);
  return data;
}
async function contar(tabla: string, filtros: (q: any) => any): Promise<number> {
  const { count, error } = await filtros(db.from(tabla).select("*", { count: "exact", head: true }));
  if (error) throw error;
  return count ?? 0;
}
async function perfil(u: { id: string; nombre: string; fecha_nacimiento: string }) {
  const { data, error } = await db.from("lab_progress").select("herramienta, abierta_at, completada_at").eq("user_id", u.id);
  if (error) throw error;
  const progreso: Record<string, unknown> = {};
  for (const p of data ?? []) progreso[p.herramienta] = { abierta_at: p.abierta_at, completada_at: p.completada_at };
  return { nombre: primerNombre(u.nombre), edad: edad(u.fecha_nacimiento), progreso };
}

// ── Acciones ─────────────────────────────────────────────────────
async function register(b: Record<string, unknown>, ip: string, ipHash: string, ua: string) {
  // Campo trampa: si un bot lo llena, respondemos como si nada y no guardamos
  if (str(b.empresa, 200)) return { ok: true, pending_token: randomToken(), nombre: "", expires_in: PENDING_TTL_S };

  const nombre = str(b.nombre, 120).replace(/\s+/g, " ");
  const email = str(b.email, 254).toLowerCase();
  const fecha = str(b.fecha_nacimiento, 10);
  if (nombre.length < 2 || /[<>{}]/.test(nombre)) throw new LabError("nombre_invalido");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new LabError("email_invalido");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha + "T00:00:00Z"))) throw new LabError("fecha_invalida");
  const e = edad(fecha);
  if (e > 110 || e < 0) throw new LabError("fecha_invalida");
  if (e < 18) throw new LabError("menor_de_edad");
  if (b.acepta_privacidad !== true) throw new LabError("privacidad_requerida");

  await verificarTurnstile(str(b.turnstile_token, 2048), ip);

  if (await contar("lab_users", (q) => q.eq("ip_hash", ipHash).gte("created_at", haceSeg(3600))) >= LIM.registrosPorIpHora) {
    throw new LabError("limite", 429);
  }

  const origen: Record<string, string> = {};
  if (b.origen && typeof b.origen === "object") {
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "referrer"]) {
      const v = str((b.origen as Record<string, unknown>)[k], 80);
      if (v) origen[k] = v;
    }
  }

  const token = randomToken();
  const { data: u, error } = await db.from("lab_users").insert({
    nombre, email, fecha_nacimiento: fecha, origen, ip_hash: ipHash,
    pending_token_hash: await hmac("p:" + token), pending_expires_at: masSeg(PENDING_TTL_S),
  }).select("id").single();
  if (error) throw error;

  const version = str(b.aviso_version, 40) || "sin-version";
  const { error: ce } = await db.from("lab_consents").insert([
    { user_id: u.id, tipo: "aviso_privacidad", otorgado: true, aviso_version: version, ip_hash: ipHash, user_agent: ua },
    { user_id: u.id, tipo: "comunicaciones_comerciales", otorgado: b.acepta_comunicaciones === true, aviso_version: version, ip_hash: ipHash, user_agent: ua },
  ]);
  if (ce) throw ce;

  return { ok: true, pending_token: token, nombre: primerNombre(nombre), expires_in: PENDING_TTL_S };
}

async function sendOtp(b: Record<string, unknown>, ipHash: string) {
  const u = await usuarioPendiente(b.pending_token);
  const { e164, cc } = normalizarTelefono(str(b.pais, 2).toUpperCase(), str(b.telefono, 20));

  // Espera mínima entre códigos
  const { data: ultimo } = await db.from("lab_otp").select("created_at")
    .eq("user_id", u.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (ultimo) {
    const falta = RESEND_S - Math.floor((Date.now() - new Date(ultimo.created_at).getTime()) / 1000);
    if (falta > 0) throw new LabError("espera", 429, { retry_after: falta });
  }
  // Límites contra abuso y costo
  if (await contar("lab_otp", (q) => q.eq("user_id", u.id).gte("created_at", haceSeg(86400))) >= LIM.codigosPorUsuarioDia) throw new LabError("demasiados_envios", 429);
  if (await contar("lab_otp", (q) => q.eq("phone_e164", e164).gte("created_at", haceSeg(3600))) >= LIM.codigosPorTelefonoHora) throw new LabError("demasiados_envios", 429);
  if (await contar("lab_otp", (q) => q.eq("ip_hash", ipHash).gte("created_at", haceSeg(3600))) >= LIM.codigosPorIpHora) throw new LabError("limite", 429);
  if (await contar("lab_otp", (q) => q.gte("created_at", haceSeg(86400))) >= LIM.codigosGlobalDia) {
    console.error("lab_limite_global_alcanzado");
    throw new LabError("servicio", 503);
  }

  // Un solo código vigente por persona
  await db.from("lab_otp").update({ invalidated_at: ahora().toISOString() })
    .eq("user_id", u.id).is("consumed_at", null).is("invalidated_at", null);

  const id = crypto.randomUUID();
  const codigo = randomCode();
  const { error } = await db.from("lab_otp").insert({
    id, user_id: u.id, phone_e164: e164, code_hash: await hmac(`o:${id}:${codigo}`),
    expires_at: masSeg(OTP_TTL_S), max_attempts: OTP_MAX_ATTEMPTS, ip_hash: ipHash,
  });
  if (error) throw error;

  try {
    const msgId = await enviarWhatsapp(e164, codigo);
    if (msgId) await db.from("lab_otp").update({ provider_msg_id: msgId }).eq("id", id);
  } catch (err) {
    await db.from("lab_otp").update({ invalidated_at: ahora().toISOString() }).eq("id", id);
    throw err;
  }
  return { ok: true, phone_masked: enmascarar(e164, cc), expires_in: OTP_TTL_S, resend_in: RESEND_S };
}

async function verifyOtp(b: Record<string, unknown>) {
  const u = await usuarioPendiente(b.pending_token);
  const codigo = str(b.codigo, 10);
  if (!/^\d{6}$/.test(codigo)) throw new LabError("codigo_invalido");

  const { data: otp, error } = await db.from("lab_otp").select("id, phone_e164, expires_at")
    .eq("user_id", u.id).is("consumed_at", null).is("invalidated_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!otp) throw new LabError("sin_codigo");
  if (new Date(otp.expires_at) < ahora()) throw new LabError("codigo_expirado");

  const { data: intento, error: ie } = await db.rpc("lab_otp_intento", { p_otp_id: otp.id });
  if (ie) throw ie;
  const fila = Array.isArray(intento) ? intento[0] : intento;
  if (!fila) throw new LabError("demasiados_intentos", 429);
  if (!safeEqual(await hmac(`o:${otp.id}:${codigo}`), fila.code_hash)) {
    if (fila.attempts >= fila.max_attempts) throw new LabError("demasiados_intentos", 429);
    throw new LabError("codigo_invalido", 400, { intentos_restantes: fila.max_attempts - fila.attempts });
  }

  // Marca el código como usado (solo una vez)
  const { data: usado } = await db.from("lab_otp").update({ consumed_at: ahora().toISOString() })
    .eq("id", otp.id).is("consumed_at", null).select("id");
  if (!usado?.length) throw new LabError("sin_codigo");

  const session = randomToken();
  const sessionHash = await hmac("s:" + session);

  // ¿Ese WhatsApp ya tenía un recorrido? Entonces reconectamos, sin duplicar.
  const reconectar = async () => {
    const { data: previo, error: pe } = await db.from("lab_users").select("id, nombre, fecha_nacimiento")
      .eq("phone_e164", otp.phone_e164).not("phone_verified_at", "is", null).neq("id", u.id).maybeSingle();
    if (pe) throw pe;
    if (!previo) return null;
    // Conservamos los consentimientos que acaba de otorgar (bitácora) en el registro original
    await db.from("lab_consents").update({ user_id: previo.id }).eq("user_id", u.id);
    await db.from("lab_users").update({
      session_token_hash: sessionHash, session_expires_at: masSeg(SESSION_TTL_S), last_seen_at: ahora().toISOString(),
    }).eq("id", previo.id);
    await db.from("lab_users").delete().eq("id", u.id);
    return previo;
  };

  const previo = await reconectar();
  if (previo) return { ok: true, session_token: session, reconectado: true, perfil: await perfil(previo) };

  const { error: ue } = await db.from("lab_users").update({
    estado: "verificado", phone_e164: otp.phone_e164, phone_verified_at: ahora().toISOString(),
    pending_token_hash: null, pending_expires_at: null,
    session_token_hash: sessionHash, session_expires_at: masSeg(SESSION_TTL_S), last_seen_at: ahora().toISOString(),
  }).eq("id", u.id);
  if (ue) {
    if ((ue as { code?: string }).code === "23505") { // carrera: otro registro verificó el mismo número
      const p2 = await reconectar();
      if (p2) return { ok: true, session_token: session, reconectado: true, perfil: await perfil(p2) };
    }
    throw ue;
  }
  return { ok: true, session_token: session, reconectado: false, perfil: await perfil(u) };
}

async function me(b: Record<string, unknown>) {
  const u = await usuarioSesion(b.session_token);
  // Sesión deslizante: cada visita renueva la vigencia
  await db.from("lab_users").update({ last_seen_at: ahora().toISOString(), session_expires_at: masSeg(SESSION_TTL_S) }).eq("id", u.id);
  return { ok: true, perfil: await perfil(u) };
}

async function progress(b: Record<string, unknown>) {
  const u = await usuarioSesion(b.session_token);
  const herramienta = str(b.herramienta, 60);
  const evento = str(b.evento, 20);
  if (!/^[a-z0-9-]{2,60}$/.test(herramienta) || !["abierta", "completada", "pendiente"].includes(evento)) {
    throw new LabError("datos_invalidos");
  }
  const { error } = await db.rpc("lab_registrar_progreso", { p_user: u.id, p_herramienta: herramienta, p_evento: evento });
  if (error) throw error;
  return { ok: true };
}

// ── Servidor ─────────────────────────────────────────────────────
Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ ok: false, error: "datos_invalidos" }, 405, origin);
  if (origin && !ALLOWED.includes(origin)) return json({ ok: false, error: "origen" }, 403, origin);
  if (!LAB_SECRET || LAB_SECRET.length < 32) {
    console.error("LAB_SECRET no configurado o demasiado corto");
    return json({ ok: false, error: "servicio" }, 500, origin);
  }

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 8_000) throw new Error("grande");
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "datos_invalidos" }, 400, origin);
  }

  const ip = clientIp(req);
  const ipHash = await hmac("ip:" + ip);
  const ua = (req.headers.get("user-agent") ?? "").slice(0, 300);

  try {
    let out: unknown;
    switch (body.action) {
      case "register": out = await register(body, ip, ipHash, ua); break;
      case "send_otp": out = await sendOtp(body, ipHash); break;
      case "verify_otp": out = await verifyOtp(body); break;
      case "me": out = await me(body); break;
      case "progress": out = await progress(body); break;
      default: throw new LabError("datos_invalidos");
    }
    return json(out, 200, origin);
  } catch (err) {
    if (err instanceof LabError) return json({ ok: false, error: err.code, ...err.extra }, err.status, origin);
    console.error("lab_error", body.action, err instanceof Error ? err.message : JSON.stringify(err));
    return json({ ok: false, error: "servicio" }, 500, origin);
  }
});
