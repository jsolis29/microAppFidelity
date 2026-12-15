"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { t } from "@/i18n";
import { segmentHint } from "./segment-labels";

const s = t.segments;

export type Kind = keyof typeof s.kinds;
export type ParamName = "days" | "minDays" | "maxMissing";

/** Parámetros que pide cada segmento, con su valor por defecto (PO §2.3). */
const PARAMS: Record<Kind, { name: ParamName; def: number; min: number; max: number }[]> = {
  ALL: [],
  FREQUENT: [
    { name: "minDays", def: 3, min: 1, max: 365 },
    { name: "days", def: 90, min: 1, max: 730 },
  ],
  NEW: [{ name: "days", def: 30, min: 1, max: 730 }],
  INACTIVE: [{ name: "days", def: 45, min: 1, max: 730 }],
  MIN_VISITS: [
    { name: "minDays", def: 5, min: 1, max: 365 },
    { name: "days", def: 180, min: 1, max: 730 },
  ],
  NEAR_REWARD: [{ name: "maxMissing", def: 2, min: 1, max: 50 }],
  REWARD_AVAILABLE: [],
};

function CalculateButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={pending} aria-disabled={pending}>
      {pending ? s.calculating : s.calculate}
    </Button>
  );
}

/**
 * Selector de segmento con sus parámetros (campos sin <form>). Lo usan la página de segmentos (formulario GET) y el
 * compositor de campañas (INC-10), que lee los valores con FormData al cambiar. Solo se envían los parámetros del
 * segmento elegido.
 */
export function SegmentFields({
  segment,
  values,
  errors,
  onKindChange,
}: {
  segment: Kind;
  values: Partial<Record<ParamName, string>>;
  errors: Partial<Record<ParamName | "segment", string[]>>;
  onKindChange?: (kind: Kind) => void;
}) {
  const [kind, setKind] = React.useState<Kind>(segment);
  const params = PARAMS[kind];
  // Descripción con los valores del cálculo mostrado (o los de por defecto al cambiar de segmento).
  const defaults = Object.fromEntries(
    params.map((p) => [p.name, kind === segment && values[p.name] ? Number(values[p.name]) || p.def : p.def]),
  );
  return (
    <>
      <Field label={s.segmentLabel} name="segment" errors={errors.segment} hint={segmentHint(kind, defaults)}>
        <Select
          className="h-11 text-base sm:text-sm"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as Kind;
            setKind(next);
            onKindChange?.(next);
          }}
        >
          {(Object.keys(s.kinds) as Kind[]).map((k) => (
            <option key={k} value={k}>
              {s.kinds[k].title}
            </option>
          ))}
        </Select>
      </Field>
      {params.length ? (
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">{s.kinds[kind].title}</legend>
          {params.map((p) => (
            <Field key={`${kind}-${p.name}`} label={s.params[p.name]} name={p.name} errors={errors[p.name]}>
              <Input
                type="number"
                inputMode="numeric"
                min={p.min}
                max={p.max}
                step={1}
                className="h-11 text-base sm:text-sm"
                defaultValue={kind === segment && values[p.name] !== undefined ? values[p.name] : String(p.def)}
              />
            </Field>
          ))}
        </fieldset>
      ) : null}
    </>
  );
}

/**
 * Selector de segmento con sus parámetros. Formulario GET: el conteo lo hace la página en el servidor, así que
 * la URL se puede compartir y el botón Atrás funciona.
 */
export function SegmentPicker({
  segment,
  values,
  errors,
  from,
}: {
  segment: Kind;
  values: Partial<Record<ParamName, string>>;
  errors: Partial<Record<ParamName | "segment", string[]>>;
  from?: string;
}) {
  return (
    <form method="get" className="grid gap-4" noValidate>
      {from ? <input type="hidden" name="from" value={from} /> : null}
      <SegmentFields segment={segment} values={values} errors={errors} />
      <div>
        <CalculateButton />
      </div>
    </form>
  );
}
