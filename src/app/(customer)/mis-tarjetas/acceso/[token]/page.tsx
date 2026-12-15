import { ConsumeAccess } from "./consume";

export const metadata = { title: "Acceder" };

/**
 * El token se consume con un POST explícito (botón) y no al cargar la página:
 * los escáneres de enlaces de los correos abren los links con GET y lo gastarían.
 */
export default async function ConsumeAccessPage({ params }: PageProps<"/mis-tarjetas/acceso/[token]">) {
  const { token } = await params;
  return (
    <div className="rounded-lg border border-border bg-surface p-6 text-center">
      <h1 className="type-display text-3xl">Acceder a tus tarjetas</h1>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">Confirma para abrir tus tarjetas en este dispositivo.</p>
      <ConsumeAccess token={token} />
    </div>
  );
}
