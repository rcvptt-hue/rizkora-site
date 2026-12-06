/*
 * Rizkora Lab — configuración pública del frontend
 * ────────────────────────────────────────────────
 * Aquí NO van secretos. Solo valores que es seguro publicar.
 *
 * apiUrl            URL de la función "lab" en Supabase, p. ej.
 *                   https://xxxxxxxx.supabase.co/functions/v1/lab
 *                   Mientras esté vacía, las herramientas funcionan normal y el
 *                   recorrido personalizado se muestra como "muy pronto".
 * turnstileSiteKey  Site key pública de Cloudflare Turnstile (protección anti-bots).
 * avisoVersion      Versión del aviso de privacidad vigente; se guarda con cada consentimiento.
 */
window.RIZKORA_LAB_CONFIG = {
  apiUrl: "",
  turnstileSiteKey: "",
  avisoVersion: "2026-12-05"
};
