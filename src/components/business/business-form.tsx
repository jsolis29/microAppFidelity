"use client";

import { ActionForm, SubmitButton, type FormAction } from "@/components/ui/action-form";
import { ColorField, SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { es } from "@/i18n/es";
import { COUNTRY_OPTIONS, CURRENCY_OPTIONS, LOCALE_DEFAULTS, TIMEZONE_OPTIONS, withCurrent } from "@/lib/locale-options";

export interface BusinessDefaults {
  name?: string;
  legalName?: string | null;
  slug?: string;
  description?: string | null;
  category?: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  country?: string;
  timezone?: string;
  currency?: string;
  primaryColor?: string;
  secondaryColor?: string;
}

const categoryOptions = Object.entries(es.enums.category).map(([value, label]) => ({ value, label }));

export function BusinessForm<T>({
  action,
  defaults = {},
  showSlug,
  showOwner,
  submitLabel = "Guardar cambios",
  redirectPrefix,
}: {
  action: FormAction<T>;
  defaults?: BusinessDefaults;
  showSlug?: boolean;
  showOwner?: boolean;
  submitLabel?: string;
  /** Prefijo de redirección tras éxito: `${prefijo}${id}` (serializable desde el servidor). La acción devuelve `{ id }`. */
  redirectPrefix?: string;
}) {
  return (
    <ActionForm action={action} successMessage="Cambios guardados" redirectTo={redirectPrefix ? (d: T) => `${redirectPrefix}${(d as { id: string }).id}` : undefined}>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nombre comercial" name="name" defaultValue={defaults.name} required />
        <TextField label="Nombre legal (opcional)" name="legalName" defaultValue={defaults.legalName ?? ""} />
        {showSlug ? (
          <TextField label="Identificador público (slug)" name="slug" defaultValue={defaults.slug} hint="Aparece en la URL pública: /n/tu-negocio. Vacío = automático." />
        ) : null}
        <SelectField label="Categoría" name="category" defaultValue={defaults.category ?? "CAFE"} options={categoryOptions} />
        <TextAreaField className="sm:col-span-2" label="Descripción" name="description" defaultValue={defaults.description ?? ""} />
        <TextField label="Correo de contacto" name="email" type="email" defaultValue={defaults.email ?? ""} />
        <TextField label="Teléfono" name="phone" type="tel" defaultValue={defaults.phone ?? ""} />
        <TextField className="sm:col-span-2" label="Dirección" name="address" defaultValue={defaults.address ?? ""} />
        <SelectField label="País" name="country" defaultValue={defaults.country ?? LOCALE_DEFAULTS.country} options={withCurrent(COUNTRY_OPTIONS, defaults.country)} required />
        <SelectField label="Zona horaria" name="timezone" defaultValue={defaults.timezone ?? LOCALE_DEFAULTS.timezone} options={withCurrent(TIMEZONE_OPTIONS, defaults.timezone)} required />
        <SelectField label="Moneda" name="currency" defaultValue={defaults.currency ?? LOCALE_DEFAULTS.currency} options={withCurrent(CURRENCY_OPTIONS, defaults.currency)} required />
        <div />
        {/* Colores de marca del negocio: fuera del tema de SelloClub (ver docs/DESIGN.md). */}
        <ColorField label="Color principal" name="primaryColor" defaultValue={defaults.primaryColor ?? "#18181B"} />
        <ColorField label="Color secundario" name="secondaryColor" defaultValue={defaults.secondaryColor ?? "#F59E0B"} />
      </div>
      {showOwner ? (
        <div className="grid gap-4 border-t border-divider pt-4 sm:grid-cols-2">
          <TextField label="Correo del propietario" name="ownerEmail" type="email" hint="Recibirá una invitación para activar su acceso." required />
        </div>
      ) : null}
      <div className="flex justify-end">
        <SubmitButton>{submitLabel}</SubmitButton>
      </div>
    </ActionForm>
  );
}
