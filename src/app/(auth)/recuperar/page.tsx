"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { Alert } from "@/components/ui/misc";
import { requestResetAction } from "../actions";

export default function RecoverPage() {
  const [sent, setSent] = useState(false);
  return (
    <>
      <h1 className="type-display text-3xl">Recuperar acceso</h1>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">Te enviaremos un enlace para crear una nueva contraseña.</p>
      {sent ? (
        <Alert tone="success">Si el correo está registrado, recibirás un enlace en unos minutos. Revisa también la carpeta de spam.</Alert>
      ) : (
        <ActionForm action={requestResetAction} onSuccess={() => setSent(true)}>
          <TextField label="Correo electrónico" name="email" type="email" autoComplete="email" required />
          <SubmitButton pendingText="Enviando…" className="w-full">
            Enviar enlace
          </SubmitButton>
        </ActionForm>
      )}
    </>
  );
}
