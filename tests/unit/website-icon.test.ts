import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { APPLE_ICON_SIZE, ICON_SIZE, renderSiteIcon } from "@/server/modules/website/icon";

/** Logo de prueba: un rectángulo de color con margen transparente alrededor. */
async function logo(width: number, height: number, margin = 0): Promise<Buffer> {
  const inner = await sharp({ create: { width, height, channels: 4, background: { r: 184, g: 136, b: 46, alpha: 1 } } }).png().toBuffer();
  return sharp(inner)
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

const alphaAt = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * info.channels + 3];
};

describe("renderSiteIcon", () => {
  it("un logo ancho queda completo y centrado en un cuadrado transparente, sin su margen", async () => {
    const out = await renderSiteIcon(await logo(400, 100, 40));
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height, meta.format, meta.hasAlpha]).toEqual([ICON_SIZE, ICON_SIZE, "png", true]);
    // Recortado el margen, el logo (4:1) ocupa todo el ancho: transparente arriba, color en el centro y en los bordes laterales.
    expect(await alphaAt(out, 128, 5)).toBe(0);
    expect(await alphaAt(out, 128, 128)).toBe(255);
    expect(await alphaAt(out, 2, 128)).toBe(255);
  });

  it("el de iPhone es opaco con fondo blanco y margen", async () => {
    const out = await renderSiteIcon(await logo(300, 300), { apple: true });
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height]).toEqual([APPLE_ICON_SIZE, APPLE_ICON_SIZE]);
    const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    expect(px(3, 3)).toEqual([255, 255, 255]);
    expect(px(90, 90)).toEqual([184, 136, 46]);
    expect(await alphaAt(out, 3, 3)).toBe(255);
  });

  it("un logo de un solo color (nada que recortar) también sale", async () => {
    const out = await renderSiteIcon(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer());
    expect((await sharp(out).metadata()).width).toBe(ICON_SIZE);
  });
});
