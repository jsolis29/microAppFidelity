"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { inviteOwnerAction } from "../../actions";

/** Reenvía la invitación de propietario (p. ej. si la anterior venció). */
export function InviteOwner({ businessId }: { businessId: string }) {
  return (
    <ActionForm action={inviteOwnerAction.bind(null, businessId)} successMessage="Invitación enviada" resetOnSuccess className="sm:grid-cols-[1fr_auto] sm:items-end">
      <input type="hidden" name="role" value="OWNER" />
      <TextField label="Invitar propietario" name="email" type="email" required />
      <SubmitButton>Enviar invitación</SubmitButton>
    </ActionForm>
  );
}
