/*
 * Ziggy piensa — escena 8-bit con burbuja de pensamiento.
 * Uso: <div class="ziggy-stage" data-ziggy data-base="lab/"> … </div>
 *   data-base: prefijo para los enlaces a las herramientas ("" en /lab/, "lab/" en el inicio)
 * Las preguntas enlazan a la tarjeta de cada herramienta en Rizkora Lab (#h-<id>).
 */
(() => {
  'use strict';
  const PREGUNTAS = [
    { q: '¿Cómo me ven los bancos cuando pido un crédito?', id: 'buro-credito', tag: 'Buró de Crédito' },
    { q: '¿Cuántas semanas llevo cotizadas en el IMSS?', id: 'imss-semanas', tag: 'Semanas cotizadas' },
    { q: '¿Me va a alcanzar para el retiro?', id: 'consar-retiro', tag: 'Calculadora CONSAR' },
    { q: '¿Cuánto podrían crecer mis ahorros?', id: 'cetes-directo', tag: 'Simulador cetesdirecto' },
    { q: '¿Cuánto me cuesta el IMSS si trabajo por mi cuenta?', id: 'imss-independientes', tag: 'IMSS independientes' }
  ];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.querySelectorAll('[data-ziggy]').forEach(stage => {
    const base = stage.dataset.base || '';
    const txt = stage.querySelector('.zg-q');
    const link = stage.querySelector('.zg-link');
    const tag = stage.querySelector('.zg-tag');
    const dots = stage.querySelectorAll('.zg-dots button');
    let i = 0, timer = null, pausado = false, typing = null;

    function pintarEnlace(p) {
      link.href = `${base}#h-${p.id}`;
      tag.textContent = p.tag;
      dots.forEach((d, k) => d.setAttribute('aria-current', k === i ? 'true' : 'false'));
    }

    function escribir(p, done) {
      clearInterval(typing);
      stage.classList.add('zg-typing');
      txt.textContent = '';
      let n = 0;
      typing = setInterval(() => {
        n++;
        txt.textContent = p.q.slice(0, n);
        if (n >= p.q.length) { clearInterval(typing); stage.classList.remove('zg-typing'); done && done(); }
      }, 32);
    }

    function mostrar(k, inmediato) {
      i = (k + PREGUNTAS.length) % PREGUNTAS.length;
      const p = PREGUNTAS[i];
      pintarEnlace(p);
      stage.classList.remove('zg-pop'); void stage.offsetWidth; stage.classList.add('zg-pop');
      if (reduce || inmediato) { txt.textContent = p.q; return programar(); }
      escribir(p, programar);
    }

    function programar() {
      clearTimeout(timer);
      if (reduce) return;
      timer = setTimeout(() => { if (!pausado) mostrar(i + 1); else programar(); }, 3400);
    }

    dots.forEach((d, k) => d.addEventListener('click', () => { clearInterval(typing); mostrar(k, true); }));
    stage.addEventListener('mouseenter', () => { pausado = true; });
    stage.addEventListener('mouseleave', () => { pausado = false; });
    stage.addEventListener('focusin', () => { pausado = true; });
    stage.addEventListener('focusout', () => { pausado = false; });

    // Solo anima cuando la escena está en pantalla
    if ('IntersectionObserver' in window && !reduce) {
      let arrancado = false;
      new IntersectionObserver((ents) => {
        ents.forEach(e => {
          if (e.isIntersecting && !arrancado) { arrancado = true; mostrar(0); }
          pausado = !e.isIntersecting;
        });
      }, { threshold: 0.3 }).observe(stage);
      txt.textContent = PREGUNTAS[0].q; pintarEnlace(PREGUNTAS[0]);
    } else {
      mostrar(0, true);
    }
  });
})();
