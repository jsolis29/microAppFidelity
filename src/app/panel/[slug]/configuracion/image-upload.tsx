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
        className="text-sm file:mr-3 file:rounded-md file:border file:bg-white file:px-3 file:py-1.5 file:text-sm"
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
    <ActionForm action={action} successMessage="Imagen actualizada" resetOnSuccess onSuccess={() => setPreview(null)} encType="multipart/form-data">
      <div className="flex flex-wrap items-center gap-4">
        <div className={`grid shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted ${square ? "size-20" : "h-20 w-32"}`}>
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="Vista previa" className="size-full object-contain" />
          ) : (
            <span className="text-xs text-muted-foreground">Sin imagen</span>
          )}
        </div>
        <div className="grid gap-2">
          <FileInput onPreview={setPreview} />
          <SubmitButton size="sm" pendingText="Subiendo…" className="w-fit">{label}</SubmitButton>
        </div>
      </div>
    </ActionForm>
  );
}
