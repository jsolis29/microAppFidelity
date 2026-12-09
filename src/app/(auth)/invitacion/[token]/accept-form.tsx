"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { acceptInvitationAction } from "../../actions";

export function AcceptInvitationForm({ token, accountExists }: { token: string; accountExists: boolean }) {
  return (
    <ActionForm action={acceptInvitationAction} redirectTo={(to) => to} successMessage="¡Bienvenido al equipo!">
      <input type="hidden" name="token" value={token} />
      {accountExists ? (
        <TextField label="Contraseña de tu cuenta" name="password" type="password" autoComplete="current-password" hint="Ya tienes una cuenta con este correo." required />
      ) : (
        <>
          <TextField label="Tu nombre" name="name" autoComplete="name" required />
          <TextField label="Crea una contraseña" name="password" type="password" autoComplete="new-password" hint="Mínimo 10 caracteres." required />
        </>
      )}
      <SubmitButton className="w-full">Aceptar invitación</SubmitButton>
    </ActionForm>
  );
}
