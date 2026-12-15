"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { adjustStampsAction } from "../../actions";

/** Corrección manual con motivo obligatorio (queda en el libro de sellos y en auditoría). */
export function AdjustStamps({ slug, cardId }: { slug: string; cardId: string }) {
  const [key, setKey] = useState(() => crypto.randomUUID().replace(/-/g, ""));
  return (
    <details className="rounded-md border border-border px-3 open:pb-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">Ajustar sellos manualmente</summary>
      <ActionForm
        action={adjustStampsAction.bind(null, slug, cardId)}
        successMessage="Ajuste registrado"
        resetOnSuccess
        onSuccess={() => setKey(crypto.randomUUID().replace(/-/g, ""))}
        className="mt-3 sm:grid-cols-[120px_1fr_auto] sm:items-end"
      >
        <input type="hidden" name="idempotencyKey" value={key} />
        <TextField label="Cambio" name="delta" type="number" placeholder="+1 / -1" required />
        <TextField label="Motivo" name="reason" placeholder="Ej.: sello no registrado en caja" required />
        <SubmitButton variant="outline">Aplicar</SubmitButton>
      </ActionForm>
    </details>
  );
}
