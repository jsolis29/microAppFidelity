// Área del cliente sin la marca de la plataforma: el cliente conoce al negocio, no a MiClubCR. Cada pantalla trae su
// propio enlace para volver.

// Datos personales del cliente: fuera de los buscadores.
export const metadata = { robots: { index: false, follow: false } };

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <main className="mx-auto max-w-md px-4 pb-12 pt-4">{children}</main>
    </div>
  );
}
