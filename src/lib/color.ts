/** Utilidades de color sin dependencias (sirven en servidor y cliente). */

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Luminancia relativa WCAG 2.x. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export const INK_FALLBACK = "#1e1c24";

/** Texto legible (grafito o blanco) sobre un fondo dado. */
export function textOn(bg: string): string {
  return contrast(bg, "#ffffff") >= contrast(bg, INK_FALLBACK) ? "#ffffff" : INK_FALLBACK;
}

/**
 * Color de tinta para sellar sobre papel blanco: el color de marca con más contraste,
 * siempre que alcance 3:1 (objeto gráfico, WCAG 1.4.11); si ninguno llega, grafito.
 */
export function inkOn(paper: string, candidates: string[]): string {
  const best = candidates
    .filter((c) => /^#[0-9a-f]{6}$/i.test(c))
    .map((c) => ({ c, k: contrast(c, paper) }))
    .sort((a, b) => b.k - a.k)[0];
  return best && best.k >= 3 ? best.c : INK_FALLBACK;
}
