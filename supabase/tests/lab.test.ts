// Ejecutar: cd supabase/tests && deno run --allow-env --allow-read --allow-net --import-map=import_map.json lab.test.ts
// Pruebas del flujo completo contra el mock en memoria
Deno.env.set("LAB_DEV_MODE", "true");
Deno.env.set("LAB_SECRET", "x".repeat(40));
Deno.env.set("WHATSAPP_PROVIDER", "consola");
Deno.env.set("SUPABASE_URL", "http://mock");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "mock");
let handler: (r: Request) => Promise<Response>;
(Deno as any).serve = (h: any) => { handler = h; };
const logs: string[] = [];
const origLog = console.log; console.log = (...a: any[]) => { logs.push(a.join(" ")); };
const { tables } = await import("./mock-supabase.ts");
await import("../functions/lab/index.ts");

const ORIGIN = "https://rizkora.com";
async function call(body: any, ip = "1.1.1.1", origin = ORIGIN) {
  const r = await handler(new Request("http://x/lab", { method: "POST", headers: { origin, "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()), cors: r.headers.get("access-control-allow-origin") };
}
const lastCode = () => { const l = logs.filter((x) => x.includes("[LAB_DEV_MODE]")).pop()!; return l.slice(-6); };
let pass = 0, fail = 0;
function ok(c: boolean, msg: string) { if (c) pass++; else { fail++; origLog("FAIL:", msg); } }
const backdateOtps = () => tables.lab_otp.forEach((o: any) => { o.created_at = new Date(Date.now() - 61000).toISOString(); });

const base = { action: "register", nombre: "Ana Pérez", email: "Ana@Correo.com", fecha_nacimiento: "1985-05-10", acepta_privacidad: true, acepta_comunicaciones: false, aviso_version: "2026-12-05" };

// Validaciones de registro
ok((await call({ ...base, acepta_privacidad: false })).error === "privacidad_requerida", "privacidad requerida");
ok((await call({ ...base, fecha_nacimiento: "2015-01-01" })).error === "menor_de_edad", "menor de edad");
ok((await call({ ...base, email: "malo" })).error === "email_invalido", "email inválido");
ok((await call({ ...base }, "1.1.1.1", "https://evil.com")).status === 403, "origen no permitido");
const hp = await call({ ...base, empresa: "bot" });
ok(hp.ok && tables.lab_users.length === 0, "honeypot no guarda");

// Registro correcto
const r1 = await call(base);
ok(r1.ok && r1.nombre === "Ana" && r1.pending_token, "registro ok");
ok(tables.lab_users[0].email === "ana@correo.com" && !JSON.stringify(tables.lab_users).includes(r1.pending_token), "email normalizado, token no en claro");
ok(tables.lab_consents.length === 2 && tables.lab_consents.find((c: any) => c.tipo === "comunicaciones_comerciales").otorgado === false, "consentimientos guardados por separado");

// Teléfono inválido
ok((await call({ action: "send_otp", pending_token: r1.pending_token, pais: "MX", telefono: "12345" })).error === "telefono_invalido", "teléfono inválido");
ok((await call({ action: "send_otp", pending_token: "x".repeat(43), pais: "MX", telefono: "9991234567" })).error === "token_invalido", "token falso");

// Envío de código
const s1 = await call({ action: "send_otp", pending_token: r1.pending_token, pais: "MX", telefono: "999 123 4567" });
ok(s1.ok && s1.phone_masked === "+52 ••• ••• 4567" && s1.resend_in === 60 && s1.expires_in === 300, "envío ok " + JSON.stringify(s1));
ok(!JSON.stringify(s1).match(/\d{6}/), "el código no viaja al frontend");
ok(tables.lab_otp[0].phone_e164 === "+529991234567" && !tables.lab_otp[0].code_hash.includes(lastCode()), "otp guardado con hash");
const c1 = lastCode();

// Reenvío antes de 60 s
const s2 = await call({ action: "send_otp", pending_token: r1.pending_token, pais: "MX", telefono: "9991234567" });
ok(s2.status === 429 && s2.error === "espera" && s2.retry_after > 0, "espera de 60 s");

// Código incorrecto y límite de intentos
const bad = c1 === "000000" ? "111111" : "000000";
const v1 = await call({ action: "verify_otp", pending_token: r1.pending_token, codigo: bad });
ok(v1.error === "codigo_invalido" && v1.intentos_restantes === 4, "código incorrecto");

// Nuevo código invalida el anterior
backdateOtps();
const s3 = await call({ action: "send_otp", pending_token: r1.pending_token, pais: "MX", telefono: "9991234567" });
const c2 = lastCode();
ok(s3.ok, "reenvío después de 60 s");
if (c1 !== c2) ok((await call({ action: "verify_otp", pending_token: r1.pending_token, codigo: c1 })).error === "codigo_invalido", "código viejo ya no sirve");

// Código expirado
tables.lab_otp.forEach((o: any) => { if (!o.invalidated_at) o.expires_at = new Date(Date.now() - 1000).toISOString(); });
ok((await call({ action: "verify_otp", pending_token: r1.pending_token, codigo: c2 })).error === "codigo_expirado", "código expirado");

// Nuevo código y verificación correcta
backdateOtps();
await call({ action: "send_otp", pending_token: r1.pending_token, pais: "MX", telefono: "9991234567" });
const c3 = lastCode();
const v2 = await call({ action: "verify_otp", pending_token: r1.pending_token, codigo: c3 });
ok(v2.ok && v2.session_token && v2.reconectado === false && v2.perfil.nombre === "Ana" && v2.perfil.edad >= 40, "verificación ok " + JSON.stringify(v2));
ok(tables.lab_users[0].estado === "verificado" && !tables.lab_users[0].pending_token_hash, "usuario verificado");
ok((await call({ action: "verify_otp", pending_token: r1.pending_token, codigo: c3 })).error === "token_invalido", "no se puede reutilizar");

// Sesión y progreso
const m1 = await call({ action: "me", session_token: v2.session_token });
ok(m1.ok && m1.perfil.nombre === "Ana", "me ok");
ok((await call({ action: "progress", session_token: v2.session_token, herramienta: "buro-credito", evento: "completada" })).ok, "progreso");
ok((await call({ action: "progress", session_token: v2.session_token, herramienta: "BAD tool", evento: "completada" })).error === "datos_invalidos", "progreso valida herramienta");
const m2 = await call({ action: "me", session_token: v2.session_token });
ok(m2.perfil.progreso["buro-credito"].completada_at, "progreso persistido");
ok((await call({ action: "me", session_token: "y".repeat(43) })).error === "sesion_invalida", "sesión inválida");

// Mismo WhatsApp desde otro registro → reconexión, sin duplicado
const r2 = await call({ ...base, nombre: "Ana P", email: "otra@correo.com" }, "2.2.2.2");
await call({ action: "send_otp", pending_token: r2.pending_token, pais: "MX", telefono: "52 9991234567" }, "2.2.2.2");
const v3 = await call({ action: "verify_otp", pending_token: r2.pending_token, codigo: lastCode() }, "2.2.2.2");
ok(v3.ok && v3.reconectado === true && v3.perfil.progreso["buro-credito"], "reconexión conserva avance");
ok(tables.lab_users.length === 1, "sin registros duplicados: " + tables.lab_users.length);
ok(tables.lab_consents.length === 4 && tables.lab_consents.every((c: any) => c.user_id === tables.lab_users[0].id), "consentimientos movidos al registro original");
ok((await call({ action: "me", session_token: v2.session_token })).error === "sesion_invalida", "sesión anterior reemplazada");

// Intentos agotados
const r3 = await call({ ...base, email: "c@c.com" }, "3.3.3.3");
await call({ action: "send_otp", pending_token: r3.pending_token, pais: "US", telefono: "3055551234" }, "3.3.3.3");
const good = lastCode(); const wrong = good === "123456" ? "654321" : "123456";
let last: any;
for (let i = 0; i < 5; i++) last = await call({ action: "verify_otp", pending_token: r3.pending_token, codigo: wrong }, "3.3.3.3");
ok(last.error === "demasiados_intentos", "quinto intento bloquea: " + last.error);
ok((await call({ action: "verify_otp", pending_token: r3.pending_token, codigo: good }, "3.3.3.3")).error === "demasiados_intentos", "ni el correcto pasa tras agotar intentos");

// Límite por teléfono (4 por hora)
for (let i = 0; i < 3; i++) { backdateOtps(); await call({ action: "send_otp", pending_token: r3.pending_token, pais: "US", telefono: "3055551234" }, "3.3.3.3"); }
tables.lab_otp.forEach((o: any) => { o.created_at = new Date(Date.now() - 120000).toISOString(); });
const lim = await call({ action: "send_otp", pending_token: r3.pending_token, pais: "US", telefono: "3055551234" }, "3.3.3.3");
ok(lim.status === 429 && lim.error === "demasiados_envios", "límite por teléfono: " + JSON.stringify(lim));

// Límite de registros por IP
for (let i = 0; i < 12; i++) last = await call({ ...base, email: `z${i}@z.com` }, "9.9.9.9");
ok(last.status === 429 && last.error === "limite", "límite de registros por IP");

// Argentina agrega 9
const r4 = await call({ ...base, email: "ar@ar.com" }, "4.4.4.4");
await call({ action: "send_otp", pending_token: r4.pending_token, pais: "AR", telefono: "1123456789" }, "4.4.4.4");
ok(tables.lab_otp.some((o: any) => o.phone_e164 === "+5491123456789"), "formato AR");

origLog(`\n${pass} pruebas OK, ${fail} fallidas`);
if (fail) Deno.exit(1);
