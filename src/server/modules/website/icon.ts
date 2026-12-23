/**
 * Ícono del sitio web (favicon): el logo del negocio centrado en un cuadrado, sin deformarlo. Un logo ancho (por
 * ejemplo un nombre en letra cursiva) queda completo, con margen arriba y abajo.
 * - Pestaña del navegador: 256 px con fondo transparente.
 * - Apple (pantalla de inicio de iPhone): 180 px con fondo blanco y margen, porque iOS pinta de negro lo transparente.
 */
import sharp, { type Sharp } from "sharp";

export const ICON_SIZE = 256;
export const APPLE_ICON_SIZE = 180;
const APPLE_PADDING = 0.12;

export async function renderSiteIcon(logo: Buffer, opts: { apple?: boolean } = {}): Promise<Buffer> {
  const size = opts.apple ? APPLE_ICON_SIZE : ICON_SIZE;
  const inner = opts.apple ? Math.round(size * (1 - 2 * APPLE_PADDING)) : size;
  const background = opts.apple ? { r: 255, g: 255, b: 255, alpha: 1 } : { r: 0, g: 0, b: 0, alpha: 0 };
  const fit = (input: Sharp) => input.resize(inner, inner, { fit: "contain", background }).png().toBuffer();
  let fitted: Buffer;
  try {
    // Sin el margen que traen muchos logos: se ve más grande en la pestaña.
    fitted = await fit(sharp(logo, { limitInputPixels: 40_000_000 }).trim({ threshold: 1 }));
  } catch {
    // Un logo de un solo color no tiene qué recortar: va tal cual.
    fitted = await fit(sharp(logo, { limitInputPixels: 40_000_000 }));
  }
  const pad = (size - inner) / 2;
  let image = sharp(fitted);
  if (pad > 0) image = image.extend({ top: Math.floor(pad), bottom: Math.ceil(pad), left: Math.floor(pad), right: Math.ceil(pad), background });
  if (opts.apple) image = image.flatten({ background: "#ffffff" });
  return image.png({ compressionLevel: 9 }).toBuffer();
}
