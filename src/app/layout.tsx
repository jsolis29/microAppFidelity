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

export const metadata: Metadata = {
  title: { default: "MiClubCR", template: "%s · MiClubCR" },
  description: "Tarjetas de sellos digitales y agenda de citas en línea para negocios locales, compatibles con Apple Wallet y Google Wallet.",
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
