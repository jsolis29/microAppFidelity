/**
 * Copia en JS de los colores del tema "Barbería clásica" (src/app/globals.css, @theme) para los sitios
 * donde no llega una clase ni `var()`: metadatos (`theme-color`), atributos SVG de gráficos y filtros.
 * Mantener sincronizado con globals.css (y medir el contraste en docs/DESIGN.md).
 * No usar para colores de marca de un negocio: esos vienen de su configuración.
 */
export const THEME = {
  background: "#f6f1ea",
  surface: "#fffdf9",
  foreground: "#1f2a37",
  mutedForeground: "#6b6257",
  border: "#e2d7c5",
  divider: "#eee6d8",
  charcoal: "#1f2a37",
  brass: "#8b5e14",
  /** Serie de gráficos: latón (5.6:1 sobre marfil, también vale como elemento no textual ≥ 3:1). */
  chartSeries: "#8b5e14",
} as const;
