"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import type { ActionResult } from "@/server/lib/errors";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./button";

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
 */
export function ActionForm<T>({
  action,
  children,
  successMessage,
  redirectTo,
  onSuccess,
  resetOnSuccess,
  className,
  ...rest
}: {
  action: FormAction<T>;
  children: React.ReactNode;
  successMessage?: string;
  redirectTo?: string | ((data: T) => string);
  onSuccess?: (data: T) => void;
  resetOnSuccess?: boolean;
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
      if (successMessage) toast.success(successMessage);
      onSuccess?.(state.data);
      if (resetOnSuccess) formRef.current?.reset();
      const target = typeof redirectTo === "function" ? redirectTo(state.data) : redirectTo;
      if (target) router.push(target);
      else router.refresh();
    } else if (!state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const fieldErrors = state && !state.ok ? state.error.fieldErrors : undefined;
  return (
    <FieldErrorsContext.Provider value={fieldErrors}>
      <form ref={formRef} action={formAction} className={cn("grid gap-4", className)} noValidate {...rest}>
        {state && !state.ok && state.error.fieldErrors ? (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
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
