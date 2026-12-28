"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { UserPlus, X } from "lucide-react";
import * as React from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { CheckboxField, TextField } from "@/components/ui/form-fields";
import { createCustomerAction } from "../actions";

/**
 * "Nuevo cliente" desde la lista (registro en el local): cédula + correo + nombre + teléfono, con la aceptación de los
 * términos en persona. Solo OWNER y MANAGER. Abre un modal con el formulario; al crearlo, lleva a la ficha del cliente.
 */
export function NewCustomer({ slug }: { slug: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button type="button" variant="outline">
          <UserPlus className="size-4" /> Nuevo cliente
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 grid max-h-[85dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <Dialog.Title className="type-title text-xl">Nuevo cliente</Dialog.Title>
            <Dialog.Close className="grid size-9 shrink-0 place-items-center rounded-full border border-border hover:bg-muted" aria-label="Cerrar">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-muted-foreground">
            Queda registrado en este negocio y lo encuentras en tus próximas citas y en caja.
          </Dialog.Description>
          <ActionForm<{ profileId: string; created: boolean }>
            action={createCustomerAction.bind(null, slug)}
            redirectTo={(d) => `/panel/${slug}/clientes/${d.profileId}`}
            className="grid gap-3"
          >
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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
