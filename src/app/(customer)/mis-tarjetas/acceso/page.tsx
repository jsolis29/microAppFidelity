"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { BackLink } from "@/components/ui/back-link";
import { TextField } from "@/components/ui/form-fields";
import { Alert } from "@/components/ui/misc";
import { t } from "@/i18n";
import { requestAccessAction } from "../../actions";

export default function CustomerAccessPage() {
  const [sent, setSent] = useState(false);
  return (
    <>
      <BackLink href="/">{t.nav.backHome}</BackLink>
      <div className="rounded-lg border border-border bg-surface p-6">
        <h1 className="type-display text-3xl">Ver mis tarjetas</h1>
        <p className="mb-5 mt-1 text-sm text-muted-foreground">Sin contraseñas: te enviamos un enlace de acceso a tu correo.</p>
        {sent ? (
          <Alert tone="success">Si tienes tarjetas con ese correo, recibirás un enlace en unos minutos.</Alert>
        ) : (
          <ActionForm action={requestAccessAction} onSuccess={() => setSent(true)}>
            <TextField label="Correo electrónico" name="email" type="email" inputMode="email" autoComplete="email" required />
            <SubmitButton size="lg" className="w-full" pendingText="Enviando…">
              Enviarme el enlace
            </SubmitButton>
          </ActionForm>
        )}
      </div>
    </>
  );
}
