# Landing pages (sitio web del negocio)

El super admin activa el sitio en **Admin → Negocios → [negocio] → Sitio web**, le pone el dominio y edita el
contenido. La página se sirve en `/sitio/<slug>` (vista previa) y en el dominio propio del negocio
(`src/proxy.ts` reescribe `esteticapatitos.com/…` a `/sitio/esteticapatitos.com/…`).

```
src/landing/
  registry.ts            id de plantilla → componente
  types.ts               LandingProps (lo que recibe toda plantilla)
  shared/                reglas y piezas comunes (secciones con contenido, color legible, barra móvil,
                         formulario de agendar, fila de sellos)
  templates/clasica/     general y sencilla; sections/ se puede reutilizar
  templates/barberia/    oscura, alto contraste, Oswald
  templates/spa/         clara y serena, Lora + Raleway
  templates/restaurante/ crema cálido, Playfair Display + Karla, menú tipo carta
  custom/<cliente>/      plantillas a la medida
  custom/sirius/         Sirius Clínica & Spa: mármol, dorado y rosa palo, Bodoni Moda + Jost
```

## Las plantillas

| Plantilla | Estilo | Detalles |
|---|---|---|
| `clasica` | Neutra, con los colores del negocio | La más simple |
| `barberia` | Carbón y marfil, titulares condensados en mayúsculas | Franjas de poste de barbería, precios destacados |
| `spa` | Arena y marfil, bordes muy redondeados | Tratamientos en tarjetas, pasos para reservar |
| `restaurante` | Crema cálido, serif elegante | Menú con puntos entre plato y precio, adelanto de la carta en el inicio (escritorio), tarjeta en franja oscura |

### A la medida

| Plantilla | Cliente | Detalles |
|---|---|---|
| `sirius` | Sirius Clínica & Spa | Sigue sus piezas de Instagram: fondo de mármol, titulares Bodoni con degradado dorado, mayúsculas finas espaciadas, servicios con etiqueta rosa palo y precio en cápsula blanca, WhatsApp grande en rosa. Sin barra fija abajo en el móvil (pedido del cliente). Paleta fija (no usa los colores de marca). Nombres de servicio cortos ("Spa Premium") y el detalle en la descripción (el nombre admite 80 caracteres) |

Todas (salvo `clasica`) tienen menú fijo arriba, barra fija abajo en el móvil con la acción principal (reservar, o
WhatsApp o llamar) y "Mi tarjeta", íconos SVG (no emojis), toques de 44 px mínimo y desplazamiento suave que respeta
"reducir movimiento". Cada sección se oculta si no tiene contenido.

**Ícono (favicon):** lo pone la página (`src/app/(public)/sitio/[site]/page.tsx`), no la plantilla: el Icono cuadrado del
negocio, si no su logo, si no su inicial (`/api/sites/<sitio>/icon`). Para que se vea bien en la pestaña, conviene subir el
Icono (Admin → negocio → Icono): un logo ancho queda muy pequeño a 16 px.

**Colores:** cada plantilla tiene su fondo y su texto. El color de marca resalta botones, precios y sellos solo si se
lee sobre ese fondo (`accentOn`, contraste 3:1); si ni el principal ni el secundario llegan, usa el color de reserva
de la plantilla. Las fuentes se cargan con `next/font` (se alojan en el propio servidor, como pide la CSP).

**Grupos de servicios:** en el formulario del admin, una línea `# Entradas` abre un grupo y `#` solo lo cierra.
Las plantillas nuevas muestran cada grupo con su título.

## Contenido vs. diseño

- **Contenido** (textos, servicios, horario, contacto): en la base de datos (`business_settings.website_content`),
  validado con `websiteContentSchema` (`src/server/modules/website/domain.ts`). Se cambia desde el admin, sin deploy.
- **Diseño**: en el código. Logo y colores salen de la marca del negocio.

## Crear una plantilla a la medida

1. Copiar la plantilla más parecida (por ejemplo `templates/spa`) a `custom/<id>` (por ejemplo
   `custom/estetica-patitos`) y cambiar lo necesario. Las piezas de `shared/` se reutilizan tal cual.
2. Agregar `<id>` a `TEMPLATE_IDS` en `src/server/modules/website/domain.ts` y su nombre en
   `t.website.templates` (`src/i18n/es.ts`).
3. Registrarla en `registry.ts` (TypeScript avisa si falta). `tests/unit/landing-templates.test.ts` la prueba sola:
   recorre todas las de `TEMPLATE_IDS` (si usa otra fuente de `next/font/google`, agrégala al mock de esa prueba).
4. En el admin, elegir la plantilla en el negocio.

Si el cliente necesita campos nuevos (por ejemplo una galería), se agregan a `websiteContentSchema` y al formulario
del admin, con sus pruebas.

## Reglas

- Solo `<a>` normales (anclas o URL absolutas), nunca `next/link`: la precarga de `next/link` no pasa por la
  reescritura del dominio propio.
- La tarjeta de fidelidad se obtiene en SelloClub (`APP_URL/n/<slug>/p/<programa>`), donde viven la sesión del
  cliente, los enlaces de acceso y los pases de Wallet. Agendar funciona dentro de la landing.
- Imágenes y scripts solo del mismo origen (CSP `'self'`). Para fotos, subirlas al almacenamiento de la app.
