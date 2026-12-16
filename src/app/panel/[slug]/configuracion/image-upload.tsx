"use client";

import { useState } from "react";
import { ActionForm, SubmitButton, type FormAction } from "@/components/ui/action-form";
import { useFieldErrors } from "@/components/ui/action-form";

function FileInput({ onPreview }: { onPreview: (url: string | null) => void }) {
  const errors = useFieldErrors("file");
  return (
    <div className="grid gap-1">
      <input
        type="file"
        name="file"
        accept="image/png,image/jpeg,image/webp"
        aria-invalid={errors ? true : undefined}
        className="w-0 min-w-full text-sm text-muted-foreground file:mr-3 file:h-11 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-surface file:px-4 file:text-sm file:font-semibold file:text-foreground hover:file:bg-muted"
        onChange={(e) => {
          const f = e.target.files?.[0];
          onPreview(f ? URL.createObjectURL(f) : null);
        }}
      />
      {errors ? <p className="text-xs text-danger">{errors[0]}</p> : null}
    </div>
  );
}

/** Subida de imagen con vista previa. La validación real (tipo, tamaño, contenido) ocurre en el servidor. */
export function ImageUpload({ action, currentUrl, label, square }: { action: FormAction<unknown>; currentUrl: string | null; label: string; square?: boolean }) {
  const [preview, setPreview] = useState<string | null>(null);
  const src = preview ?? currentUrl;
  return (
    <ActionForm action={action} successMessage="Imagen actualizada" resetOnSuccess onSuccess={() => setPreview(null)}>
      <div className="flex flex-wrap items-center gap-4">
        <div className={`grid shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-muted ${square ? "size-20" : "h-20 w-32"}`}>
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="Vista previa" className="size-full object-contain" />
          ) : (
            <span className="text-xs text-muted-foreground">Sin imagen</span>
          )}
        </div>
        <div className="grid flex-1 basis-56 gap-2">
          <FileInput onPreview={setPreview} />
          <SubmitButton pendingText="Subiendo…" className="w-fit">{label}</SubmitButton>
        </div>
      </div>
    </ActionForm>
  );
}
