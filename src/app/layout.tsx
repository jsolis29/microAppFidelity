import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SelloClub", template: "%s · SelloClub" },
  description: "Tarjetas de sellos digitales para negocios locales, compatibles con Apple Wallet y Google Wallet.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#18181b" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Lectura de cabeceras: fuerza render dinámico para aplicar el nonce de la CSP (ver src/proxy.ts).
  await headers();
  return (
    <html lang="es">
      <body className="min-h-dvh">
        {children}
        <Toaster position="top-center" richColors closeButton />
      </body>
    </html>
  );
}
