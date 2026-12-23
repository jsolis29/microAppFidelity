# Landing pages (sitio web del negocio)

El super admin activa el sitio en **Admin → Negocios → [negocio] → Sitio web**, le pone el dominio y edita el
contenido. La página se sirve en `/sitio/<slug>` (vista previa) y en el dominio propio del negocio
(`src/proxy.ts` reescribe `esteticapatitos.com/…` a `/sitio/esteticapatitos.com/…`).

```
src/landing/
  registry.ts            id de plantilla → componente
  types.ts               LandingProps (lo que recibe toda plantilla)
  templates/clasica/     plantilla general; sections/ se puede reutilizar
  custom/<cliente>/      plantillas a la medida
```

## Contenido vs. diseño

- **Contenido** (textos, servicios, horario, contacto): en la base de datos (`business_settings.website_content`),
  validado con `websiteContentSchema` (`src/server/modules/website/domain.ts`). Se cambia desde el admin, sin deploy.
- **Diseño**: en el código. Logo y colores salen de la marca del negocio.

## Crear una plantilla a la medida

1. Copiar `templates/clasica` a `custom/<id>` (por ejemplo `custom/estetica-patitos`) y cambiar lo necesario.
   Las secciones de `templates/clasica/sections` se pueden importar tal cual.
2. Agregar `<id>` a `TEMPLATE_IDS` en `src/server/modules/website/domain.ts` y su nombre en
   `t.website.templates` (`src/i18n/es.ts`).
3. Registrarla en `registry.ts` (TypeScript avisa si falta).
4. En el admin, elegir la plantilla en el negocio.

Si el cliente necesita campos nuevos (por ejemplo una galería), se agregan a `websiteContentSchema` y al formulario
del admin, con sus pruebas.

## Reglas

- Solo `<a>` normales (anclas o URL absolutas), nunca `next/link`: la precarga de `next/link` no pasa por la
  reescritura del dominio propio.
- La tarjeta de fidelidad se obtiene en SelloClub (`APP_URL/n/<slug>/p/<programa>`), donde viven la sesión del
  cliente, los enlaces de acceso y los pases de Wallet. Agendar funciona dentro de la landing.
- Imágenes y scripts solo del mismo origen (CSP `'self'`). Para fotos, subirlas al almacenamiento de la app.
