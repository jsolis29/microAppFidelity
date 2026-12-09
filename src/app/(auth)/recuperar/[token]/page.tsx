"use client";

import Link from "next/link";
import { use, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { Alert } from "@/components/ui/misc";
import { resetPasswordAction } from "../../actions";

export default function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <Alert tone="success">
        Contraseña actualizada. Cerramos tus sesiones abiertas por seguridad.{" "}
        <Link href="/entrar" className="font-medium underline">Entrar</Link>
      </Alert>
    );
  }
  return (
    <>
      <h1 className="type-display mb-5 text-3xl">Nueva contraseña</h1>
      <ActionForm action={resetPasswordAction} onSuccess={() => setDone(true)}>
        <input type="hidden" name="token" value={token} />
        <TextField label="Nueva contraseña" name="password" type="password" autoComplete="new-password" hint="Mínimo 10 caracteres." required />
        <TextField label="Repite la contraseña" name="confirm" type="password" autoComplete="new-password" required />
        <SubmitButton className="w-full">Guardar contraseña</SubmitButton>
      </ActionForm>
    </>
  );
}
