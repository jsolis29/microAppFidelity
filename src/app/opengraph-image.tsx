import { ImageResponse } from "next/og";

// Imagen que se ve al compartir cualquier enlace de MiClubCR (WhatsApp, redes, buscadores). Por convención de
// Next, este archivo en la raíz de /app aplica a todas las rutas; una página puede sobreescribirla con la suya.
// Nota: la fuente por defecto de next/og no garantiza las tildes, así que el texto va sin ellas.
export const runtime = "nodejs";
export const alt = "MiClubCR - Tarjetas de sellos digitales y agenda de citas para negocios locales";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Colores de marca (globals.css @theme).
const BG = "#f6f1ea";
const SURFACE = "#fffdf9";
const FG = "#1f2a37";
const BRASS = "#8b5e14";
const MUTED = "#6b6459";
const BORDER = "#e2d7c5";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: BG,
          padding: 80,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 72,
              height: 72,
              borderRadius: 20,
              background: BRASS,
              color: SURFACE,
              fontSize: 44,
              fontWeight: 700,
            }}
          >
            M
          </div>
          <div style={{ fontSize: 44, fontWeight: 700, color: FG }}>MiClubCR</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 68, fontWeight: 700, color: FG, lineHeight: 1.1, maxWidth: 900 }}>
            Tarjetas de sellos y agenda para tu negocio
          </div>
          <div style={{ fontSize: 34, color: MUTED, maxWidth: 940, lineHeight: 1.3 }}>
            Fideliza con tarjetas digitales y recibe reservas en linea. Sin que tus clientes descarguen apps.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "14px 26px",
              borderRadius: 999,
              background: SURFACE,
              border: `2px solid ${BORDER}`,
              color: BRASS,
              fontSize: 28,
              fontWeight: 600,
            }}
          >
            Apple Wallet + Google Wallet
          </div>
          <div style={{ fontSize: 28, color: MUTED }}>miclubcr.com</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
