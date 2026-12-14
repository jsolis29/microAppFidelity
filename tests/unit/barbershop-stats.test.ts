import { describe, expect, it } from "vitest";
import { zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";
import {
  availableMinutes,
  datesInRange,
  noShowRate,
  occupancyRate,
  rangeDays,
  recurringInRange,
  statsRangeProblem,
  subtractIntervals,
} from "@/server/modules/barbershop/stats";

const TZ = "America/Costa_Rica"; // UTC-6, sin cambio de hora
const at = (date: string, h: number, m = 0, tz = TZ) => zonedTimeToUtc(date, h * 60 + m, tz);

describe("rango de los indicadores", () => {
  it("cuenta días inclusive y limita a 92", () => {
    expect(rangeDays("2026-03-02", "2026-03-02")).toBe(1);
    expect(rangeDays("2026-02-27", "2026-03-02")).toBe(4);
    expect(statsRangeProblem("2026-01-01", "2026-04-02")).toBeNull(); // 92 días
    expect(statsRangeProblem("2026-01-01", "2026-04-03")).toBe("TOO_LONG"); // 93 días
    expect(statsRangeProblem("2026-01-02", "2026-01-01")).toBe("ORDER");
    expect(datesInRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});

describe("tasas", () => {
  it("no asistencia: NO_SHOW / (atendidas + NO_SHOW), con muestra mínima de 5", () => {
    expect(noShowRate(3, 1)).toBeNull();
    expect(noShowRate(4, 1)).toBe(0.2);
    expect(noShowRate(0, 0, 1)).toBeNull();
    expect(noShowRate(0, 5)).toBe(1);
  });

  it("ocupación: null sin horario disponible", () => {
    expect(occupancyRate(30, 0)).toBeNull();
    expect(occupancyRate(90, 360)).toBe(0.25);
  });
});

describe("minutos disponibles", () => {
  it("resta intervalos que se solapan, tocan o quedan fuera", () => {
    const d = (h: number) => at("2026-03-02", h);
    expect(subtractIntervals([{ start: d(9), end: d(12) }], [{ start: d(10), end: d(11) }, { start: d(10), end: d(10) }])).toEqual([
      { start: d(9), end: d(10) },
      { start: d(11), end: d(12) },
    ]);
    expect(subtractIntervals([{ start: d(9), end: d(12) }], [{ start: d(8), end: d(13) }])).toEqual([]);
    expect(subtractIntervals([{ start: d(9), end: d(12) }], [{ start: d(12), end: d(13) }])).toEqual([{ start: d(9), end: d(12) }]);
  });

  it("turno partido menos un bloqueo, por día local (lunes 2026-03-02)", () => {
    const shifts = [
      { weekday: 1, startMinute: 9 * 60, endMinute: 12 * 60 },
      { weekday: 1, startMinute: 13 * 60, endMinute: 18 * 60 },
    ];
    // 3 h + 5 h = 480 min; bloqueo 11:00–14:00 quita 60 + 60 = 120.
    const timeOff = [{ start: at("2026-03-02", 11), end: at("2026-03-02", 14) }];
    expect(availableMinutes({ from: "2026-03-02", to: "2026-03-02", timezone: TZ, shifts, timeOff: [] })).toBe(480);
    expect(availableMinutes({ from: "2026-03-02", to: "2026-03-02", timezone: TZ, shifts, timeOff })).toBe(360);
    // Una semana: un solo lunes trabaja.
    expect(availableMinutes({ from: "2026-03-01", to: "2026-03-07", timezone: TZ, shifts, timeOff })).toBe(360);
    // Día libre completo.
    expect(availableMinutes({ from: "2026-03-02", to: "2026-03-02", timezone: TZ, shifts, timeOff: [{ start: at("2026-03-02", 0), end: at("2026-03-03", 0) }] })).toBe(0);
  });

  it("cuenta el tiempo real en el cambio de hora", () => {
    // Domingo 2026-03-08: en Nueva York 02:00 → 03:00. Turno 00:00–06:00 dura 5 h reales.
    const shifts = [{ weekday: 0, startMinute: 0, endMinute: 6 * 60 }];
    expect(availableMinutes({ from: "2026-03-08", to: "2026-03-08", timezone: "America/New_York", shifts, timeOff: [] })).toBe(300);
  });
});

describe("recurrentes en el rango", () => {
  it("null (\"—\") con menos de 14 días; el conteo desde 14", () => {
    expect(recurringInRange(3, "2026-03-01", "2026-03-13")).toBeNull(); // 13 días
    expect(recurringInRange(3, "2026-03-01", "2026-03-14")).toBe(3); // 14 días
    expect(recurringInRange(0, "2026-03-01", "2026-03-01")).toBeNull();
  });
});
