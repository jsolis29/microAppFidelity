import { ImageResponse } from "next/og";
import { textOn } from "@/lib/color";
import { getSiteIconSource } from "@/server/modules/website/service";

// Imagen que se ve al compartir el sitio de un negocio: su nombre sobre su color de marca. Sustituye a la imagen OG
// de la plataforma en /sitio/[site]. Sin tildes: la fuente por defecto de next/og no las garantiza.
export const runtime = "nodejs";
export const alt = "Sitio del negocio";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BRASS = "#8b5e14";
const isHex = (c: string | null | undefined): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c);

export default async function OpengraphImage({ params }: { params: Promise<{ site: string }> }) {
  const site = await getSiteIconSource((await params).site);
  const bg = isHex(site?.primaryColor) ? site!.primaryColor : BRASS;
  const fg = textOn(bg);
  const name = site?.name ?? "MiClubCR";
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 28,
          background: bg,
          color: fg,
          padding: 90,
        }}
      >
        <div style={{ fontSize: name.length > 24 ? 72 : 96, fontWeight: 700, lineHeight: 1.05 }}>{name}</div>
        <div style={{ fontSize: 38, opacity: 0.85 }}>Fidelidad y reservas en linea</div>
      </div>
    ),
    { ...size },
  );
}
