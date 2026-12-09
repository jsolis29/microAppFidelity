import sharp from "sharp";

export const dynamic = "force-static";

/**
 * Logo genérico (PNG 660×660) para pases de Google Wallet cuando el negocio no subió
 * logo ni icono: Google exige `programLogo` en la clase de lealtad.
 */
export async function GET() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="660" height="660">
    <rect width="660" height="660" fill="#1f2937"/>
    <path d="M330 150 L370 290 L510 330 L370 370 L330 510 L290 370 L150 330 L290 290 Z" fill="#ffffff"/>
  </svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
}
