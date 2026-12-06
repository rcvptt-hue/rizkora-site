/*
 * Rizkora Lab — Catálogo de módulos y herramientas
 * ─────────────────────────────────────────────────
 * Este archivo es la ÚNICA fuente de contenido de las herramientas.
 * Para agregar una herramienta o un módulo nuevo no hay que tocar el HTML:
 *
 *   1. Agrega un objeto en `herramientas` dentro del módulo que corresponda.
 *   2. Si es un módulo nuevo, cambia su `estado` de "proximamente" a "activo"
 *      y llena `titulo`, `intro` y `herramientas`.
 *
 * Campos de una herramienta:
 *   id          identificador corto y único (se usa en el progreso del recorrido; no lo cambies después de publicar)
 *   tipo        "externa" (enlace a una plataforma oficial) o "interna" (herramienta propia de Rizkora, a futuro)
 *   icono       clase de Font Awesome 6 (https://fontawesome.com/search?ic=free)
 *   color       uno de: teal, menta, morado, cielo, azul, profundo
 *   institucion nombre de la institución dueña de la plataforma (solo "externa")
 *   titulo, texto, boton, url
 *   tip         (opcional) qué tener a la mano antes de entrar
 */
window.RIZKORA_LAB_CATALOGO = {
  version: "2026-12",

  modulos: [
    {
      id: "finanzas-personales",
      nombre: "Finanzas personales",
      estado: "activo",
      titulo: "Conoce tu punto de partida",
      intro: "Para construir unas finanzas sanas, primero necesitamos entender dónde estamos. Conocer nuestra situación crediticia, laboral y financiera nos permite identificar oportunidades, tomar mejores decisiones y comenzar a planear nuestro futuro.",
      herramientas: [
        {
          id: "buro-credito",
          tipo: "externa",
          icono: "fa-solid fa-file-lines",
          color: "teal",
          institucion: "Buró de Crédito",
          titulo: "Conoce tu historial crediticio.",
          texto: "Conocer cómo está nuestro historial crediticio es un buen punto de partida para construir unas finanzas sanas. Nos permite identificar los créditos que tenemos registrados, revisar nuestro comportamiento de pago y entender cómo nos perciben las instituciones financieras cuando solicitamos un financiamiento.",
          boton: "Consultar mi Reporte de Crédito",
          url: "https://www.burodecredito.com.mx/personas-f%C3%ADsicas/productos/reporte-de-cr%C3%A9dito-especial/",
          tip: "Ten a la mano tu RFC o CURP y los datos de algún crédito que tengas o hayas tenido."
        },
        {
          id: "imss-semanas",
          tipo: "externa",
          icono: "fa-solid fa-calendar-check",
          color: "azul",
          institucion: "IMSS",
          titulo: "¿Cuántas semanas llevas cotizadas?",
          texto: "Conocer cuántas semanas llevamos cotizadas ante el IMSS es fundamental para entender nuestra situación de cara al retiro. Este dato nos ayuda a identificar si cumplimos con los requisitos de semanas de cotización que corresponden a nuestro régimen pensionario y es uno de los elementos necesarios para realizar una proyección de nuestro retiro.",
          boton: "Consultar mis semanas cotizadas",
          url: "https://serviciosdigitales.imss.gob.mx/semanascotizadas-web/",
          tip: "Necesitas tu CURP, tu Número de Seguridad Social y un correo electrónico."
        },
        {
          id: "consar-retiro",
          tipo: "externa",
          icono: "fa-solid fa-hourglass-half",
          color: "morado",
          institucion: "CONSAR",
          titulo: "¿Cómo podría ser tu retiro?",
          texto: "Planear nuestro retiro no debería comenzar cuando estamos cerca de dejar de trabajar. Conocer cuánto podríamos recibir al momento de retirarnos nos permite evaluar si nuestro ahorro actual será suficiente y si necesitamos hacer aportaciones adicionales para alcanzar nuestras metas.",
          boton: "Calcular mi retiro",
          // Página oficial de las Calculadoras de Ahorro y Retiro: ahí eliges IMSS, ISSSTE o Independientes.
          url: "https://www.consar.gob.mx/gobmx/aplicativo/calculadora/Calculadoras/",
          tip: "Elige la calculadora de tu régimen (IMSS, ISSSTE o independientes). Ayuda tener tu saldo de AFORE y tus semanas cotizadas."
        },
        {
          id: "cetes-directo",
          tipo: "externa",
          icono: "fa-solid fa-seedling",
          color: "menta",
          institucion: "cetesdirecto",
          titulo: "Explora cuánto puede crecer tu dinero.",
          texto: "Ahorrar es importante, pero también lo es conocer las alternativas que existen para poner nuestro dinero a trabajar. Simula diferentes montos y plazos para entender cómo podrían crecer tus ahorros mediante instrumentos gubernamentales.",
          boton: "Simular mi inversión",
          url: "https://www.cetesdirecto.com/calculadoras/",
          tip: "No necesitas cuenta para simular. Prueba distintos montos y plazos."
        },
        {
          id: "imss-independientes",
          tipo: "externa",
          icono: "fa-solid fa-user-shield",
          color: "cielo",
          institucion: "IMSS",
          titulo: "¿Cuánto cuesta asegurarte por tu cuenta?",
          texto: "Si trabajas por tu cuenta, también puedes acceder a la seguridad social. Conoce cuánto podría costarte incorporarte al IMSS como persona trabajadora independiente y qué factores se consideran para determinar tu cuota.",
          boton: "Calcular mi incorporación al IMSS",
          url: "https://www.imss.gob.mx/personas-trabajadoras-independientes/calculadora",
          tip: "El simulador te pide tu ingreso mensual aproximado."
        }
      ]
    },

    /* ── Módulos contemplados para siguientes versiones ── */
    {
      id: "organiza-tu-dinero",
      nombre: "Organiza tu dinero",
      estado: "proximamente",
      temas: ["Diagnóstico de ingresos y gastos", "Presupuesto mensual", "Capacidad de ahorro", "Control de deudas", "Fondo de emergencia"]
    },
    {
      id: "haz-crecer-tu-patrimonio",
      nombre: "Haz crecer tu patrimonio",
      estado: "proximamente",
      temas: ["Interés compuesto", "Metas de ahorro", "Escenarios de inversión", "Calculadora de inflación"]
    },
    {
      id: "planea-tu-futuro",
      nombre: "Planea tu futuro",
      estado: "proximamente",
      temas: ["Planeación de retiro", "AFORE y ahorro voluntario", "Planes personales de retiro", "Compra de vivienda", "Simulador hipotecario", "Comprar vs. rentar", "Rendimiento de propiedades"]
    },
    {
      id: "protege-lo-que-construyes",
      nombre: "Protege lo que estás construyendo",
      estado: "proximamente",
      temas: ["Diagnóstico de necesidades de protección", "Seguros personales y familiares", "Protección patrimonial"]
    }
  ]
};
