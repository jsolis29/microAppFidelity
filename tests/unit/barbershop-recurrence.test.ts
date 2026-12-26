import { describe, expect, it } from "vitest";
import { rescheduleWindowDays } from "@/server/modules/barbershop/appointments";
import { addMonthsToDate, planSeries, seriesDates } from "@/server/modules/barbershop/recurrence";
import { utcToZoned, weekdayOf, zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";

const now = new Date("2027-01-01T00:00:00Z");
const thursday = [{ weekday: 4, startMinute: 8 * 60, endMinute: 18 * 60 }];

describe("citas recurrentes: fechas", () => {
  it("todos los jueves cada 15 días durante 1 año", () => {
    const d = seriesDates("2027-01-07", 2, 12);
    expect(d).toHaveLength(27);
    expect(d.slice(0, 3)).toEqual(["2027-01-07", "2027-01-21", "2027-02-04"]);
    expect(d.at(-1)).toBe("2028-01-06");
    expect(d.every((x) => weekdayOf(x) === 4)).toBe(true);
  });
  it("cada semana durante 1 mes no incluye el día final", () => {
    expect(seriesDates("2027-02-04", 1, 1)).toEqual(["2027-02-04", "2027-02-11", "2027-02-18", "2027-02-25"]);
  });
  it("sumar meses recorta al último día del mes", () => {
    expect(addMonthsToDate("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsToDate("2027-11-30", 3)).toBe("2028-02-29");
  });
});

describe("citas recurrentes: plan", () => {
  const base = { minuteOfDay: 10 * 60, durationMinutes: 30, shifts: thursday, timeOff: [], busy: [], now };
  it("omite solo lo ocupado (BUSY) y lo que no se atiende (OFF)", () => {
    const tz = "America/Costa_Rica";
    const at = (date: string, minute: number) => zonedTimeToUtc(date, minute, tz);
    const p = planSeries({
      ...base,
      timezone: tz,
      dates: ["2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28"],
      busy: [{ start: at("2027-01-14", 10 * 60 + 15), end: at("2027-01-14", 11 * 60) }, { start: at("2027-01-28", 10 * 60 + 30), end: at("2027-01-28", 11 * 60) }],
      timeOff: [{ start: at("2027-01-21", 0), end: at("2027-01-22", 0) }],
    });
    expect(p.skipped).toEqual([{ date: "2027-01-14", reason: "BUSY" }, { date: "2027-01-21", reason: "OFF" }]);
    expect(p.starts).toEqual([at("2027-01-07", 600), at("2027-01-28", 600)]);
  });
  it("conserva la hora local cuando cambia el horario de verano", () => {
    const tz = "America/New_York";
    const p = planSeries({ ...base, timezone: tz, dates: seriesDates("2027-03-04", 1, 1) });
    expect(p.skipped).toEqual([]);
    expect(p.starts.map((s) => utcToZoned(s, tz).minute)).toEqual([600, 600, 600, 600, 600]);
    expect(new Set(p.starts.map((s) => s.getUTCHours())).size).toBe(2);
  });
});

it("una recurrente lejana se puede mover más allá de la ventana normal", () => {
  const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
  expect(rescheduleWindowDays(days(10), now)).toBe(60);
  expect(rescheduleWindowDays(days(200), now)).toBe(260);
});
