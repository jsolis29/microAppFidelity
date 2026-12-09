import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import { headers } from "next/headers";
import { Toaster } from "sonner";
import "./globals.css";

// Una sola familia variable: ancho normal para leer, condensada (wdth 75) para titulares,
// como la rotulación de los sellos de goma. Se autoaloja en el build (sin peticiones a Google en runtime).
const archivo = Archivo({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

export const metadata: Metadata = {
  title: { default: "SelloClub", template: "%s · SelloClub" },
  description: "Tarjetas de sellos digitales para negocios locales, compatibles con Apple Wallet y Google Wallet.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#5a2d82" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Lectura de cabeceras: fuerza render dinámico para aplicar el nonce de la CSP (ver src/proxy.ts).
  await headers();
  return (
    <html lang="es" className={archivo.variable}>
      <body className="min-h-dvh">
        {children}
        <Toaster position="top-center" richColors closeButton />
      </body>
    </html>
  );
}
