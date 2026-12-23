"use client";

import * as React from "react";
import { Field, Input, Select, Textarea } from "./input";
import { useFieldErrors } from "./action-form";

type Common = { label: string; name: string; hint?: string; className?: string };

export function TextField({ label, name, hint, className, ...props }: Common & React.InputHTMLAttributes<HTMLInputElement>) {
  const errors = useFieldErrors(name);
  return (
    <Field label={label} name={name} errors={errors} hint={hint} className={className}>
      <Input {...props} />
    </Field>
  );
}

export function TextAreaField({ label, name, hint, className, ...props }: Common & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const errors = useFieldErrors(name);
  return (
    <Field label={label} name={name} errors={errors} hint={hint} className={className}>
      <Textarea {...props} />
    </Field>
  );
}

export function SelectField({
  label,
  name,
  hint,
  className,
  options,
  ...props
}: Common & React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  const errors = useFieldErrors(name);
  return (
    <Field label={label} name={name} errors={errors} hint={hint} className={className}>
      <Select {...props}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function ColorField({ label, name, defaultValue }: { label: string; name: string; defaultValue: string }) {
  const errors = useFieldErrors(name);
  const [value, setValue] = React.useState(defaultValue);
  return (
    <Field label={label} name={name} errors={errors}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} (selector)`}
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000"}
          onChange={(e) => setValue(e.target.value)}
          className="h-11 w-12 cursor-pointer rounded-md border border-input bg-surface p-1"
        />
        <Input name={name} value={value} onChange={(e) => setValue(e.target.value)} maxLength={7} className="font-mono uppercase" />
      </div>
    </Field>
  );
}

export function CheckboxField({ label, name, defaultChecked, hint }: { label: React.ReactNode; name: string; defaultChecked?: boolean; hint?: string }) {
  const errors = useFieldErrors(name);
  return (
    <div className="grid gap-1">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-sm pointer-fine:min-h-0 pointer-fine:gap-2 pointer-fine:py-0">
        <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-0.5 size-5 shrink-0 accent-primary pointer-fine:size-4" aria-invalid={errors ? true : undefined} />
        <span>{label}</span>
      </label>
      {errors ? <p className="text-xs text-danger">{errors[0]}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
