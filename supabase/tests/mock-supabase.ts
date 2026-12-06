// Mock mínimo del query builder de supabase-js, en memoria, para probar la función.
type Row = Record<string, any>;
export const tables: Record<string, Row[]> = { lab_users: [], lab_consents: [], lab_otp: [], lab_progress: [] };
let seq = 1;
const now = () => new Date().toISOString();
function uniqueCheck(t: string) {
  if (t !== "lab_users") return null;
  const seen = new Set();
  for (const r of tables.lab_users) if (r.phone_verified_at) { if (seen.has(r.phone_e164)) return { code: "23505", message: "dup" }; seen.add(r.phone_e164); }
  return null;
}
class Q {
  filters: ((r: Row) => boolean)[] = []; op = "select"; payload: any; cols = "*"; head = false; countMode = false;
  ord: [string, boolean] | null = null; lim: number | null = null; ret = false; sg = 0;
  constructor(public t: string) {}
  select(c = "*", o: any = {}) { if (this.op === "select") this.cols = c; else this.ret = true; if (o.head) this.head = true; if (o.count) this.countMode = true; return this; }
  insert(p: any) { this.op = "insert"; this.payload = p; return this; }
  update(p: any) { this.op = "update"; this.payload = p; return this; }
  delete() { this.op = "delete"; return this; }
  eq(k: string, v: any) { this.filters.push((r) => r[k] === v); return this; }
  neq(k: string, v: any) { this.filters.push((r) => r[k] !== v); return this; }
  is(k: string, v: any) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  not(k: string, _op: string, _v: any) { this.filters.push((r) => r[k] != null); return this; }
  gte(k: string, v: any) { this.filters.push((r) => r[k] >= v); return this; }
  order(k: string, o: any) { this.ord = [k, o?.ascending !== false]; return this; }
  limit(n: number) { this.lim = n; return this; }
  maybeSingle() { this.sg = 1; return this; }
  single() { this.sg = 2; return this; }
  then(res: any, rej: any) { return Promise.resolve(this.exec()).then(res, rej); }
  exec() {
    const T = tables[this.t];
    if (this.op === "insert") {
      const rows = [].concat(this.payload).map((p: any) => ({ id: this.t === "lab_consents" ? seq++ : crypto.randomUUID(), created_at: now(), attempts: 0, ...(this.t === 'lab_users' ? { estado: 'pendiente', phone_verified_at: null, phone_e164: null } : {}), ...(this.t === 'lab_otp' ? { consumed_at: null, invalidated_at: null } : {}), ...p }));
      T.push(...rows);
      const e = uniqueCheck(this.t); if (e) { rows.forEach((r) => T.splice(T.indexOf(r), 1)); return { data: null, error: e }; }
      return { data: this.sg ? rows[0] : rows, error: null };
    }
    let rows = T.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "update") {
      const backup = rows.map((r) => ({ ...r }));
      rows.forEach((r) => Object.assign(r, this.payload));
      const e = uniqueCheck(this.t); if (e) { rows.forEach((r, i) => { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, backup[i]); }); return { data: null, error: e }; }
      return { data: this.ret ? rows : null, error: null };
    }
    if (this.op === "delete") { rows.forEach((r) => T.splice(T.indexOf(r), 1)); if (this.t === "lab_users") for (const t of ["lab_otp","lab_consents","lab_progress"]) tables[t] = tables[t].filter(x => !rows.some(r => r.id === x.user_id)); return { data: null, error: null }; }
    if (this.ord) { const [k, asc] = this.ord; rows = [...rows].sort((a, b) => (a[k] < b[k] ? -1 : 1) * (asc ? 1 : -1)); }
    if (this.lim != null) rows = rows.slice(0, this.lim);
    if (this.countMode && this.head) return { count: rows.length, data: null, error: null };
    if (this.sg) { if (rows.length > 1) return { data: null, error: { message: "multiple" } }; return { data: rows[0] ?? null, error: null }; }
    return { data: rows, error: null };
  }
}
export function createClient() {
  return {
    from: (t: string) => new Q(t),
    rpc: async (fn: string, a: any) => {
      if (fn === "lab_otp_intento") {
        const o = tables.lab_otp.find((r) => r.id === a.p_otp_id && !r.consumed_at && !r.invalidated_at && r.attempts < r.max_attempts);
        if (!o) return { data: [], error: null };
        o.attempts++; return { data: [{ code_hash: o.code_hash, attempts: o.attempts, max_attempts: o.max_attempts, expires_at: o.expires_at }], error: null };
      }
      if (fn === "lab_registrar_progreso") {
        let p = tables.lab_progress.find((r) => r.user_id === a.p_user && r.herramienta === a.p_herramienta);
        if (!p && a.p_evento !== "pendiente") { p = { user_id: a.p_user, herramienta: a.p_herramienta, veces_abierta: 0, abierta_at: null, completada_at: null }; tables.lab_progress.push(p); }
        if (a.p_evento === "abierta") { p!.abierta_at = now(); p!.veces_abierta++; }
        if (a.p_evento === "completada") p!.completada_at ??= now();
        if (a.p_evento === "pendiente" && p) p.completada_at = null;
        return { data: null, error: null };
      }
      return { data: null, error: { message: "rpc?" } };
    },
  };
}
