"use client";

import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { ColorField, SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { COUNTRY_OPTIONS, CURRENCY_OPTIONS, TIMEZONE_OPTIONS, withCurrent } from "@/lib/locale-options";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { PlatformSettings } from "@/server/modules/platform/service";
import { updatePlatformSettingsAction } from "../actions";

export function SettingsForms({ settings }: { settings: PlatformSettings }) {
  return (
    <>
      <Card>
        <CardHeader><CardTitle>General</CardTitle></CardHeader>
        <CardContent>
          <ActionForm action={updatePlatformSettingsAction.bind(null, "general")} successMessage="Guardado" className="sm:grid-cols-2">
            <TextField label="Nombre de la plataforma" name="platformName" defaultValue={settings.general.platformName} />
            <TextField label="Correo de soporte" name="supportEmail" type="email" defaultValue={settings.general.supportEmail} />
            <TextField label="WhatsApp de ventas" name="salesWhatsApp" defaultValue={settings.general.salesWhatsApp} hint="Formato internacional, p. ej. +50688888888. Alimenta los botones de contacto del landing." />
            <SelectField label="País por defecto" name="defaultCountry" defaultValue={settings.general.defaultCountry} options={withCurrent(COUNTRY_OPTIONS, settings.general.defaultCountry)} />
            <SelectField label="Zona horaria por defecto" name="defaultTimezone" defaultValue={settings.general.defaultTimezone} options={withCurrent(TIMEZONE_OPTIONS, settings.general.defaultTimezone)} />
            <SelectField label="Moneda por defecto" name="defaultCurrency" defaultValue={settings.general.defaultCurrency} options={withCurrent(CURRENCY_OPTIONS, settings.general.defaultCurrency)} />
            <div className="flex items-end justify-end"><SubmitButton>Guardar</SubmitButton></div>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Branding de la plataforma</CardTitle></CardHeader>
        <CardContent>
          <ActionForm action={updatePlatformSettingsAction.bind(null, "branding")} successMessage="Guardado" className="sm:grid-cols-2">
            <ColorField label="Color principal" name="primaryColor" defaultValue={settings.branding.primaryColor} />
            <ColorField label="Color de acento" name="accentColor" defaultValue={settings.branding.accentColor} />
            <div className="flex justify-end sm:col-span-2"><SubmitButton>Guardar</SubmitButton></div>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Políticas de seguridad y datos</CardTitle>
          <CardDescription>Cambiar la versión de términos registra qué versión aceptó cada cliente nuevo.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={updatePlatformSettingsAction.bind(null, "security")} successMessage="Guardado" className="sm:grid-cols-2">
            <TextField label="Días archivado antes de poder eliminar" name="retentionDaysBeforePurge" type="number" min={0} max={3650} defaultValue={settings.security.retentionDaysBeforePurge} />
            <TextField label="Versión vigente de términos" name="termsVersion" defaultValue={settings.security.termsVersion} />
            <div className="flex justify-end sm:col-span-2"><SubmitButton>Guardar</SubmitButton></div>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t.subscription.settingsTitle}</CardTitle>
          <CardDescription>{t.subscription.settingsDescription}</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={updatePlatformSettingsAction.bind(null, "subscription")} successMessage="Guardado" className="grid gap-4">
            <TextField label={t.subscription.defaultTrialDays} name="defaultTrialDays" type="number" min={0} max={365} defaultValue={settings.subscription.defaultTrialDays} />
            <TextAreaField
              label={t.subscription.paymentInstructions}
              name="paymentInstructions"
              rows={5}
              maxLength={1000}
              defaultValue={settings.subscription.paymentInstructions}
              hint={t.subscription.paymentInstructionsHint}
            />
            <div className="flex justify-end"><SubmitButton>Guardar</SubmitButton></div>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
