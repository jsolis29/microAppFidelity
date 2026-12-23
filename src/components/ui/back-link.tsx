import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** Enlace "← Volver" al inicio de una pantalla; área táctil de 44 px. */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
      <ArrowLeft aria-hidden className="size-4" /> {children}
    </Link>
  );
}
