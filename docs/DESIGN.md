# Diseño visual

## Rediseño visual: Barbería clásica (fase 1)

Dirección elegida: **"B · Barbería clásica"**. Papel cálido, carbón como color principal y latón como
acento; serif de rótulo (Fraunces) para titulares y cifras, Inter para leer. Mobile-first.

Fuente de verdad: `src/app/globals.css` (`@theme`). `src/lib/theme.ts` es una copia en JS solo para lo
que no admite clases ni `var()` (`theme-color`, atributos SVG de Recharts, tinta del filtro SVG de los
sellos del panel). Si cambias un color, cambia los dos y vuelve a medir el contraste (tabla abajo).

**Fuera del tema** (no tocar al restilizar): los colores de marca de cada negocio (formulario del
negocio, `stamp-card.tsx`, la tinta de `ink-stamp.tsx` cuando la pasa la tarjeta del cliente), los
colores de los pases de Apple/Google Wallet y la tarjeta de ejemplo de la portada (`src/app/page.tsx`,
"Café La Esquina", que muestra los colores *de un negocio*).

### Tokens

| Token (Tailwind) | Valor | Uso |
|---|---|---|
| `background` | `#F6F1EA` | Papel cálido (fondo de página, cabecera móvil, `theme-color`) |
| `surface` | `#FFFDF9` | Tarjetas, listas, campos |
| `foreground` | `#1F2A37` | Texto principal (carbón) |
| `muted` / `muted-foreground` | `#EFE7DA` / `#6B6257` | Fondos suaves, hover / texto secundario |
| `border` / `divider` | `#E2D7C5` / `#EEE6D8` | Borde de tarjeta 1px / separadores de filas |
| `input` | `#9A8B74` | Borde de campos (≥ 3:1, WCAG 1.4.11) |
| `ring` | `#8B5E14` | Contorno de foco (2px, offset 2px) |
| `primary` / `primary-hover` / `primary-foreground` | `#1F2A37` / `#2C3A4B` / `#FFFFFF` | Botón principal, barra inferior, bloque de cifras, elemento de menú activo |
| `charcoal-muted` / `charcoal-line` | `#C9CFD8` / `#3A4757` | Texto secundario y divisiones **sobre carbón** |
| `brass` (= `accent`, `warning`) / `brass-hover` | `#8B5E14` / `#73500F` | Texto de latón sobre claro, botón `accent` (Escanear) con texto blanco |
| `brass-light` | `#E8C887` | Latón claro: **solo sobre carbón** (activo de la navegación, cifra destacada, monograma) |
| `brass-soft` (alias `ink-soft`) | `#F4E8D0` | Fondo de chip/filtro seleccionado, día de hoy |
| `success` / `success-dot` / `success-soft` | `#1D6B40` / `#2E8B57` / `#E6F2EA` | Confirmada, sello dado |
| `warning` / `warning-dot` / `warning-soft` | `#8B5E14` / `#C8901E` / `#F6EBD3` | Pendiente, avisos |
| `danger` / `danger-soft` | `#B42318` / `#FBE9E6` | Errores, no asistió, cancelar |
| `info` / `info-soft` | `#2F5A8A` / `#E7EDF5` | Completada, avisos informativos |
| `radius-lg` / `radius-md` / `radius-card` | 16px / 10px / 18px | Tarjetas / botones y campos / bloque de cifras |

El latón del mockup (`#A8761E`) con texto blanco da 3.98:1 y **no** pasa AA para texto pequeño: por eso
los rellenos de latón usan `#8B5E14`.

### Tipografía

- `font-sans` = Inter (cuerpo, UI). `font-display` = Fraunces (eje óptico), cargadas con `next/font/google`
  en `src/app/layout.tsx` (`--font-inter`, `--font-fraunces`).
- `h1`–`h3` usan Fraunces por defecto (capa base).
- Utilidades (mismos nombres que antes, ahora con Fraunces): `type-display` (700, interlineado 1.05;
  títulos de página y cifras grandes) y `type-title` (600, 1.15; títulos de tarjeta, horas en listas).
- `type-eyebrow`: Inter 13px 600, versalitas con `letter-spacing: .08em`, color latón (fecha sobre el
  saludo, leyendas de filtros).
- Escala usada: título de página 34px (móvil) / 36px; título de tarjeta 20px; sección 21px; cifra del
  bloque 32px; hora en lista 17px; cuerpo 15/14px; secundario 13px; etiquetas 12/11px.

### Componentes

- **Botones** (`ui/button.tsx`): alto 44px por defecto (`icon` 44×44). `default` carbón, `accent` latón
  (acción estrella), `outline` marfil con borde cálido, `ghost`, `danger`, `link`.
- **Tarjeta** (`ui/card.tsx`): 16px de radio, borde 1px `border`, fondo `surface`.
- **Lista agrupada** (`GroupedList` en `ui/misc.tsx`): una tarjeta con filas y divisiones `divider`
  (estilo "menú"); úsala para listas de citas, clientes, etc.
- **Estados**: siempre texto + punto/color, nunca solo color. `Badge` (píldora suave con punto, salvo
  `neutral`) y `StatusText` (punto + texto, sin píldora, para filas de listas). Mapa de citas en
  `agenda/status-tone.ts`.
- **Cifras** (`StatGrid`/`StatCard`): `tone="dark"` = bloque carbón de 18px con divisiones
  `charcoal-line`, etiquetas `charcoal-muted`, cifra destacada (`highlight`) en `brass-light`. En claro,
  la cifra destacada va en `brass`.
- **Campos** (`ui/input.tsx`): 44px, fondo marfil, borde `input`, foco = borde + contorno latón.
- **Avisos** (`Alert`): fondo `*-soft`, texto del tono, borde del tono al 25%.
- **Diálogos** (`ui/confirm.tsx`, hoja "Más"): velo carbón al 50%, superficie marfil, título en Fraunces.
- **Shell**: cabecera móvil sobre papel con monograma redondo (carbón + inicial en latón claro), nombre y
  subtítulo, enlace "Cuenta" de 44px. Barra inferior carbón: activo `brass-light` en negrita, resto
  `charcoal-muted`, "Escanear" en círculo de latón al centro, foco en `brass-light`. Barra lateral de
  escritorio marfil con el elemento activo en carbón + latón claro.
- **Gráficos** (`charts/bar-series.tsx`): barras latón, rejilla `divider`, ejes `muted-foreground`.

### Contraste (WCAG 2.x, medido con luminancia relativa)

| Texto / elemento | Fondo | Ratio | AA |
|---|---|---|---|
| foreground `#1F2A37` | background `#F6F1EA` | 12.94 | sí |
| foreground | surface `#FFFDF9` | 14.31 | sí |
| foreground | muted `#EFE7DA` | 11.85 | sí |
| foreground | brass-soft `#F4E8D0` | 11.98 | sí |
| muted-foreground `#6B6257` | background | 5.32 | sí |
| muted-foreground | surface | 5.89 | sí |
| muted-foreground | muted | 4.88 | sí |
| blanco | primary `#1F2A37` | 14.54 | sí |
| blanco | primary-hover `#2C3A4B` | 11.58 | sí |
| charcoal-muted `#C9CFD8` | primary | 9.28 | sí |
| brass-light `#E8C887` | primary | 9.03 | sí |
| blanco | accent/brass `#8B5E14` | 5.66 | sí |
| blanco | brass-hover `#73500F` | 7.28 | sí |
| blanco | `#A8761E` (latón del mockup) | 3.98 | **no** (descartado) |
| brass `#8B5E14` | background / surface | 5.04 / 5.57 | sí |
| brass | brass-soft | 4.66 | sí |
| success `#1D6B40` | background / surface / success-soft | 5.79 / 6.40 / 5.65 | sí |
| warning `#8B5E14` | warning-soft `#F6EBD3` | 4.78 | sí |
| danger `#B42318` | background / surface / danger-soft | 5.85 / 6.47 / 5.60 | sí |
| blanco | danger | 6.57 | sí |
| info `#2F5A8A` | surface / info-soft | 7.01 / 6.04 | sí |
| borde de campo input `#9A8B74` | surface | 3.27 | sí (≥ 3:1 no textual) |
| foco ring `#8B5E14` | background | 5.04 | sí (≥ 3:1) |
| foco brass-light | primary (barra inferior) | 9.03 | sí |

Decorativos (acompañan siempre a texto, no necesitan 3:1): puntos `success-dot` 4.18, `warning-dot`
2.77 sobre marfil; círculo de latón de "Escanear" sobre carbón 2.57 (el icono blanco sobre latón da
5.66). Bordes de tarjeta `border` (1.40) son decorativos: la tarjeta no es un control.

### Pendiente (fase 2)

Hecho en la fase 1: tokens, fuentes, `components/ui/*`, shell, inicio del panel y agenda (día, semana,
filtro, detalle de cita). El resto hereda tokens y componentes, pero aún tiene clases de paleta fija de
Tailwind (`zinc-*`, `amber-*`, `bg-white`…) o maquetación sin revisar:

- Portada `src/app/page.tsx` (titulares calibrados para la Archivo condensada; con Fraunces quedan anchos)
  y páginas públicas `(public)/n/[slug]`, `(auth)`, `(customer)` (mis tarjetas), `cuenta`.
- Panel: `escanear` (scan-station, qr-scanner), `clientes` y ficha, `tarjetas`, `equipo`, `reportes`,
  `agenda/indicadores`, `agenda/nueva` y `sin-cita` (booking-form), `configuracion` (image-upload),
  `promociones` (composer, prepare-button, recipient-list), `programas`, `barberia`, `qr`, `actividad`,
  `suscripcion`, selector `panel/page.tsx`.
- Admin (`admin/negocios`, `admin/usuarios`), `components/audit/audit-table.tsx`,
  `components/business/subscription.tsx`, `components/cards/add-to-wallet.tsx` (botones oficiales de
  Wallet: respetar sus guías de marca).
- Toasts de `sonner` (`richColors`): siguen con su paleta propia.
