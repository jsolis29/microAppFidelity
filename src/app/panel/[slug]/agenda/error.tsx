"use client";

import { TriangleAlert } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { t } from "@/i18n";

/** Límite de error de la agenda: muestra un aviso con "Reintentar" en vez de romper la pantalla. */
export default function AgendaError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <EmptyState
      icon={<TriangleAlert className="size-6" />}
      title={t.agenda.errorTitle}
      description={t.agenda.errorHint}
      action={
        <Button type="button" onClick={reset}>
          {t.agenda.retry}
        </Button>
      }
    />
  );
}
