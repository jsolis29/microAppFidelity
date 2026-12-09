"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { CheckboxField, TextField } from "@/components/ui/form-fields";
import { Alert } from "@/components/ui/misc";
import { joinProgramAction, type JoinOutcome } from "@/app/(customer)/actions";
import { textOn } from "@/lib/color";

// Botón con el color del negocio y texto legible encima (blanco o grafito según contraste).
export function JoinForm({ slug, programId, businessName, terms, accent }: { slug: string; programId: string; businessName: string; terms: string | null; accent: string }) {
  const [checkEmail, setCheckEmail] = useState(false);
  const action = joinProgramAction.bind(null, slug, programId);
  if (checkEmail) {
    return (
      <Alert tone="success">
        Ya tenías una cuenta con ese correo. Emitimos tu tarjeta y te enviamos un enlace para verla en este teléfono. Revisa tu bandeja de entrada.
      </Alert>
    );
  }
  return (
    <ActionForm<JoinOutcome>
      action={action}
      onSuccess={(d) => {
        if (d.checkEmail) setCheckEmail(true);
      }}
    >
      <TextField label="Tu nombre" name="name" autoComplete="given-name" required autoFocus />
      <TextField label="Correo electrónico" name="email" type="email" inputMode="email" autoComplete="email" hint="Para recuperar tu tarjeta si cambias de teléfono." required />
      <TextField label="Teléfono (opcional)" name="phone" type="tel" inputMode="tel" autoComplete="tel" />
      {terms ? (
        <details className="rounded-md bg-muted/60 p-3 text-xs">
          <summary className="cursor-pointer font-medium">Condiciones del programa</summary>
          <p className="mt-2 whitespace-pre-line">{terms}</p>
        </details>
      ) : null}
      <CheckboxField
        name="acceptTerms"
        label={
          <>
            Acepto los <Link href="/legal/terminos" className="underline" target="_blank">términos</Link> y la{" "}
            <Link href="/legal/privacidad" className="underline" target="_blank">política de privacidad</Link>.
          </>
        }
      />
      <CheckboxField name="marketingOptIn" label={`Quiero recibir novedades de ${businessName}.`} />
      <SubmitButton size="lg" className="w-full" style={{ background: accent, color: textOn(accent) }} pendingText="Creando tu tarjeta…">
        Obtener mi tarjeta
      </SubmitButton>
    </ActionForm>
  );
}
