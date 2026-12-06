# Rizkora Lab — guía técnica y de puesta en marcha

Rizkora Lab vive en `rizkora.com/lab/`. Las **herramientas ya funcionan** en cuanto se publica el sitio.
El **recorrido personalizado** (registro + WhatsApp + avance guardado) se activa cuando terminas los pasos 1 a 5 de abajo; mientras tanto la página muestra «El recorrido personalizado llega muy pronto».

---

## 1. Cómo está armado

```
rizkora-site/
├─ lab/
│  ├─ index.html                 Página de Rizkora Lab
│  ├─ aviso-de-privacidad.html   Aviso integral del Lab
│  └─ assets/
│     ├─ lab-catalogo.js         ← CONTENIDO: módulos y herramientas (lo único que editas para crecer)
│     ├─ lab-config.js           ← URL de la API y site key de Turnstile (públicos, sin secretos)
│     ├─ lab.js                  Lógica: tarjetas, registro, OTP, panel de avance
│     └─ lab.css                 Estilos del Lab (usa la paleta de Rizkora)
├─ supabase/
│  ├─ migrations/…_rizkora_lab.sql   Tablas, índices, seguridad y funciones
│  ├─ functions/lab/index.ts         API (registro, envío y validación de código, avance)
│  └─ tests/                         35 pruebas del flujo completo
└─ _config.yml                   Evita que GitHub Pages publique docs/, supabase/ y README
```

| Pieza | Servicio | Por qué |
|---|---|---|
| Sitio | GitHub Pages (el mismo de siempre) | Sin cambios de hosting |
| Base de datos + API | Supabase (PostgreSQL + Edge Function) | Plan gratuito suficiente para arrancar; RLS y secretos del lado del servidor |
| Envío del código | WhatsApp Cloud API de Meta (alternativa: Twilio) | Plantilla oficial de **autenticación** con botón «Copiar código» |
| Anti-bots | Cloudflare Turnstile | Gratis, sin acertijos molestos |

### Flujo

1. **Registro** (nombre, correo, fecha de nacimiento, aviso de privacidad obligatorio, publicidad opcional y separada) → se guarda y se devuelve un token temporal (24 h) que vive en el navegador. Si la persona cierra la pestaña, al volver continúa en el paso de WhatsApp sin recapturar.
2. **WhatsApp** (México +52 predeterminado) → se envía un código de 6 dígitos.
3. **Código** → al validarlo se abre una sesión de 180 días (se renueva en cada visita). La persona ve su checklist de 5 pasos y su avance se guarda.
4. **Regreso**: al volver a `rizkora.com/lab` ve «Hola, Ana. Llevas 2 de 5 pasos».
   Si se registra de nuevo con el mismo WhatsApp (otro celular, otro navegador), **se reconecta a su registro original** en lugar de crear un duplicado.

### Reglas del OTP (todas en el servidor)

| Regla | Valor |
|---|---|
| Longitud | 6 dígitos, generados con `crypto.getRandomValues` |
| Vigencia | 5 minutos |
| Reenvío | después de 60 s; el código anterior queda inválido |
| Intentos por código | 5 (después hay que pedir otro) |
| Códigos por persona | 6 por día |
| Códigos por número | 4 por hora |
| Códigos por IP | 15 por hora |
| Registros por IP | 10 por hora |
| Freno de costo global | 500 códigos por día (ajustable con `LIM_CODIGOS_GLOBAL_DIA`) |
| Almacenamiento | código, tokens e IP guardados como HMAC-SHA256; nunca en claro |
| Frontend | nunca recibe el código ni credenciales |
| Duplicados | índice único por WhatsApp verificado |
| Bots | Turnstile + campo trampa invisible + límites |

> La validación solo acredita que la persona controla el número; no acredita su identidad legal (así lo dice también el aviso).

---

## 2. Paso a paso para activarlo (≈ 1–2 h, más la aprobación de Meta)

### Paso 1 · Supabase
1. Crea una cuenta en <https://supabase.com> y un proyecto nuevo (por ejemplo `rizkora-lab`). Guarda la contraseña de la base de datos.
2. En **SQL Editor**, pega todo el contenido de `supabase/migrations/20261205000000_rizkora_lab.sql` y ejecútalo.
3. Instala la CLI (`npm i -g supabase` o `brew install supabase/tap/supabase`) y desde la carpeta del repo:
   ```bash
   supabase login
   supabase link --project-ref TU_PROJECT_REF      # está en Project Settings → General
   supabase functions deploy lab --no-verify-jwt
   ```
   La URL de la API queda así: `https://TU_PROJECT_REF.supabase.co/functions/v1/lab`

### Paso 2 · Cloudflare Turnstile
1. En <https://dash.cloudflare.com> → **Turnstile** → *Add widget*.
2. Hostnames: `rizkora.com` y `www.rizkora.com`. Modo: *Managed*.
3. Copia la **Site Key** (pública) y la **Secret Key** (secreta).

### Paso 3 · WhatsApp (Meta)
1. En <https://business.facebook.com> crea o usa el portafolio comercial de Rizkora y en <https://developers.facebook.com> crea una app tipo *Business* con el producto **WhatsApp**.
2. Agrega un número para la WhatsApp Business Platform. Ojo: un número que hoy usas en la app de WhatsApp Business debe migrarse o conectarse por coexistencia; lo más simple es usar un número dedicado para el Lab.
3. En **WhatsApp Manager → Plantillas**, crea una plantilla:
   - Nombre: `rizkora_lab_codigo`
   - Categoría: **Autenticación**
   - Idioma: Español (MEX) — `es_MX`
   - Entrega del código: **Copiar código**
   - Activa «Este código caduca en 5 minutos».
4. Crea un **usuario del sistema** con permiso `whatsapp_business_messaging` y genera un **token permanente**.
5. Copia el **Phone number ID** (no es el número, es el identificador que aparece en *API Setup*).

> Meta cobra por cada mensaje de plantilla de autenticación entregado; consulta la tarifa vigente para México en su página de precios antes de lanzar. El límite global diario protege contra sorpresas.

<details><summary>Alternativa: Twilio</summary>

Crea un *Content Template* de autenticación aprobado para WhatsApp con la variable `{{1}}` y usa `WHATSAPP_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` (`whatsapp:+52…`) y `TWILIO_CONTENT_SID`.
</details>

### Paso 4 · Secretos de la función
```bash
supabase secrets set \
  LAB_SECRET="$(openssl rand -hex 32)" \
  ALLOWED_ORIGINS="https://rizkora.com,https://www.rizkora.com" \
  TURNSTILE_SECRET="SECRET_DE_TURNSTILE" \
  WHATSAPP_PROVIDER="meta" \
  WHATSAPP_TOKEN="TOKEN_PERMANENTE" \
  WHATSAPP_PHONE_NUMBER_ID="PHONE_NUMBER_ID" \
  WHATSAPP_TEMPLATE_NAME="rizkora_lab_codigo" \
  WHATSAPP_TEMPLATE_LANG="es_MX"
```
`LAB_SECRET` no debe cambiar después de lanzar: si cambia, se cierran todas las sesiones.
Opcionales: `WHATSAPP_GRAPH_VERSION` (por defecto `v23.0`) y los límites `LIM_*` de `index.ts`.

### Paso 5 · Encender el recorrido en el sitio
En `lab/assets/lab-config.js`:
```js
apiUrl: "https://TU_PROJECT_REF.supabase.co/functions/v1/lab",
turnstileSiteKey: "SITE_KEY_DE_TURNSTILE",
```
Sube el cambio. Prueba con tu propio número: registro → código → marca un paso → recarga la página.

---

## 3. Antes de abrirlo al público (pendientes no técnicos)
- **Aviso de privacidad**: agrega en `lab/aviso-de-privacidad.html` el nombre o razón social del responsable y el domicilio completo (hoy dice «Mérida, Yucatán, México»). Pídele a un abogado que lo revise contra la LFPDPPP vigente.
- Si cambias el aviso, actualiza `avisoVersion` en `lab-config.js`: así cada consentimiento queda ligado a su versión.
- El aviso promete atender **«BAJA»** por WhatsApp y solicitudes ARCO en `contacto@rizkora.com`: define quién lo atiende.

---

## 4. Operación diaria

En Supabase → **Table Editor** verás `lab_users`, `lab_consents`, `lab_otp` y `lab_progress`. Consultas útiles (SQL Editor):

```sql
-- Personas verificadas que SÍ autorizaron comunicaciones comerciales
select u.nombre, u.email, u.phone_e164, u.created_at
from lab_users u
join lab_consent_actual c on c.user_id = u.id and c.tipo = 'comunicaciones_comerciales' and c.otorgado
where u.estado = 'verificado'
order by u.created_at desc;

-- Avance: cuántas personas completaron cada herramienta
select herramienta, count(*) filter (where completada_at is not null) completadas, count(*) abiertas
from lab_progress group by 1 order by 2 desc;

-- Embudo: registros vs verificados por semana
select date_trunc('week', created_at) semana, count(*) registros,
       count(*) filter (where estado = 'verificado') verificados
from lab_users group by 1 order by 1 desc;

-- Retirar la autorización comercial de alguien (p. ej. respondió BAJA)
insert into lab_consents (user_id, tipo, otorgado, aviso_version)
select id, 'comunicaciones_comerciales', false, 'baja-manual' from lab_users where phone_e164 = '+52XXXXXXXXXX';
```

Limpieza automática (opcional): activa la extensión **pg_cron** y ejecuta la línea comentada al final de la migración. Borra registros no verificados y códigos con más de 30 días.

---

## 5. Agregar herramientas o módulos (sin tocar el HTML)

Edita `lab/assets/lab-catalogo.js`:

- **Nueva herramienta** en un módulo activo: agrega un objeto a `herramientas` con `id`, `tipo`, `icono`, `color`, `institucion`, `titulo`, `texto`, `boton`, `url` y opcionalmente `tip`. Aparece sola como tarjeta y en el checklist del recorrido.
- **Activar un módulo** (por ejemplo «Organiza tu dinero»): cambia `estado` a `"activo"` y llena `titulo`, `intro` y `herramientas`. Hoy la página muestra un módulo a la vez; cuando haya dos activos, el siguiente paso es convertir la barra de módulos en pestañas (la estructura ya está lista para eso).
- Herramientas propias de Rizkora (calculadoras internas): usa `tipo: "interna"` y `url` a la página de la herramienta, por ejemplo `/lab/presupuesto.html`.

No cambies el `id` de una herramienta ya publicada: el avance de las personas está guardado con ese `id`.

## 6. Pruebas
```bash
cd supabase/tests
deno run --allow-env --allow-read --allow-net --import-map=import_map.json lab.test.ts
```
Prueban registro, consentimientos separados, campo trampa, teléfonos inválidos, espera de 60 s, códigos viejos, expiración, intentos máximos, reconexión sin duplicados, límites por número e IP y formatos de país.

Para probar en local sin enviar WhatsApp reales: `LAB_DEV_MODE=true` y `WHATSAPP_PROVIDER=consola` imprimen el código en los logs de la función. **Nunca** actives `LAB_DEV_MODE` en producción.
