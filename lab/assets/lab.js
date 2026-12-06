/*
 * Rizkora Lab — lógica del frontend
 * Renderiza el catálogo (lab-catalogo.js) y maneja el recorrido:
 * registro → WhatsApp → código OTP → panel de avance.
 * Ningún código, secreto ni credencial vive aquí: todo se valida en el servidor.
 */
(() => {
  'use strict';

  const CFG = window.RIZKORA_LAB_CONFIG || {};
  const CAT = window.RIZKORA_LAB_CATALOGO || { modulos: [] };
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  const LS_SESSION = 'rzkLab.session';
  const LS_PENDING = 'rzkLab.pending';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* modo privado */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* nada */ } }
  };

  const moduloActivo = CAT.modulos.find(m => m.estado === 'activo') || null;
  const herramientas = moduloActivo ? moduloActivo.herramientas : [];

  /* ─────────────── Render del catálogo ─────────────── */
  function el(tag, attrs = {}, children = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(children)) if (c) n.append(c);
    return n;
  }

  function renderModulos() {
    const nav = $('#labModuleNav');
    CAT.modulos.forEach(m => {
      const li = el('li');
      if (m.estado === 'activo') {
        li.append(el('a', { href: '#herramientas', 'aria-current': 'true', text: m.nombre }));
      } else {
        li.append(el('span', { 'aria-disabled': 'true' }, [m.nombre + ' ', el('small', { text: 'Próximamente' })]));
      }
      nav.append(li);
    });

    if (moduloActivo) {
      $('#labModuleName').textContent = moduloActivo.nombre;
      $('#labModuleTitle').textContent = moduloActivo.titulo;
      $('#labModuleIntro').textContent = moduloActivo.intro;
    }

    const roadmap = $('#labRoadmap');
    CAT.modulos.filter(m => m.estado !== 'activo').forEach(m => {
      roadmap.append(el('div', { class: 'offer' }, [
        el('h3', {}, [m.nombre]),
        el('span', { class: 'lab-soon', text: 'Próximamente' }),
        el('ul', {}, (m.temas || []).map(t => el('li', { text: t })))
      ]));
    });
  }

  function renderTarjetas() {
    const grid = $('#labCards');
    grid.textContent = '';
    herramientas.forEach(h => {
      const externa = h.tipo !== 'interna';
      const cta = el('a', {
        class: 'lab-cta',
        href: h.url,
        target: externa ? '_blank' : null,
        rel: externa ? 'noopener noreferrer' : null,
        'data-tool': h.id,
        'aria-label': externa ? `${h.boton} (se abre el sitio oficial de ${h.institucion} en una pestaña nueva)` : h.boton
      }, [h.boton, externa ? el('i', { class: 'fas fa-arrow-up-right-from-square', 'aria-hidden': 'true' }) : null]);

      grid.append(el('article', { class: `lab-card c-${h.color || 'teal'}`, id: `h-${h.id}` }, [
        el('div', { class: 'lab-card-top' }, [
          el('div', { class: 'lab-icon', 'aria-hidden': 'true' }, [el('i', { class: h.icono })]),
          externa ? el('span', { class: 'lab-inst', text: h.institucion }) : null
        ]),
        el('h3', { text: h.titulo }),
        el('p', { text: h.texto }),
        h.tip ? el('p', { class: 'lab-tip' }, [el('i', { class: 'fas fa-lightbulb', 'aria-hidden': 'true' }), h.tip]) : null,
        cta,
        externa ? el('p', { class: 'lab-ext' }, [el('i', { class: 'fas fa-arrow-up-right-from-square', 'aria-hidden': 'true' }), 'Sitio oficial · se abre en otra pestaña']) : null
      ]));
    });

    grid.addEventListener('click', e => {
      const a = e.target.closest('a[data-tool]');
      if (a) registrarProgreso(a.dataset.tool, 'abierta');
    });
  }

  /* ─────────────── API ─────────────── */
  const ERRORES = {
    datos_invalidos: 'Revisa los datos marcados e inténtalo de nuevo.',
    nombre_invalido: 'Escribe tu nombre (al menos 2 letras).',
    email_invalido: 'Revisa tu correo electrónico.',
    fecha_invalida: 'Revisa tu fecha de nacimiento.',
    menor_de_edad: 'Rizkora Lab es para personas mayores de 18 años.',
    privacidad_requerida: 'Para continuar necesitamos que aceptes el aviso de privacidad.',
    captcha: 'No pudimos confirmar que eres una persona. Vuelve a intentarlo.',
    telefono_invalido: 'Revisa tu número. Para México son 10 dígitos.',
    espera: 'Espera un momento antes de pedir otro código.',
    demasiados_envios: 'Pediste muchos códigos. Intenta más tarde o escríbenos por WhatsApp.',
    envio_fallido: 'No pudimos enviar el mensaje a ese número. Verifica que tenga WhatsApp activo.',
    codigo_invalido: 'El código no coincide. Revisa el mensaje e inténtalo de nuevo.',
    codigo_expirado: 'El código venció. Pide uno nuevo.',
    sin_codigo: 'No hay un código activo. Pide uno nuevo.',
    demasiados_intentos: 'Demasiados intentos con este código. Pide uno nuevo.',
    token_invalido: 'Tu sesión de registro venció. Vuelve a capturar tus datos.',
    sesion_invalida: 'Tu sesión terminó. Vuelve a registrarte para retomar tu recorrido.',
    limite: 'Hay muchas solicitudes desde tu conexión. Intenta más tarde.',
    servicio: 'Algo falló de nuestro lado. Intenta de nuevo en unos minutos.',
    red: 'No hay conexión. Revisa tu internet e inténtalo de nuevo.'
  };

  async function api(action, payload) {
    let res;
    try {
      res = await fetch(CFG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload })
      });
    } catch {
      throw { code: 'red' };
    }
    let data = {};
    try { data = await res.json(); } catch { /* respuesta vacía */ }
    if (!res.ok || !data.ok) throw { code: data.error || 'servicio', retry_after: data.retry_after, status: res.status };
    return data;
  }

  /* ─────────────── Turnstile (anti-bots) ─────────────── */
  let tsWidget = null, tsToken = '';
  function cargarTurnstile() {
    if (!CFG.turnstileSiteKey) return;
    if (window.turnstile) { renderTurnstile(); return; }
    if ($('#tsScript')) return;
    const s = el('script', { id: 'tsScript', src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=rzkTsReady', async: '', defer: '' });
    window.rzkTsReady = renderTurnstile;
    document.head.append(s);
  }
  function renderTurnstile() {
    if (!window.turnstile || !CFG.turnstileSiteKey || tsWidget !== null) return;
    tsWidget = window.turnstile.render('#turnstileRegistro', {
      sitekey: CFG.turnstileSiteKey, language: 'es', theme: 'dark',
      callback: t => { tsToken = t; },
      'expired-callback': () => { tsToken = ''; },
      'error-callback': () => { tsToken = ''; }
    });
  }
  function resetTurnstile() { tsToken = ''; if (window.turnstile && tsWidget !== null) window.turnstile.reset(tsWidget); }

  /* ─────────────── Flujo ─────────────── */
  const flow = $('#labFlow');
  let perfil = null;
  let resendTimer = null;

  function etapa(nombre) {
    flow.dataset.stage = nombre;
    $$('.lab-stage', flow).forEach(s => { s.hidden = s.dataset.for !== nombre; });
    if (nombre === 'registro') cargarTurnstile();
  }
  function mostrarError(form, code) {
    const p = $('.lab-error', form);
    if (!code) { p.hidden = true; p.textContent = ''; return; }
    p.textContent = ERRORES[code] || ERRORES.servicio;
    p.hidden = false;
  }
  function ocupado(form, on) {
    const b = $('button[type="submit"]', form);
    if (b) b.disabled = on;
    form.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  function enfocar(sel) { const n = $(sel); if (n) setTimeout(() => n.focus({ preventScroll: true }), 60); }

  function edadDesde(fecha) {
    const [y, m, d] = fecha.split('-').map(Number);
    if (!y || !m || !d) return NaN;
    const hoy = new Date();
    let e = hoy.getFullYear() - y;
    if (hoy.getMonth() + 1 < m || (hoy.getMonth() + 1 === m && hoy.getDate() < d)) e--;
    return e;
  }

  // Etapa 1 — registro
  function prepararRegistro() {
    const f = $('#formRegistro');
    const hoy = new Date();
    const max = new Date(hoy.getFullYear() - 18, hoy.getMonth(), hoy.getDate());
    $('#fNacimiento').max = max.toISOString().slice(0, 10);
    $('#fNacimiento').min = `${hoy.getFullYear() - 100}-01-01`;

    f.addEventListener('submit', async e => {
      e.preventDefault();
      mostrarError(f, null);
      const nombre = $('#fNombre').value.trim();
      const email = $('#fEmail').value.trim();
      const fecha = $('#fNacimiento').value;
      if (nombre.length < 2) { mostrarError(f, 'nombre_invalido'); return enfocar('#fNombre'); }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { mostrarError(f, 'email_invalido'); return enfocar('#fEmail'); }
      const edad = edadDesde(fecha);
      if (Number.isNaN(edad) || edad > 110) { mostrarError(f, 'fecha_invalida'); return enfocar('#fNacimiento'); }
      if (edad < 18) { mostrarError(f, 'menor_de_edad'); return enfocar('#fNacimiento'); }
      if (!$('#fPrivacidad').checked) { mostrarError(f, 'privacidad_requerida'); return enfocar('#fPrivacidad'); }
      if (CFG.turnstileSiteKey && !tsToken) { mostrarError(f, 'captcha'); return; }

      ocupado(f, true);
      try {
        const r = await api('register', {
          nombre, email, fecha_nacimiento: fecha,
          acepta_privacidad: true,
          acepta_comunicaciones: $('#fComercial').checked,
          empresa: $('#fEmpresa').value,
          turnstile_token: tsToken,
          aviso_version: CFG.avisoVersion,
          origen: origen()
        });
        store.set(LS_PENDING, { token: r.pending_token, nombre: r.nombre, exp: Date.now() + (r.expires_in || 86400) * 1000 });
        irAWhatsapp(r.nombre);
      } catch (err) {
        mostrarError(f, err.code);
        resetTurnstile();
      } finally { ocupado(f, false); }
    });
  }

  function origen() {
    const p = new URLSearchParams(location.search);
    const o = {};
    ['utm_source', 'utm_medium', 'utm_campaign'].forEach(k => { if (p.get(k)) o[k] = p.get(k).slice(0, 80); });
    if (document.referrer) { try { o.referrer = new URL(document.referrer).hostname; } catch { /* nada */ } }
    return o;
  }

  // Etapa 2 — WhatsApp
  const PAISES = [
    ['MX', '+52', 'México'], ['US', '+1', 'Estados Unidos'], ['CA', '+1', 'Canadá'], ['ES', '+34', 'España'],
    ['CO', '+57', 'Colombia'], ['AR', '+54', 'Argentina'], ['CL', '+56', 'Chile'], ['PE', '+51', 'Perú'],
    ['GT', '+502', 'Guatemala'], ['BZ', '+501', 'Belice'], ['CR', '+506', 'Costa Rica'], ['EC', '+593', 'Ecuador']
  ];
  function prepararWhatsapp() {
    const sel = $('#fPais');
    PAISES.forEach(([iso, code, nombre]) => sel.append(el('option', { value: `${iso}|${code}`, text: `${code} ${nombre}` })));
    sel.value = 'MX|+52';
    sel.addEventListener('change', () => {
      $('#fTelefono').placeholder = sel.value.startsWith('MX|') ? '10 dígitos' : 'Número sin código de país';
    });

    $('#formWhatsapp').addEventListener('submit', e => { e.preventDefault(); enviarCodigo($('#formWhatsapp')); });
    $('#formWhatsapp [data-action="reiniciar"]').addEventListener('click', reiniciar);
  }

  function telefonoCapturado() {
    const [iso, code] = $('#fPais').value.split('|');
    const digits = $('#fTelefono').value.replace(/\D/g, '');
    return { iso, code, digits };
  }

  async function enviarCodigo(form) {
    mostrarError(form, null);
    const pend = store.get(LS_PENDING);
    if (!pend) { reiniciar(); return; }
    const { iso, code, digits } = telefonoCapturado();
    const valido = iso === 'MX' ? digits.length === 10 : digits.length >= 6 && digits.length <= 14;
    if (!valido) { etapa('whatsapp'); mostrarError($('#formWhatsapp'), 'telefono_invalido'); return enfocar('#fTelefono'); }

    ocupado(form, true);
    try {
      const r = await api('send_otp', { pending_token: pend.token, pais: iso, codigo_pais: code, telefono: digits });
      $('#labPhoneMasked').textContent = r.phone_masked;
      etapa('codigo');
      mostrarError($('#formCodigo'), null);
      $('#fCodigo').value = '';
      iniciarTemporizador(r.resend_in || 60);
      enfocar('#fCodigo');
    } catch (err) {
      if (err.code === 'token_invalido') { store.del(LS_PENDING); reiniciar(); mostrarError($('#formRegistro'), 'token_invalido'); return; }
      if (err.code === 'espera' && err.retry_after) {
        // Ya hay un código vigente: lo llevamos a capturarlo
        etapa('codigo');
        iniciarTemporizador(err.retry_after);
        mostrarError($('#formCodigo'), 'espera');
        return;
      }
      etapa(form.id === 'formCodigo' ? 'codigo' : 'whatsapp');
      mostrarError(form, err.code);
    } finally { ocupado(form, false); }
  }

  function iniciarTemporizador(seg) {
    clearInterval(resendTimer);
    const t = $('#labResendTimer'), b = $('#formCodigo [data-action="reenviar"]');
    let s = Math.max(0, Math.round(seg));
    const tick = () => {
      if (s <= 0) { clearInterval(resendTimer); t.textContent = '¿No te llegó?'; b.hidden = false; return; }
      b.hidden = true;
      t.textContent = `Puedes pedir un código nuevo en 0:${String(s).padStart(2, '0')}`;
      if (s >= 60) t.textContent = `Puedes pedir un código nuevo en ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      s--;
    };
    tick();
    resendTimer = setInterval(tick, 1000);
  }

  // Etapa 2b — código
  function prepararCodigo() {
    const f = $('#formCodigo');
    const inp = $('#fCodigo');
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/\D/g, '').slice(0, 6);
      if (inp.value.length === 6) f.requestSubmit();
    });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      mostrarError(f, null);
      const pend = store.get(LS_PENDING);
      if (!pend) { reiniciar(); return; }
      if (!/^\d{6}$/.test(inp.value)) { mostrarError(f, 'codigo_invalido'); return enfocar('#fCodigo'); }
      ocupado(f, true);
      try {
        const r = await api('verify_otp', { pending_token: pend.token, codigo: inp.value });
        clearInterval(resendTimer);
        store.del(LS_PENDING);
        store.set(LS_SESSION, { token: r.session_token });
        perfil = r.perfil;
        mostrarRecorrido(r.reconectado);
      } catch (err) {
        if (err.code === 'token_invalido') { store.del(LS_PENDING); reiniciar(); mostrarError($('#formRegistro'), 'token_invalido'); return; }
        mostrarError(f, err.code);
        if (['codigo_expirado', 'demasiados_intentos', 'sin_codigo'].includes(err.code)) {
          clearInterval(resendTimer);
          $('#labResendTimer').textContent = '';
          $('#formCodigo [data-action="reenviar"]').hidden = false;
        }
        inp.select();
      } finally { ocupado(f, false); }
    });
    $('#formCodigo [data-action="reenviar"]').addEventListener('click', () => enviarCodigo(f));
    $('#formCodigo [data-action="cambiar-numero"]').addEventListener('click', () => {
      clearInterval(resendTimer);
      etapa('whatsapp');
      enfocar('#fTelefono');
    });
  }

  function irAWhatsapp(nombre) {
    const sub = $('#formWhatsapp .lab-form-sub');
    if (nombre && !sub.dataset.saludo) {
      sub.dataset.saludo = '1';
      sub.prepend(document.createTextNode(`Gracias, ${nombre}. `));
    }
    etapa('whatsapp');
    enfocar('#fTelefono');
  }

  function reiniciar() {
    store.del(LS_PENDING);
    clearInterval(resendTimer);
    resetTurnstile();
    etapa('registro');
  }

  /* ─────────────── Recorrido ─────────────── */
  function hecho(id) { return !!(perfil && perfil.progreso && perfil.progreso[id] && perfil.progreso[id].completada_at); }

  function mostrarRecorrido(reconectado) {
    etapa('recorrido');
    const nombre = perfil.nombre || '';
    $('#labHello').textContent = reconectado ? `Qué gusto verte de nuevo, ${nombre}` : `Hola, ${nombre}`;

    const lista = $('#labChecklist');
    lista.textContent = '';
    herramientas.forEach(h => {
      const id = `chk-${h.id}`;
      const cb = el('input', { type: 'checkbox', id });
      cb.checked = hecho(h.id);
      cb.addEventListener('change', async () => {
        actualizarLocal(h.id, cb.checked);
        try { await registrarProgreso(h.id, cb.checked ? 'completada' : 'pendiente', true); }
        catch { cb.checked = !cb.checked; actualizarLocal(h.id, cb.checked); }
      });
      const li = el('li', { class: cb.checked ? 'done' : '' }, [
        cb,
        el('label', { for: id }, [el('span', { text: h.titulo.replace(/\.$/, '') }), el('small', { text: h.institucion })]),
        el('a', { href: h.url, target: '_blank', rel: 'noopener noreferrer', 'data-tool': h.id, 'aria-label': `Abrir ${h.institucion} en una pestaña nueva` }, ['Abrir ', el('i', { class: 'fas fa-arrow-up-right-from-square', 'aria-hidden': 'true' })])
      ]);
      lista.append(li);
    });
    lista.onclick = e => { const a = e.target.closest('a[data-tool]'); if (a) registrarProgreso(a.dataset.tool, 'abierta'); };
    pintarAvance();
  }

  function actualizarLocal(id, completada) {
    perfil.progreso = perfil.progreso || {};
    perfil.progreso[id] = Object.assign({}, perfil.progreso[id], { completada_at: completada ? new Date().toISOString() : null });
    const li = $(`#chk-${id}`)?.closest('li');
    if (li) li.classList.toggle('done', completada);
    pintarAvance();
  }

  function pintarAvance() {
    const total = herramientas.length;
    const n = herramientas.filter(h => hecho(h.id)).length;
    $('#labProgressBar').style.width = `${total ? (n / total) * 100 : 0}%`;
    $('.lab-progress').setAttribute('aria-valuenow', n);
    $('.lab-progress').setAttribute('aria-valuemax', total);
    $('#labProgressTxt').textContent = n === total
      ? `Completaste los ${total} pasos. Ya tienes una foto clara de tu punto de partida.`
      : `Llevas ${n} de ${total} pasos.`;

    // Sugerencia según la etapa de vida (solo orientativa)
    const hint = $('#labHint');
    const edad = perfil.edad;
    let txt = '';
    if (n < total && typeof edad === 'number') {
      if (edad >= 40 && !(hecho('imss-semanas') && hecho('consar-retiro'))) {
        txt = 'Sugerencia: empieza por tus semanas cotizadas y la calculadora de retiro. Son la base para proyectar tu pensión.';
      } else if (edad < 30 && !hecho('buro-credito')) {
        txt = 'Sugerencia: empieza por tu historial crediticio. Conocerlo ahora te prepara para cuando necesites un crédito.';
      }
    }
    hint.textContent = txt;
    hint.hidden = !txt;

    // Bienvenida en el hero para quien regresa
    const w = $('#labWelcome');
    w.textContent = '';
    w.append(document.createTextNode(`Hola, ${perfil.nombre}. Llevas ${n} de ${total} pasos. `), el('a', { href: '#recorrido', text: n === total ? 'Ver mi recorrido' : 'Continuar mi recorrido' }));
    w.hidden = false;
  }

  async function registrarProgreso(herramienta, evento, estricto = false) {
    const ses = store.get(LS_SESSION);
    if (!ses || !CFG.apiUrl) { if (estricto) throw new Error('sin sesión'); return; }
    try {
      await api('progress', { session_token: ses.token, herramienta, evento });
    } catch (err) {
      if (err.code === 'sesion_invalida') salir();
      if (estricto) throw err;
    }
  }

  function salir() {
    store.del(LS_SESSION);
    perfil = null;
    $('#labWelcome').hidden = true;
    reiniciar();
  }

  /* ─────────────── Arranque ─────────────── */
  async function iniciar() {
    renderModulos();
    renderTarjetas();
    prepararRegistro();
    prepararWhatsapp();
    prepararCodigo();
    $('[data-for="recorrido"] [data-action="salir"]').addEventListener('click', salir);

    if (!CFG.apiUrl) { etapa('inactivo'); return; }

    const ses = store.get(LS_SESSION);
    if (ses && ses.token) {
      try {
        const r = await api('me', { session_token: ses.token });
        perfil = r.perfil;
        mostrarRecorrido(false);
        return;
      } catch (err) {
        if (err.code === 'sesion_invalida') store.del(LS_SESSION);
        else { etapa('registro'); mostrarError($('#formRegistro'), err.code); return; }
      }
    }

    const pend = store.get(LS_PENDING);
    if (pend && pend.token && pend.exp > Date.now()) {
      irAWhatsapp(pend.nombre);
      return;
    }
    store.del(LS_PENDING);
    etapa('registro');
  }

  iniciar();
})();
