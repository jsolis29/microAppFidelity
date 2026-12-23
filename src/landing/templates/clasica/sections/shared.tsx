import type { ReactNode } from "react";
import { textOn } from "@/lib/color";
import { cn } from "@/lib/utils";

export function Section({ id, title, children, muted }: { id?: string; title: string; children: ReactNode; muted?: boolean }) {
  return (
    <section id={id} className={cn("scroll-mt-4 px-5 py-12 sm:py-16", muted && "bg-surface")} aria-labelledby={id ? `${id}-titulo` : undefined}>
      <div className="mx-auto max-w-5xl">
        <h2 id={id ? `${id}-titulo` : undefined} className="type-title mb-6 text-[1.75rem] sm:text-[2rem]">
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

/** Botón-enlace con el color del negocio y texto legible encima. */
export function BrandLink({ href, color, children, outline, external }: { href: string; color: string; children: ReactNode; outline?: boolean; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="inline-flex min-h-12 items-center justify-center rounded-md px-6 text-base font-semibold transition-opacity hover:opacity-90"
      style={outline ? { border: `2px solid ${color}`, color } : { background: color, color: textOn(color) }}
    >
      {children}
    </a>
  );
}
