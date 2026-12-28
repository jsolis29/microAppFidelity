"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { MessageCircle, Phone, Sparkles, X } from "lucide-react";
import * as React from "react";
import { ActionForm, SubmitButton } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { CheckboxField, SelectField, TextField } from "@/components/ui/form-fields";
import { t } from "@/i18n";
import { startTrialAction } from "@/app/(auth)/actions";

/** Categorías ofrecidas en el alta, con su etiqueta en español. */
const CATEGORY_ORDER = ["CAFE", "RESTAURANT", "BAKERY", "ICE_CREAM", "BARBERSHOP", "BEAUTY_SALON", "CAR_WASH", "RETAIL", "OTHER"] as const;
const categoryOptions = CATEGORY_ORDER.map((value) => ({ value, label: t.enums.category[value] }));

function waLink(number: string, text: string): string {
  return `https://wa.me/${number.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(text)}`;
}

/**
 * CTA del landing para prospectos nuevos (de Instagram u otro lado): abre un modal con tres caminos — iniciar la
 * prueba gratuita (alta directa, entra al panel), coordinar una llamada o escribir por WhatsApp. La prueba crea el
 * negocio con solo fidelización activa.
 */
export function StartTrial({ salesWhatsApp, trialDays, variant, size }: { salesWhatsApp: string; trialDays: number; variant?: "default" | "outline"; size?: "default" | "lg" }) {
  const [open, setOpen] = React.useState(false);
  const [step, setStep] = React.useState<"choose" | "form">("choose");
  const hasWhatsApp = salesWhatsApp.length > 0;

  function onOpenChange(v: boolean) {
    setOpen(v);
    if (!v) setStep("choose"); // al cerrar, vuelve a la pantalla de opciones
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>
        <Button type="button" size={size} variant={variant}>
          <Sparkles className="size-4" /> Empezar prueba gratis
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-primary/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 grid max-h-[90dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-6 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <Dialog.Title className="type-title text-xl">
              {step === "form" ? "Crea tu negocio" : "Empieza con MiClubCR"}
            </Dialog.Title>
            <Dialog.Close className="grid size-9 shrink-0 place-items-center rounded-full border border-border hover:bg-muted" aria-label="Cerrar">
              <X className="size-5" />
            </Dialog.Close>
          </div>

          {step === "choose" ? (
            <div className="grid gap-3">
              <Dialog.Description className="text-sm text-muted-foreground">
                Prueba {trialDays} días gratis. ¿Cómo prefieres empezar?
              </Dialog.Description>
              <Button type="button" size="lg" onClick={() => setStep("form")}>
                <Sparkles className="size-4" /> Iniciar prueba gratuita
              </Button>
              {hasWhatsApp ? (
                <>
                  <Button asChild size="lg" variant="outline">
                    <a href={waLink(salesWhatsApp, "Hola, quiero coordinar una llamada para conocer MiClubCR.")} target="_blank" rel="noopener noreferrer">
                      <Phone className="size-4" /> Coordinar una llamada
                    </a>
                  </Button>
                  <Button asChild size="lg" variant="outline">
                    <a href={waLink(salesWhatsApp, "Hola, me interesa MiClubCR para mi negocio.")} target="_blank" rel="noopener noreferrer">
                      <MessageCircle className="size-4" /> Escríbenos por WhatsApp
                    </a>
                  </Button>
                </>
              ) : null}
            </div>
          ) : (
            <>
              <Dialog.Description className="text-sm text-muted-foreground">
                Creas tu negocio y entras al instante. Empiezas con las tarjetas de sellos (fidelización); las citas las activas después si las necesitas.
              </Dialog.Description>
              <ActionForm action={startTrialAction} className="grid gap-3">
                <TextField label="Nombre del negocio" name="businessName" autoComplete="organization" minLength={2} maxLength={80} required />
                <SelectField label="Tipo de negocio" name="category" defaultValue="CAFE" options={categoryOptions} />
                <TextField label="Tu nombre" name="ownerName" autoComplete="name" minLength={2} maxLength={100} required />
                <TextField label="Correo" name="email" type="email" inputMode="email" autoComplete="email" maxLength={254} required />
                <TextField label="Contraseña" name="password" type="password" autoComplete="new-password" minLength={8} required hint="Mínimo 8 caracteres." />
                <TextField label="Teléfono (opcional)" name="phone" type="tel" inputMode="tel" maxLength={30} autoComplete="tel" />
                <CheckboxField
                  name="acceptTerms"
                  label={
                    <>
                      Acepto los{" "}
                      <a href="/legal/terminos" target="_blank" className="underline underline-offset-2">términos</a> y la{" "}
                      <a href="/legal/privacidad" target="_blank" className="underline underline-offset-2">política de privacidad</a>.
                    </>
                  }
                />
                <SubmitButton size="lg">Crear mi negocio</SubmitButton>
                <button type="button" onClick={() => setStep("choose")} className="text-sm text-muted-foreground underline underline-offset-2">
                  ← Volver
                </button>
              </ActionForm>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
