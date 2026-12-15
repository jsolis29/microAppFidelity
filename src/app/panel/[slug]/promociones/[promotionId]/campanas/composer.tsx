"use client";

import * as React from "react";
import { Loader2, MessageCircle } from "lucide-react";
import { ActionForm, SubmitButton, useFieldErrors, type FormAction } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/input";
import { t } from "@/i18n";
import type { ActionResult } from "@/server/lib/errors";
import {
  composerProblemMessage,
  MESSAGE_MAX,
  MESSAGE_VARIABLES,
  messageFooter,
  renderMessage,
  TEMPLATE_MAX,
  validateTemplate,
  worstCaseLength,
  type MessageVariable,
  type PromotionMessageContext,
} from "@/server/modules/messaging/composer-domain";
import { PROMO_FORM_CONTROLS } from "../../promotion-ui";
import { ReachSummary, type Reach } from "../../segmentos/reach-summary";
import { SegmentFields, type Kind, type ParamName } from "../../segmentos/segment-picker";
import { PrepareButton, type PrepareProps } from "./prepare-button";

const s = t.campaigns;

export interface Audience {
  reach: Reach;
  /** Primer nombre de un contactable real, o null si hay 0 (se usan datos de ejemplo). */
  sampleFirstName: string | null;
}

type PreviewAction = (input: Record<string, string>) => Promise<ActionResult<{ audience: Reach; sample: { firstName: string } | null }>>;

/** Campos del segmento conectados a los errores del último envío. */
function SegmentFieldsWithErrors(props: { segment: Kind; values: Partial<Record<ParamName, string>> }) {
  const errors = {
    segment: useFieldErrors("segment"),
    days: useFieldErrors("days"),
    minDays: useFieldErrors("minDays"),
    maxMissing: useFieldErrors("maxMissing"),
  };
  return <SegmentFields {...props} errors={errors} />;
}

/** Mensaje con chips de variables, contador y error en línea (PRO-06, PRO-07). */
function MessageField({
  value,
  onChange,
  context,
  validateOnLoad,
}: {
  value: string;
  onChange: (v: string) => void;
  context: PromotionMessageContext;
  /** Borrador guardado que ya no es válido con los datos actuales (N-1): el error se ve al cargar. */
  validateOnLoad: boolean;
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const serverErrors = useFieldErrors("messageTemplate");
  const [touched, setTouched] = React.useState(validateOnLoad);
  // Errores del servidor del último envío; al volver a escribir se descartan y manda la validación local.
  // Cada envío trae un arreglo nuevo, así que un error nuevo vuelve a mostrarse.
  const [dismissed, setDismissed] = React.useState<string[] | undefined>(undefined);
  const lastServer = serverErrors !== dismissed ? serverErrors : undefined;

  const problem = validateTemplate(value, context);
  const length = worstCaseLength(value, context) ?? value.length + 2 + messageFooter(context.businessName).length;
  const over = length - MESSAGE_MAX;
  // Validación al salir del campo (o en vivo si se pasa del largo, que el contador ya muestra en rojo).
  const localError = problem && (touched || problem.code === "TOO_LONG") ? composerProblemMessage(problem) : null;
  const errors = lastServer?.length ? lastServer : localError ? [localError] : undefined;

  function insert(variable: MessageVariable) {
    const el = ref.current;
    const token = `{${variable}}`;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
    onChange(next);
    setDismissed(serverErrors);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <p id="variables-label" className="text-sm font-medium">
          {s.variablesLabel}
        </p>
        <div role="group" aria-labelledby="variables-label" className="flex flex-wrap gap-2">
          {MESSAGE_VARIABLES.map((v) => {
            const disabled = v === "fecha_vencimiento" && context.expiryLabel === null;
            return (
              <Button
                key={v}
                type="button"
                variant="outline"
                className="h-11 px-3 [touch-action:manipulation]"
                disabled={disabled}
                aria-label={s.insertVariable.replace("{variable}", s.variables[v])}
                onClick={() => insert(v)}
              >
                <span aria-hidden className="font-mono text-xs text-muted-foreground">{"{ }"}</span>
                {s.variables[v]}
              </Button>
            );
          })}
        </div>
        {context.expiryLabel === null ? <p className="text-xs text-muted-foreground">{s.noEndChip}</p> : null}
      </div>

      <Field label={s.messageLabel} name="messageTemplate" errors={errors} hint={s.messageHint}>
        <Textarea
          ref={ref}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setDismissed(serverErrors);
          }}
          onBlur={() => setTouched(true)}
          maxLength={TEMPLATE_MAX}
          rows={6}
          className="min-h-36 text-base sm:text-sm"
        />
      </Field>

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
        <p className="text-muted-foreground">{s.counterHint}</p>
        <p className={over > 0 ? "font-semibold tabular-nums text-danger" : "tabular-nums text-muted-foreground"}>
          {s.counter.replace("{n}", String(length)).replace("{max}", String(MESSAGE_MAX))}
          {over > 0 ? ` ${s.overLimit.replace("{n}", String(over))}` : null}
        </p>
        {/* Solo se anuncia al pasarse del límite (no en cada tecla). */}
        <span className="sr-only" aria-live="polite">
          {over > 0 ? s.overLimit.replace("{n}", String(over)) : ""}
        </span>
      </div>
    </div>
  );
}

/** Burbuja tipo WhatsApp con el mensaje renderizado (PRO-RN-12). */
function PreviewBubble({ template, context, sampleFirstName }: { template: string; context: PromotionMessageContext; sampleFirstName: string | null }) {
  const r = renderMessage(template, { ...context, customerName: sampleFirstName ?? s.sampleName });
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        {sampleFirstName ? s.previewWith.replace("{nombre}", sampleFirstName) : s.previewExample}
      </p>
      <div className="rounded-lg bg-muted p-3">
        {r.ok ? (
          <div className="ml-auto w-fit max-w-[92%] rounded-lg rounded-tr-none border border-green-200 bg-green-50 px-3 py-2 text-sm text-foreground shadow-sm">
            <p className="whitespace-pre-wrap break-words">{r.text}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{s.previewInvalid}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{s.footerNote}</p>
    </div>
  );
}

/**
 * Compositor de campañas (INC-10): segmento con conteo en vivo, mensaje con variables, vista previa con un cliente
 * real y guardado como borrador. "Preparar envío" (INC-11) prepara el borrador GUARDADO: con cambios sin guardar se
 * deshabilita y lo explica.
 */
export function CampaignComposer({
  action,
  previewAction,
  initialSegment,
  initialValues,
  initialTemplate,
  initialAudience,
  context,
  successMessage,
  createdBase,
  validateOnLoad = false,
  prepare,
}: {
  action: FormAction<{ id: string }>;
  previewAction: PreviewAction;
  initialSegment: Kind;
  initialValues: Partial<Record<ParamName, string>>;
  initialTemplate: string;
  initialAudience: Audience;
  context: PromotionMessageContext;
  successMessage: string;
  /** Al crear, se va a `${createdBase}/${id}` (la edición del borrador, donde se puede preparar el envío). */
  createdBase?: string;
  validateOnLoad?: boolean;
  /** null: sin permiso `campaign:send` (no se ofrece preparar). */
  prepare: PrepareProps | null;
}) {
  const [template, setTemplate] = React.useState(initialTemplate);
  const [audience, setAudience] = React.useState<Audience>(initialAudience);
  const [audienceError, setAudienceError] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  /** Hay cambios sin guardar: se prepara siempre el borrador guardado. */
  const [dirty, setDirty] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = React.useRef(0);

  /** Recalcula el alcance con los valores actuales del segmento (con una pausa para no consultar en cada tecla). */
  const refresh = React.useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const form = formRef.current;
      if (!form) return;
      const data = new FormData(form);
      const input: Record<string, string> = {};
      for (const name of ["segment", "days", "minDays", "maxMissing"]) {
        const v = data.get(name);
        if (typeof v === "string" && v.trim() !== "") input[name] = v;
      }
      const mine = ++seq.current;
      startTransition(async () => {
        const r = await previewAction(input);
        if (mine !== seq.current) return; // llegó una respuesta más nueva
        if (r.ok) {
          setAudience({ reach: r.data.audience, sampleFirstName: r.data.sample?.firstName ?? null });
          setAudienceError(false);
        } else {
          setAudienceError(true);
        }
      });
    }, 400);
  }, [previewAction]);

  React.useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <ActionForm
      action={action}
      successMessage={successMessage}
      redirectTo={createdBase ? (d) => `${createdBase}/${d.id}` : undefined}
      onSuccess={() => setDirty(false)}
      className={`gap-6 ${PROMO_FORM_CONTROLS}`}
    >
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{s.segmentStep}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          {/* El <form> padre es el de ActionForm: se lee con FormData desde el contenedor. */}
          <div
            className="grid gap-4"
            ref={(el) => {
              formRef.current = el?.closest("form") ?? null;
            }}
            onChange={(e) => {
              const name = (e.target as HTMLInputElement).name;
              if (["segment", "days", "minDays", "maxMissing"].includes(name)) {
                setDirty(true);
                refresh();
              }
            }}
          >
            <SegmentFieldsWithErrors segment={initialSegment} values={initialValues} />
          </div>
          <section aria-live="polite" aria-busy={pending} className="grid gap-2">
            <p className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
              {pending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> {s.audienceUpdating}
                </>
              ) : audienceError ? (
                <span className="text-danger">{s.audienceError}</span>
              ) : (
                s.audienceLive
              )}
            </p>
            <div className={pending ? "opacity-60 transition-opacity" : "transition-opacity"}>
              <ReachSummary reach={audience.reach} />
            </div>
          </section>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{s.messageStep}</CardTitle>
          </CardHeader>
          <CardContent>
            <MessageField
              value={template}
              onChange={(v) => {
                setTemplate(v);
                setDirty(true);
              }}
              context={context}
              validateOnLoad={validateOnLoad}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageCircle className="size-5" aria-hidden /> {s.previewStep}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <PreviewBubble template={template} context={context} sampleFirstName={audience.sampleFirstName} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-3 sm:flex sm:flex-wrap sm:items-start">
        <SubmitButton size="lg" className="w-full sm:w-auto" pendingText={s.saving}>
          {s.saveDraft}
        </SubmitButton>
        {prepare ? <PrepareButton {...prepare} dirty={dirty} reach={audience.reach} /> : null}
      </div>
    </ActionForm>
  );
}
