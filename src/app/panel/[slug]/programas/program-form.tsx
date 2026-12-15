"use client";

import { ActionForm, SubmitButton, type FormAction } from "@/components/ui/action-form";
import { SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";

export interface ProgramDefaults {
  name?: string;
  description?: string | null;
  stampIcon?: string;
  stampsRequired?: number;
  rewardDescription?: string;
  terms?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  status?: string;
  maxCards?: number | null;
  afterRedeem?: string;
  maxStampsPerDay?: number | null;
  cardExpiryDays?: number | null;
  rewardExpiryDays?: number | null;
}

export function ProgramForm<T>({
  action,
  defaults = {},
  lockStamps,
  submitLabel,
  redirectPrefix,
}: {
  action: FormAction<T>;
  defaults?: ProgramDefaults;
  lockStamps?: boolean;
  submitLabel: string;
  /** Prefijo de redirección tras éxito: `${prefijo}${resultado}` (serializable desde el servidor). */
  redirectPrefix?: string;
}) {
  return (
    <ActionForm action={action} successMessage="Programa guardado" redirectTo={redirectPrefix ? (d: T) => `${redirectPrefix}${String(d)}` : undefined}>
      <section className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nombre del programa" name="name" defaultValue={defaults.name} placeholder="Café gratis" required />
        <TextField label="Icono del sello" name="stampIcon" defaultValue={defaults.stampIcon ?? "☕"} hint="Un emoji: ☕ ✂️ 🍦 🥐 🚗" maxLength={8} />
        <TextAreaField className="sm:col-span-2" label="Descripción" name="description" defaultValue={defaults.description ?? ""} placeholder="Compra 9 cafés y recibe el décimo gratis." />
        <TextField
          label="Sellos requeridos"
          name="stampsRequired"
          type="number"
          min={1}
          max={50}
          defaultValue={defaults.stampsRequired ?? 9}
          readOnly={lockStamps}
          hint={lockStamps ? "Bloqueado: el programa ya tiene tarjetas emitidas." : undefined}
          required
        />
        <TextField label="Recompensa" name="rewardDescription" defaultValue={defaults.rewardDescription} placeholder="1 café gratis" required />
      </section>
      <section className="grid gap-4 border-t border-divider pt-4 sm:grid-cols-2">
        <SelectField
          label="Estado"
          name="status"
          defaultValue={defaults.status ?? "DRAFT"}
          options={[
            { value: "DRAFT", label: "Borrador (no visible)" },
            { value: "ACTIVE", label: "Activo" },
            { value: "INACTIVE", label: "Inactivo" },
          ]}
        />
        <SelectField
          label="Al canjear la recompensa"
          name="afterRedeem"
          defaultValue={defaults.afterRedeem ?? "RESET_CYCLE"}
          options={[
            { value: "RESET_CYCLE", label: "Reiniciar la misma tarjeta" },
            { value: "NEW_CARD", label: "Emitir una tarjeta nueva" },
          ]}
        />
        <TextField label="Fecha de inicio" name="startsAt" type="date" defaultValue={defaults.startsAt ?? ""} />
        <TextField label="Fecha de fin (opcional)" name="endsAt" type="date" defaultValue={defaults.endsAt ?? ""} />
      </section>
      <details className="rounded-md border border-border px-3 open:pb-3">
        <summary className="cursor-pointer py-3 text-sm font-medium">Reglas avanzadas</summary>
        <div className="mt-1 grid gap-4 sm:grid-cols-2">
          <TextField label="Máximo de sellos por día" name="maxStampsPerDay" type="number" min={1} defaultValue={defaults.maxStampsPerDay ?? ""} hint="Vacío = sin límite." />
          <TextField label="Límite de tarjetas" name="maxCards" type="number" min={1} defaultValue={defaults.maxCards ?? ""} hint="Vacío = ilimitadas." />
          <TextField label="La tarjeta vence tras N días sin visitas" name="cardExpiryDays" type="number" min={1} defaultValue={defaults.cardExpiryDays ?? ""} hint="Vacío = no vence." />
          <TextField label="La recompensa vence N días después de obtenerla" name="rewardExpiryDays" type="number" min={1} defaultValue={defaults.rewardExpiryDays ?? ""} hint="Vacío = no vence." />
        </div>
      </details>
      <TextAreaField label="Términos y condiciones del programa" name="terms" defaultValue={defaults.terms ?? ""} rows={4} />
      <div className="flex justify-end">
        <SubmitButton>{submitLabel}</SubmitButton>
      </div>
    </ActionForm>
  );
}
