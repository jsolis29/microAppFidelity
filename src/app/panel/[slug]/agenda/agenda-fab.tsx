import Link from "next/link";
import { Plus } from "lucide-react";
import { t } from "@/i18n";

/** Botón flotante (solo móvil) para crear una cita rápido con el pulgar. En escritorio están los botones de la cabecera. */
export function AgendaFab({ href }: { href: string }) {
  return (
    <Link
      href={href}
      aria-label={t.agenda.newAppointment}
      className="fixed right-5 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg transition-transform hover:scale-105 active:scale-95 motion-reduce:transition-none md:hidden"
    >
      <Plus className="size-6" />
    </Link>
  );
}
