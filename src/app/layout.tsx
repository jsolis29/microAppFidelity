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
  title: { default: "SelloClub", template: "%s · SelloClub" },
  description: "Tarjetas de sellos digitales para negocios locales, compatibles con Apple Wallet y Google Wallet.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: THEME.background };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Lectura de cabeceras: fuerza render dinámico para aplicar el nonce de la CSP (ver src/proxy.ts).
  await headers();
  return (
    <html lang="es" className={`${fraunces.variable} ${inter.variable}`}>
      <body className="min-h-dvh">
        {children}
        <Toaster position="top-center" richColors closeButton />
      </body>
    </html>
  );
}
