"use client";

import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { TextField } from "@/components/ui/form-fields";
import { loginAction } from "../actions";

export function LoginForm({ next }: { next?: string }) {
  return (
    <ActionForm action={loginAction}>
      <input type="hidden" name="next" value={next ?? ""} />
      <TextField label="Correo electrónico" name="email" type="email" autoComplete="email" required autoFocus />
      <TextField label="Contraseña" name="password" type="password" autoComplete="current-password" required />
      <SubmitButton pendingText="Entrando…" className="w-full">
        Entrar
      </SubmitButton>
      <Link href="/recuperar" className="inline-flex min-h-11 items-center justify-center text-sm text-muted-foreground hover:text-foreground hover:underline">
        ¿Olvidaste tu contraseña?
      </Link>
    </ActionForm>
  );
}
