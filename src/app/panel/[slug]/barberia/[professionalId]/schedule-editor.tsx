"use client";

import { GroupedList } from "@/components/ui/misc";
import * as React from "react";
import { ActionForm, SubmitButton, useFieldErrors, type FormAction } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";

const s = t.barbershop;
/** Lunes primero en la interfaz; el valor guardado sigue siendo 0 = domingo … 6 = sábado. */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export interface ShiftRow {
  weekday: number;
  start: string; // "HH:MM"
  end: string;
}

function ShiftErrors() {
  const errors = useFieldErrors("shifts");
  if (!errors?.length) return null;
  return (
    <ul role="alert" className="grid gap-1 text-sm text-danger">
      {errors.map((e) => <li key={e}>{e}</li>)}
    </ul>
  );
}

export function ScheduleEditor({ action, initial, readOnly }: { action: FormAction<unknown>; initial: ShiftRow[]; readOnly: boolean }) {
  const [rows, setRows] = React.useState<(ShiftRow & { key: number })[]>(() => initial.map((r, i) => ({ ...r, key: i })));
  const nextKey = React.useRef(initial.length);

  const update = (key: number, patch: Partial<ShiftRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: number) => setRows((rs) => rs.filter((r) => r.key !== key));
  const add = (weekday: number) => {
    const ofDay = rows.filter((r) => r.weekday === weekday);
    const last = ofDay.at(-1);
    // Propuesta razonable: después del último turno del día, o 09:00–18:00.
    const proposal = last ? { start: last.end < "23:00" ? last.end : "09:00", end: "23:00" } : { start: "09:00", end: "18:00" };
    setRows((rs) => [...rs, { weekday, ...proposal, key: nextKey.current++ }]);
  };

  const payload = JSON.stringify(rows.map(({ weekday, start, end }) => ({ weekday, start, end })));

  return (
    <ActionForm action={action} successMessage={s.scheduleSaved} noticeLabel={s.viewAffected}>
      <input type="hidden" name="shifts" value={payload} />
      <GroupedList>
        {DISPLAY_ORDER.map((day) => {
          const ofDay = rows.filter((r) => r.weekday === day).sort((a, b) => a.start.localeCompare(b.start));
          return (
            <li key={day} className="grid gap-2 px-4 py-3 sm:grid-cols-[7rem_1fr] sm:items-start">
              <span className="pt-2 text-sm font-medium">{s.weekdays[day]}</span>
              <div className="grid gap-2">
                {ofDay.length === 0 ? <span className="pt-2 text-sm text-muted-foreground">{s.dayOff}</span> : null}
                {ofDay.map((r) => (
                  <div key={r.key} className="flex flex-wrap items-center gap-2">
                    <Input
                      type="time"
                      step={300}
                      aria-label={`${s.weekdays[day]} ${s.from}`}
                      value={r.start}
                      onChange={(e) => update(r.key, { start: e.target.value })}
                      disabled={readOnly}
                      className="w-32 px-2"
                    />
                    <span className="text-sm text-muted-foreground">–</span>
                    <Input
                      type="time"
                      step={300}
                      aria-label={`${s.weekdays[day]} ${s.to}`}
                      value={r.end}
                      onChange={(e) => update(r.key, { end: e.target.value })}
                      disabled={readOnly}
                      className="w-32 px-2"
                    />
                    {!readOnly ? (
                      <Button type="button" variant="ghost" size="sm" onClick={() => remove(r.key)}>
                        {s.removeShift}
                      </Button>
                    ) : null}
                  </div>
                ))}
                {!readOnly ? (
                  <div>
                    <Button type="button" variant="outline" size="sm" onClick={() => add(day)}>
                      {s.addShift}
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </GroupedList>
      <ShiftErrors />
      {!readOnly ? <div><SubmitButton>{s.saveSchedule}</SubmitButton></div> : null}
    </ActionForm>
  );
}
