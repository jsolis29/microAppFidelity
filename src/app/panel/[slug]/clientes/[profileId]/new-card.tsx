"use client";

import { toast } from "sonner";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { SelectField } from "@/components/ui/form-fields";
import { createCardAction } from "../../actions";

/**
 * "Nueva tarjeta" en la ficha del cliente: lo inscribe en un programa activo (crea su tarjeta). Si ya tenía una tarjeta
 * activa en ese programa, el servidor devuelve esa misma (no duplica). Personal con permiso para sellar.
 */
export function NewCard({ slug, profileId, programs }: { slug: string; profileId: string; programs: { id: string; name: string; stampIcon: string }[] }) {
  return (
    <details className="rounded-md border border-border px-3 open:pb-3">
      <summary className="cursor-pointer py-3 text-sm font-medium">Nueva tarjeta</summary>
      <ActionForm<{ cardId: string }>
        action={createCardAction.bind(null, slug, profileId)}
        onSuccess={() => toast.success("Tarjeta lista")}
        className="mt-1 sm:grid-cols-[1fr_auto] sm:items-end"
      >
        <SelectField
          label="Programa"
          name="programId"
          defaultValue={programs[0]?.id}
          options={programs.map((p) => ({ value: p.id, label: `${p.stampIcon} ${p.name}` }))}
        />
        <SubmitButton variant="outline">Crear tarjeta</SubmitButton>
      </ActionForm>
    </details>
  );
}
