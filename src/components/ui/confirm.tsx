"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/server/lib/errors";
import { showNotice } from "./action-form";
import { Button, type ButtonProps } from "./button";

/**
 * Botón que pide confirmación (diálogo accesible) antes de ejecutar una acción crítica.
 * `action` es una Server Action ya ligada a sus argumentos (bind en el servidor).
 */
export function ConfirmAction({
  action,
  title,
  description,
  confirmLabel = "Confirmar",
  successMessage,
  children,
  variant = "outline",
  size = "sm",
  danger,
  extra,
  noticeLabel,
  triggerLabel,
  triggerClassName,
}: {
  action: (form: FormData) => Promise<ActionResult<unknown>>;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  successMessage?: string;
  children: React.ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  danger?: boolean;
  /** Campos adicionales dentro del diálogo (p. ej. motivo). */
  extra?: React.ReactNode;
  /** Texto del botón del aviso que pueda devolver la acción (ver ActionNotice). */
  noticeLabel?: string;
  /** Etiqueta accesible del botón disparador (obligatoria cuando es solo un ícono). */
  triggerLabel?: string;
  /** Clases extra para el botón disparador. */
  triggerClassName?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(async () => {
      const r = await action(form);
      if (r.ok) {
        if (successMessage) toast.success(successMessage);
        showNotice(r.data, router.push, noticeLabel);
        setOpen(false);
        router.refresh();
      } else {
        toast.error(r.error.message);
      }
    });
  }

  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger asChild>
        <Button variant={variant} size={size} aria-label={triggerLabel} title={triggerLabel} className={triggerClassName}>
          {children}
        </Button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-surface p-6 shadow-xl">
          <form onSubmit={onSubmit} className="grid gap-4">
            <AlertDialog.Title className="type-title text-xl">{title}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">{description}</AlertDialog.Description>
            {extra}
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="outline" className="min-h-11">
                  Cancelar
                </Button>
              </AlertDialog.Cancel>
              <Button type="submit" variant={danger ? "danger" : "default"} disabled={pending} className="min-h-11">
                {pending ? "Procesando…" : confirmLabel}
              </Button>
            </div>
          </form>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
