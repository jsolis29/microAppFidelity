"use client";

import { UserPlus } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { CheckboxField, TextField } from "@/components/ui/form-fields";
import { createCustomerAction } from "../actions";

/**
 * "Nuevo cliente" desde la lista (registro en el local): cédula + correo + nombre + teléfono, con la aceptación de los
 * términos en persona. Solo OWNER y MANAGER. Al crearlo, lleva a la ficha del cliente.
 */
export function NewCustomer({ slug }: { slug: string }) {
  return (
    <details className="rounded-md border border-border bg-surface px-4 open:pb-4">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 py-3 text-sm font-medium">
        <UserPlus className="size-4" /> Nuevo cliente
      </summary>
      <ActionForm<{ profileId: string; created: boolean }>
        action={createCustomerAction.bind(null, slug)}
        redirectTo={(d) => `/panel/${slug}/clientes/${d.profileId}`}
        className="grid gap-3 sm:max-w-md"
      >
        <p className="text-sm text-muted-foreground">Queda registrado en este negocio y lo encuentras en tus próximas citas y en caja.</p>
        <TextField label="Nombre" name="name" autoComplete="off" minLength={2} maxLength={100} required />
        <TextField label="Cédula" name="cedula" inputMode="numeric" autoComplete="off" hint="Cédula física (9 dígitos) o DIMEX (11 o 12). Es como lo identificas en el negocio." required />
        <TextField label="Correo" name="email" type="email" inputMode="email" maxLength={254} autoComplete="off" hint="Con su correo el cliente entra a Mis tarjetas." required />
        <TextField label="Teléfono (opcional)" name="phone" type="tel" inputMode="tel" maxLength={30} autoComplete="off" />
        <CheckboxField
          name="acceptTerms"
          label={
            <>
              El cliente aceptó los{" "}
              <a href="/legal/terminos" target="_blank" className="underline underline-offset-2">términos</a> y la{" "}
              <a href="/legal/privacidad" target="_blank" className="underline underline-offset-2">política de privacidad</a>.
            </>
          }
        />
        <SubmitButton>Crear cliente</SubmitButton>
      </ActionForm>
    </details>
  );
}
