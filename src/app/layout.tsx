import type { Metadata, Viewport } from "next";
import { Fraunces, Inter } from "next/font/google";
import { headers } from "next/headers";
import { Toaster } from "sonner";
import { THEME } from "@/lib/theme";
import "./globals.css";

// "Barbería clásica": Fraunces (serif con eje óptico) para titulares y cifras, Inter para leer.
// Se autoalojan en el build (sin peticiones a Google en runtime).
const fraunces = Fraunces({ subsets: ["latin", "latin-ext"], axes: ["opsz"], variable: "--font-fraunces", display: "swap" });
const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });

// Dominio canónico público (p. ej. https://miclubcr.com). metadataBase vuelve absolutas las URLs de canonical,
// Open Graph y la imagen para compartir; sin él, Google y las redes reciben rutas relativas.
const APP_URL = process.env.APP_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: { default: "MiClubCR · Tarjetas de sellos y agenda para tu negocio", template: "%s · MiClubCR" },
  description:
    "Programa de fidelización con tarjetas de sellos digitales y agenda de citas en línea para negocios locales en Costa Rica. Compatible con Apple Wallet y Google Wallet, sin que tus clientes descarguen apps.",
  applicationName: "MiClubCR",
  keywords: [
    "tarjetas de sellos digitales",
    "programa de fidelización",
    "programa de lealtad",
    "agenda de citas en línea",
    "reservas en línea",
    "Apple Wallet",
    "Google Wallet",
    "Costa Rica",
    "negocios locales",
    "cafetería",
    "barbería",
    "salón de belleza",
    "spa",
  ],
  authors: [{ name: "MiClubCR" }],
  creator: "MiClubCR",
  publisher: "MiClubCR",
  category: "business",
  // Las páginas privadas (panel, admin, cuenta, mis-tarjetas, acceso) fijan su propio robots noindex.
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  formatDetection: { telephone: false, email: false, address: false },
  openGraph: { type: "website", siteName: "MiClubCR", locale: "es_CR" },
  twitter: { card: "summary_large_image" },
};

// Toasts en la paleta: cada tipo usa su par *-soft/tono ya medido (docs/DESIGN.md). Sonner añade el icono
// de cada tipo, así que éxito y error se distinguen por icono + texto, no solo por color.
const TOAST_THEME = {
  fontFamily: "var(--font-sans)",
  "--border-radius": "var(--radius-md)",
  "--normal-bg": "var(--color-surface)",
  "--normal-border": "var(--color-border)",
  "--normal-text": "var(--color-foreground)",
  "--success-bg": "var(--color-success-soft)",
  "--success-border": "color-mix(in srgb, var(--color-success) 25%, transparent)",
  "--success-text": "var(--color-success)",
  "--error-bg": "var(--color-danger-soft)",
  "--error-border": "color-mix(in srgb, var(--color-danger) 25%, transparent)",
  "--error-text": "var(--color-danger)",
  "--warning-bg": "var(--color-warning-soft)",
  "--warning-border": "color-mix(in srgb, var(--color-warning) 25%, transparent)",
  "--warning-text": "var(--color-warning)",
  "--info-bg": "var(--color-info-soft)",
  "--info-border": "color-mix(in srgb, var(--color-info) 25%, transparent)",
  "--info-text": "var(--color-info)",
} as React.CSSProperties;

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: THEME.background };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Lectura de cabeceras: fuerza render dinámico para aplicar el nonce de la CSP (ver src/proxy.ts).
  await headers();
  return (
    <html lang="es" className={`${fraunces.variable} ${inter.variable}`}>
      <body className="min-h-dvh">
        {children}
        <Toaster position="top-center" richColors closeButton style={TOAST_THEME} />
      </body>
    </html>
  );
}
