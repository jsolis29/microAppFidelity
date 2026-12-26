# Revisión de seguridad y limpieza — 2026-12-26

Rama: `security/rate-limit-dos`. Alcance pedido: limpieza de archivos/código sin usar, revisión de menús en
móvil y escritorio, chequeo de seguridad en preview, y mejoras anti-DoS (límite de peticiones). Esta es una
revisión **enfocada del código**, no una auditoría externa ni un pentest.

---

## 1. Resumen

La app ya estaba en buen estado de seguridad. No encontré fugas de datos entre negocios, rutas sin autorizar, ni
secretos expuestos. Lo que agregué es **defensa en profundidad contra DoS**: topes por IP en las rutas públicas que
hacen trabajo caro (render de imágenes, firma de pases, consultas + descifrado), que antes no tenían límite.

Resultado de verificación: `npm test` **797/797** (5 tests nuevos), `lint`, `typecheck` y `build` en verde.

---

## 2. Lo que ya estaba bien (no se tocó)

- **Aislamiento entre negocios:** todo el acceso a datos pasa por `withTenant`/`withPlatform` con RLS `FORCE`;
  autorización en la capa de servicio con `assertPermission`; recursos de otro tenant devuelven `NOT_FOUND`.
- **Entrada validada** con Zod (`parseInput`) en acciones y servicios.
- **Cabeceras de seguridad completas** (`next.config.ts` + `src/proxy.ts`): HSTS con `preload`,
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy`, y **CSP con nonce por petición** (`script-src` solo con nonce + `strict-dynamic`,
  `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`).
- **Rate limiting ya aplicado** (ventana fija en Postgres, sirve con varias instancias): login (por IP, por
  correo+IP y por correo), recuperación de contraseña, invitaciones, agendado público, alta de tarjeta, lookup/
  sello/canje de lealtad, y el servicio web de Apple Wallet.
- **IP del visitante no falsificable** (`TRUSTED_PROXY_HOPS`, IPv6 por /64).
- **Secretos** (token y App Secret de WhatsApp) cifrados AES-256-GCM; nunca se registran ni se muestran.
- **Webhook de WhatsApp** valida tamaño del cuerpo y firma `X-Hub-Signature-256` antes de procesar.

---

## 3. Cambios de este branch (anti-DoS)

Patrón: un helper común, `ipRateLimited(req, prefijo, límite, ventanaSeg)` en `src/server/lib/rate-limit.ts`, que
resuelve la IP de forma no falsificable y corta con **429 ANTES** del trabajo caro. El servicio web de Apple se
refactorizó para usarlo (su clave `apple-ws` no cambió).

| Ruta | Trabajo caro que protege | Tope por IP |
|------|--------------------------|-------------|
| `GET /api/sites/[site]/icon` | Render con **sharp** + consulta. Variando `?v=`/`?apple=1` se salta la caché del CDN y pega al origen. **Vector más fuerte.** | 120 / min |
| `GET /api/files/[...key]` | Lectura de almacenamiento | 300 / min |
| `GET,POST /api/webhooks/whatsapp/[businessId]` | Consulta + descifrado del App Secret por aviso | 600 / min (alto a propósito) |
| `GET /api/wallet/apple/pass/[cardId]` | Firma del `.pkpass` (cripto) | 60 / min |
| `GET /api/wallet/google/save/[cardId]` | Firma del enlace de Google (cripto) | 60 / min |

Notas de diseño:

- El webhook va con tope **alto** porque los avisos legítimos de Meta llegan en ráfaga desde su propio rango de IPs;
  el límite solo corta un bombardeo desde una sola conexión. Si en producción se ve algún 429 de Meta, subirlo.
- Los límites son generosos para tráfico legítimo (el favicon se cachea en CDN; una persona descarga su pase pocas
  veces). Son techos contra abuso, no cuotas de uso normal. Se pueden ajustar sin migración.
- Tests nuevos en `tests/integration/security-review.test.ts`: cada ruta responde 429 al superar el tope, y se
  verifica que la clave usa la IP correcta del encabezado reenviado.

---

## 4. Limpieza de código/archivos

Herramienta: `knip` (ejecución puntual, sin instalar).

**Hecho:**

- Quitadas 4 dependencias sin ningún uso en `src`: `@radix-ui/react-dropdown-menu`, `@radix-ui/react-label`,
  `@radix-ui/react-select`, `@radix-ui/react-tabs` (−17 paquetes con sus transitivas; `npm audit` = 0).

**Deliberadamente NO tocado (falsos positivos de la herramienta):**

- `tests/support/server-only-stub.ts`: knip lo marca como archivo sin usar, pero es el **alias de `server-only`** en
  `vitest.config.ts`. Borrarlo rompe toda la suite.
- `@aws-amplifygen3/adapter-nextjs` (devDependency): no se importa en el código pero **lo usa el build de Amplify**.

**Para podar a mano (opcional, bajo riesgo pero conviene revisar uno por uno):** knip reporta ~63 exports y ~13
tipos exportados sin usar fuera de su archivo. Muchos son constantes/umbrales o helpers que quizá quieras mantener
como superficie de API o para tests. No los borré en automático porque el valor es bajo y el riesgo de quitar algo
usado por reflexión/tests no vale hacerlo a ciegas. Candidatos más claros (revisar antes de borrar):
`src/lib/color.ts` (`hexToRgb`, `luminance`), `refreshCardAction` (`src/app/panel/[slug]/actions.ts`),
`getDictionary`/`DEFAULT_LOCALE` (`src/i18n/index.ts`), `bookingUrl`/`BOOKING_TOKEN_BYTES`
(`src/server/modules/barbershop/booking-link.ts`), y varias constantes en `barbershop/domain.ts` y
`messaging/*`. La lista completa sale con `npx knip`.

---

## 5. Menús, móvil y escritorio

Revisé el código de navegación y layout (`src/components/shell/app-shell.tsx`, `nav.tsx`). Está bien construido:

- Escritorio: barra lateral fija (`lg:grid lg:grid-cols-[240px_1fr]`), con logo, monograma, navegación y pie de
  sesión. Móvil: encabezado propio + **barra inferior** de 5 casillas con "Escanear" destacado y overflow a "Más"
  en un diálogo accesible.
- Toques ≥ 44 px (`min-h-11`, `min-h-[52px]`), `env(safe-area-inset-bottom)` para el notch, `aria-label`/
  `aria-current` correctos, y contraste anotado (≥ 9:1 en estados activos).

**Pendiente honesto:** no hice una verificación **visual en vivo** (capturas en navegador real) porque requiere
levantar la app con un navegador controlado y tu criterio sobre cómo se ve; lo correcto es hacerlo acompañado. El
código no muestra problemas de desborde ni de responsive. Si querés, mañana levanto el dev server y sacamos capturas
de las pantallas clave en móvil y escritorio.

---

## 6. Sobre el agente Decepticon

No lo ejecuté. Es un framework de pentesting con IA, de terceros, que:

1. lanzaría **ataques activos** contra el preview,
2. exige clonar y correr **código que no escribimos**, y
3. necesita sus propias llaves de LLM e infraestructura.

Correrlo de forma autónoma mientras no estás es justo lo que no debo hacer sin supervisión. Si querés probarlo, lo
montamos juntos, con vos presente, y solo contra el preview (nunca con el número ni el portafolio de Sirius).

---

## 7. Recomendaciones siguientes (fuera de este branch)

- **`TRUSTED_PROXY_HOPS` en producción:** sin esa variable se cuenta la IP del borde, no la del visitante, y los
  límites por IP pierden precisión. En `preview` ya está en 4; falta definirla en `production`.
- **Tarea programada** que llame `POST /api/cron/whatsapp` (con Amplify Pro) para que los mensajes avancen sin el
  botón "Procesar pendientes ahora". Hoy está pospuesta por los límites del plan gratis de Amplify.
- Base de datos en red privada con su propio grupo de seguridad; backups > 1 día.
- Segundo factor para el super admin.
- Revisión legal de términos/privacidad antes del primer cliente real.

---

## 8. Verificación

```
npm test       → 63 archivos, 797/797 ✅  (5 nuevos)
npm run lint   → ✅
npm run typecheck → ✅
npm run build  → ✅
```

Todo en la rama `security/rate-limit-dos`. Nada tocó `main` ni se desplegó.
