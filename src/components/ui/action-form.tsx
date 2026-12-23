"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import type { ActionResult } from "@/server/lib/errors";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./button";

/**
 * Aviso opcional en la respuesta de una acción exitosa (p. ej. "hay 2 citas afectadas"),
 * con un enlace para revisarlo. Se muestra como toast de advertencia.
 */
export type ActionNotice = {
  notice?: string;
  noticeHref?: string;
  /** El aviso sustituye al mensaje de éxito (p. ej. se guardó, pero el correo no salió). */
  noticeOnly?: boolean;
};

export function showNotice(data: unknown, push: (href: string) => void, label: string = t.common.view): boolean {
  if (!data || typeof data !== "object" || !("notice" in data)) return false;
  const { notice, noticeHref } = data as ActionNotice;
  if (!notice) return false;
  toast.warning(notice, { duration: 10_000, action: noticeHref ? { label, onClick: () => push(noticeHref) } : undefined });
  return true;
}

export type FormAction<T = unknown> = (prev: ActionResult<T> | null, form: FormData) => Promise<ActionResult<T>>;

const FieldErrorsContext = React.createContext<Record<string, string[]> | undefined>(undefined);

/** Errores del último envío para el campo `name` (usar dentro de <ActionForm>). */
export function useFieldErrors(name: string): string[] | undefined {
  return React.useContext(FieldErrorsContext)?.[name];
}

/**
 * Formulario conectado a una Server Action con respuesta ActionResult:
 * errores por campo, toast de éxito/error y redirección opcional.
 * Funciona sin JS (envío nativo) y mejora progresivamente.
 *
 * Con error, lo escrito se queda. React 19 vacía los campos de un `<form action={fn}>` al terminar la acción, salió
 * bien o mal; por eso, con JS, el envío pasa por onSubmit (preventDefault + transición en el mismo evento: React sigue
 * marcando el formulario como enviando, y useFormStatus funciona, pero no lo vacía). Si sale bien, se vacía aquí.
 */
export function ActionForm<T>({
  action,
  children,
  successMessage,
  redirectTo,
  onSuccess,
  noticeLabel,
  className,
  ...rest
}: {
  action: FormAction<T>;
  children: React.ReactNode;
  successMessage?: string;
  redirectTo?: string | ((data: T) => string);
  onSuccess?: (data: T) => void;
  /** Texto del botón del aviso (ver ActionNotice). */
  noticeLabel?: string;
  className?: string;
  // encType/method quedan fuera: con una función como action React los define solo
  // (multipart/POST) y avisa en consola si se pasan.
} & Omit<React.FormHTMLAttributes<HTMLFormElement>, "action" | "children" | "onSubmit" | "encType" | "method">) {
  const router = useRouter();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [state, formAction] = React.useActionState(action, null);

  React.useEffect(() => {
    if (!state) return;
    if (state.ok) {
      if (successMessage && !(state.data as ActionNotice | undefined)?.noticeOnly) toast.success(successMessage);
      showNotice(state.data, router.push, noticeLabel);
      onSuccess?.(state.data);
      formRef.current?.reset();
      const target = typeof redirectTo === "function" ? redirectTo(state.data) : redirectTo;
      if (target) router.push(target);
      else router.refresh();
    } else if (!state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(e.currentTarget, submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : null);
    React.startTransition(() => formAction(data));
  }

  const fieldErrors = state && !state.ok ? state.error.fieldErrors : undefined;
  return (
    <FieldErrorsContext.Provider value={fieldErrors}>
      <form ref={formRef} action={formAction} onSubmit={onSubmit} className={cn("grid gap-4", className)} noValidate {...rest}>
        {state && !state.ok && state.error.fieldErrors ? (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">
            {state.error.message}
          </p>
        ) : null}
        {children}
      </form>
    </FieldErrorsContext.Provider>
  );
}

export function SubmitButton({ children, pendingText, ...props }: ButtonProps & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || props.disabled} aria-busy={pending} {...props}>
      {pending ? (pendingText ?? "Guardando…") : children}
    </Button>
  );
}
