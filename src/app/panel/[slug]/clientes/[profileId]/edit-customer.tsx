"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Pencil, X } from "lucide-react";
import * as React from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/form-fields";
import { updateCustomerAction } from "../../actions";

/**
 * "Editar" en la ficha del cliente: abre el mismo formulario que "Nuevo cliente" pero con sus datos cargados, para
 * corregir nombre, cédula, correo y teléfono (OWNER y MANAGER). Al guardar, cierra el modal y refresca la ficha.
 */
export function EditCustomer({ slug, profileId, name, cedula, email, phone }: { slug: string; profileId: string; name: string; cedula: string | null; email: string | null; phone: string | null }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button type="button" variant="outline">
          <Pencil className="size-4" /> Editar
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 grid max-h-[85dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <Dialog.Title className="type-title text-xl">Editar cliente</Dialog.Title>
            <Dialog.Close className="grid size-9 shrink-0 place-items-center rounded-full border border-border hover:bg-muted" aria-label="Cerrar">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-muted-foreground">Actualiza sus datos en este negocio.</Dialog.Description>
          <ActionForm<{ changed: boolean }>
            action={updateCustomerAction.bind(null, slug, profileId)}
            successMessage="Datos actualizados"
            onSuccess={() => setOpen(false)}
            className="grid gap-3"
          >
            <TextField label="Nombre" name="name" defaultValue={name} autoComplete="off" minLength={2} maxLength={100} required />
            <TextField label="Cédula" name="cedula" defaultValue={cedula ?? ""} inputMode="numeric" autoComplete="off" hint="Cédula física (9 dígitos) o DIMEX (11 o 12). Es como lo identificas en el negocio." required />
            <TextField label="Correo" name="email" type="email" defaultValue={email ?? ""} inputMode="email" maxLength={254} autoComplete="off" hint="Con su correo el cliente entra a Mis tarjetas." required />
            <TextField label="Teléfono (opcional)" name="phone" type="tel" defaultValue={phone ?? ""} inputMode="tel" maxLength={30} autoComplete="off" />
            <SubmitButton>Guardar cambios</SubmitButton>
          </ActionForm>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
