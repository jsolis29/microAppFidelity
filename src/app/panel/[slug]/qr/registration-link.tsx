"use client";

import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Acceso directo al enlace de registro: se abre o se copia sin mostrar la URL completa. */
export function RegistrationLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-2 print:hidden">
      <Button asChild variant="link" size="sm">
        <a href={url} target="_blank" rel="noopener noreferrer" title={url} data-testid="registration-link">
          <ExternalLink /> Abrir enlace de registro
        </a>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <Check /> : <Copy />} {copied ? "Copiado" : "Copiar enlace"}
      </Button>
    </div>
  );
}
