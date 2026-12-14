import { describe, expect, it } from "vitest";
import {
  addDaysToDate,
  availableSlots,
  formatTimeOfDay,
  localDayBounds,
  parseLocalDate,
  parseTimeOfDay,
  timeOffInterval,
  todayIn,
  utcToZoned,
  validateWeeklySchedule,
  weekdayOf,
  zonedTimeToUtc,
  type Shift,
} from "@/server/modules/barbershop/scheduling";

const CR = "America/Costa_Rica";
const NY = "America/New_York";
const iso = (d: Date) => d.toISOString();
const isos = (ds: Date[]) => ds.map(iso);
const h = (hh: number, mm = 0) => hh * 60 + mm;
/** Hora local "HH:MM" de cada inicio, en la zona dada. */
const local = (ds: Date[], tz: string) => ds.map((d) => formatTimeOfDay(utcToZoned(d, tz).minute));

describe("fechas de calendario", () => {
  it("valida fechas reales y calcula el día de la semana (0 = domingo)", () => {
    expect(parseLocalDate("2026-02-29")).toBeNull();
    expect(parseLocalDate("2028-02-29")).toEqual({ y: 2028, m: 2, d: 29 });
    expect(parseLocalDate("2026-13-01")).toBeNull();
    expect(parseLocalDate("14/12/2026")).toBeNull();
    expect(weekdayOf("2026-12-13")).toBe(0);
    expect(weekdayOf("2026-12-14")).toBe(1);
    expect(weekdayOf("2026-12-19")).toBe(6);
    expect(addDaysToDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToDate("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("horas HH:MM", () => {
    expect(parseTimeOfDay("09:30")).toBe(570);
    expect(parseTimeOfDay("24:00")).toBe(1440);
    expect(parseTimeOfDay("24:30")).toBeNull();
    expect(parseTimeOfDay("9:30")).toBeNull();
    expect(parseTimeOfDay("12:60")).toBeNull();
    expect(formatTimeOfDay(570)).toBe("09:30");
  });
});

describe("zonas horarias (sin dependencias, con Intl)", () => {
  it("Costa Rica: UTC−6 todo el año", () => {
    expect(iso(zonedTimeToUtc("2026-12-14", h(9), CR))).toBe("2026-12-14T15:00:00.000Z");
    expect(iso(zonedTimeToUtc("2026-06-14", h(9), CR))).toBe("2026-06-14T15:00:00.000Z");
    expect(iso(zonedTimeToUtc("2026-12-14", 1440, CR))).toBe("2026-12-15T06:00:00.000Z");
    expect(utcToZoned(new Date("2026-12-15T05:59:00Z"), CR)).toEqual({ date: "2026-12-14", minute: h(23, 59) });
    expect(todayIn(CR, new Date("2026-12-15T05:00:00Z"))).toBe("2026-12-14");
  });

  it("Nueva York, inicio del horario de verano (2026-03-08): la hora inexistente avanza y el día dura 23 h", () => {
    expect(iso(zonedTimeToUtc("2026-03-08", h(1), NY))).toBe("2026-03-08T06:00:00.000Z"); // EST
    expect(iso(zonedTimeToUtc("2026-03-08", h(3), NY))).toBe("2026-03-08T07:00:00.000Z"); // EDT
    expect(iso(zonedTimeToUtc("2026-03-08", h(2, 30), NY))).toBe("2026-03-08T07:30:00.000Z"); // 02:30 → 03:30
    const day = localDayBounds("2026-03-08", NY);
    expect((day.end.getTime() - day.start.getTime()) / 3_600_000).toBe(23);
  });

  it("Nueva York, fin del horario de verano (2026-11-01): la hora repetida toma la primera y el día dura 25 h", () => {
    expect(iso(zonedTimeToUtc("2026-11-01", h(1, 30), NY))).toBe("2026-11-01T05:30:00.000Z"); // EDT (primera)
    expect(iso(zonedTimeToUtc("2026-11-01", h(3), NY))).toBe("2026-11-01T08:00:00.000Z"); // EST
    const day = localDayBounds("2026-11-01", NY);
    expect((day.end.getTime() - day.start.getTime()) / 3_600_000).toBe(25);
    expect(utcToZoned(new Date("2026-11-01T06:30:00Z"), NY)).toEqual({ date: "2026-11-01", minute: h(1, 30) }); // segunda 01:30
  });

  it("ida y vuelta en días normales", () => {
    for (const tz of [CR, NY, "Europe/Madrid", "Asia/Kolkata"]) {
      for (const minute of [0, h(9, 15), h(23, 55)]) {
        expect(utcToZoned(zonedTimeToUtc("2026-07-15", minute, tz), tz)).toEqual({ date: "2026-07-15", minute });
      }
    }
  });
});

describe("validateWeeklySchedule", () => {
  it("acepta turnos partidos y contiguos", () => {
    expect(validateWeeklySchedule([
      { weekday: 1, startMinute: h(9), endMinute: h(12) },
      { weekday: 1, startMinute: h(12), endMinute: h(13) },
      { weekday: 1, startMinute: h(14), endMinute: h(18) },
      { weekday: 0, startMinute: 0, endMinute: 1440 },
    ])).toEqual([]);
  });

  it("detecta solapes, orden, rangos, múltiplos de 5, día inválido y exceso de turnos", () => {
    expect(validateWeeklySchedule([
      { weekday: 2, startMinute: h(9), endMinute: h(12) },
      { weekday: 2, startMinute: h(11), endMinute: h(13) },
    ])).toEqual([{ index: 1, problem: "OVERLAP" }]);
    expect(validateWeeklySchedule([{ weekday: 2, startMinute: h(12), endMinute: h(9) }])).toEqual([{ index: 0, problem: "ORDER" }]);
    expect(validateWeeklySchedule([{ weekday: 2, startMinute: h(9), endMinute: h(9) }])).toEqual([{ index: 0, problem: "ORDER" }]);
    expect(validateWeeklySchedule([{ weekday: 2, startMinute: -5, endMinute: h(9) }])).toEqual([{ index: 0, problem: "RANGE" }]);
    expect(validateWeeklySchedule([{ weekday: 2, startMinute: h(9), endMinute: 1445 }])).toEqual([{ index: 0, problem: "RANGE" }]);
    expect(validateWeeklySchedule([{ weekday: 2, startMinute: h(9, 7), endMinute: h(10) }])).toEqual([{ index: 0, problem: "STEP" }]);
    expect(validateWeeklySchedule([{ weekday: 7, startMinute: h(9), endMinute: h(10) }])).toEqual([{ index: 0, problem: "WEEKDAY" }]);
    const five = [8, 10, 12, 14, 16].map((x) => ({ weekday: 3, startMinute: h(x), endMinute: h(x + 1) }));
    expect(validateWeeklySchedule(five)).toEqual([{ index: 4, problem: "TOO_MANY" }]);
  });
});

describe("availableSlots", () => {
  // 2026-12-14 es lunes (weekday 1).
  const monday = "2026-12-14";
  const split: Shift[] = [
    { weekday: 1, startMinute: h(9), endMinute: h(12) },
    { weekday: 1, startMinute: h(14), endMinute: h(18) },
  ];
  const longAgo = new Date("2026-01-01T00:00:00Z");
  const base = { date: monday, timezone: CR, shifts: split, timeOff: [], busy: [], durationMinutes: 30, now: longAgo };

  it("turnos partidos: cada inicio cabe entero en un turno, incluido el último que termina justo al cierre", () => {
    const slots = local(availableSlots(base), CR);
    expect(slots[0]).toBe("09:00");
    expect(slots).toContain("11:30"); // termina a las 12:00 (borde)
    expect(slots).not.toContain("11:45");
    expect(slots).not.toContain("12:00");
    expect(slots).not.toContain("13:45");
    expect(slots).toContain("14:00");
    expect(slots.at(-1)).toBe("17:30");
    expect(slots).toHaveLength(11 + 15);
    expect(iso(availableSlots(base)[0]!)).toBe("2026-12-14T15:00:00.000Z");
  });

  it("otro día de la semana sin turnos: no hay horarios", () => {
    expect(availableSlots({ ...base, date: "2026-12-15" })).toEqual([]);
  });

  it("día libre completo y parcial", () => {
    const full = timeOffInterval({ startDate: monday, endDate: monday }, CR);
    expect(availableSlots({ ...base, timeOff: [full] })).toEqual([]);

    const partial = { start: zonedTimeToUtc(monday, h(10), CR), end: zonedTimeToUtc(monday, h(11), CR) };
    const morning = local(availableSlots({ ...base, timeOff: [partial] }), CR).filter((x) => x < "12:00");
    expect(morning).toEqual(["09:00", "09:15", "09:30", "11:00", "11:15", "11:30"]);
  });

  it("la ocupación (busy) bloquea igual que un día libre", () => {
    const busy = [{ start: zonedTimeToUtc(monday, h(14), CR), end: zonedTimeToUtc(monday, h(17), CR) }];
    const afternoon = local(availableSlots({ ...base, busy }), CR).filter((x) => x >= "12:00");
    expect(afternoon).toEqual(["17:00", "17:15", "17:30"]);
  });

  it("B: los inicios caen en la rejilla local desde la medianoche, no desde el inicio del turno", () => {
    const odd: Shift[] = [{ weekday: 1, startMinute: h(9, 5), endMinute: h(10) }];
    expect(local(availableSlots({ ...base, shifts: odd, durationMinutes: 15 }), CR)).toEqual(["09:15", "09:30", "09:45"]);
    expect(local(availableSlots({ ...base, shifts: odd, durationMinutes: 15, stepMinutes: 30 }), CR)).toEqual(["09:30"]);
    expect(local(availableSlots({ ...base, shifts: odd, durationMinutes: 15, stepMinutes: 5 }), CR)).toHaveLength(9);
    expect(() => availableSlots({ ...base, stepMinutes: 7 })).toThrow(RangeError);
  });

  it("A: turnos contiguos se fusionan y un servicio puede cruzar el límite", () => {
    const contiguous: Shift[] = [
      { weekday: 1, startMinute: h(9), endMinute: h(12) },
      { weekday: 1, startMinute: h(12), endMinute: h(18) },
    ];
    const slots = local(availableSlots({ ...base, shifts: contiguous }), CR);
    expect(slots).toContain("11:30");
    expect(slots).toContain("11:45");
    expect(slots).toContain("12:00");
    expect(slots).toHaveLength(35); // 09:00 … 17:30 cada 15 min
    expect(new Set(slots).size).toBe(slots.length);
    // Turnos solapados (si llegaran) tampoco duplican inicios.
    const overlapping: Shift[] = [...contiguous, { weekday: 1, startMinute: h(10), endMinute: h(13) }];
    expect(local(availableSlots({ ...base, shifts: overlapping }), CR)).toEqual(slots);
  });

  it("A + B: turnos contiguos con horas sueltas, alineados a la rejilla y cruzando el límite", () => {
    const shifts: Shift[] = [
      { weekday: 1, startMinute: h(9, 5), endMinute: h(12, 10) },
      { weekday: 1, startMinute: h(12, 10), endMinute: h(13, 5) },
    ];
    expect(local(availableSlots({ ...base, shifts, durationMinutes: 60 }), CR)).toEqual(["09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00", "11:15", "11:30", "11:45", "12:00"]);
  });

  it("A + B en un día de cambio de hora de Nueva York: rejilla en hora de pared", () => {
    // 2026-03-08 (domingo): 02:00 EST → 03:00 EDT. Turnos contiguos 01:05–02:00 (EST) y 03:00–04:00 (EDT).
    const spring: Shift[] = [
      { weekday: 0, startMinute: h(1, 5), endMinute: h(2) },
      { weekday: 0, startMinute: h(3), endMinute: h(4) },
    ];
    const s1 = availableSlots({ date: "2026-03-08", timezone: NY, shifts: spring, timeOff: [], busy: [], durationMinutes: 30, now: new Date(0) });
    expect(local(s1, NY)).toEqual(["01:15", "01:30", "01:45", "03:00", "03:15", "03:30"]);
    expect(isos(s1).slice(2, 4)).toEqual(["2026-03-08T06:45:00.000Z", "2026-03-08T07:00:00.000Z"]); // 01:45 EST + 30 min = 03:15 EDT
    // 2026-11-01: la hora 01:00–02:00 se repite; la rejilla ofrece ambas ocurrencias.
    const fall: Shift[] = [{ weekday: 0, startMinute: h(0, 50), endMinute: h(2) }];
    const s2 = availableSlots({ date: "2026-11-01", timezone: NY, shifts: fall, timeOff: [], busy: [], durationMinutes: 30, stepMinutes: 30, now: new Date(0) });
    expect(local(s2, NY)).toEqual(["01:00", "01:30", "01:00", "01:30"]);
    expect(isos(s2)).toEqual(["2026-11-01T05:00:00.000Z", "2026-11-01T05:30:00.000Z", "2026-11-01T06:00:00.000Z", "2026-11-01T06:30:00.000Z"]);
  });

  it("excluye horarios en el pasado", () => {
    const now = zonedTimeToUtc(monday, h(10, 5), CR);
    const slots = local(availableSlots({ ...base, now }), CR).filter((x) => x < "12:00");
    expect(slots).toEqual(["10:15", "10:30", "10:45", "11:00", "11:15", "11:30"]);
    expect(availableSlots({ ...base, now: new Date("2027-01-01T00:00:00Z") })).toEqual([]);
  });

  it("un servicio más largo que el turno no cabe", () => {
    expect(availableSlots({ ...base, durationMinutes: h(4, 5) })).toEqual([]);
    expect(local(availableSlots({ ...base, durationMinutes: h(4) }), CR)).toEqual(["14:00"]);
  });

  it("días de cambio de hora en Nueva York: el turno dura el tiempo real", () => {
    const night: Shift[] = [{ weekday: 0, startMinute: 0, endMinute: h(4) }];
    const spring = availableSlots({ date: "2026-03-08", timezone: NY, shifts: night, timeOff: [], busy: [], durationMinutes: 60, stepMinutes: 60, now: longAgo });
    expect(isos(spring)).toEqual(["2026-03-08T05:00:00.000Z", "2026-03-08T06:00:00.000Z", "2026-03-08T07:00:00.000Z"]);
    expect(local(spring, NY)).toEqual(["00:00", "01:00", "03:00"]);

    const fall = availableSlots({ date: "2026-11-01", timezone: NY, shifts: night, timeOff: [], busy: [], durationMinutes: 60, stepMinutes: 60, now: longAgo });
    expect(fall).toHaveLength(5);
    expect(local(fall, NY)).toEqual(["00:00", "01:00", "01:00", "02:00", "03:00"]);

    const day: Shift[] = [{ weekday: 0, startMinute: h(9), endMinute: h(10) }];
    expect(isos(availableSlots({ date: "2026-03-08", timezone: NY, shifts: day, timeOff: [], busy: [], durationMinutes: 60, now: longAgo }))).toEqual(["2026-03-08T13:00:00.000Z"]);
    expect(isos(availableSlots({ date: "2026-11-01", timezone: NY, shifts: day, timeOff: [], busy: [], durationMinutes: 60, now: longAgo }))).toEqual(["2026-11-01T14:00:00.000Z"]);
  });

  it("timeOffInterval: días completos inclusive, o con horas", () => {
    const days = timeOffInterval({ startDate: "2026-12-24", endDate: "2026-12-25" }, CR);
    expect(iso(days.start)).toBe("2026-12-24T06:00:00.000Z");
    expect(iso(days.end)).toBe("2026-12-26T06:00:00.000Z");
    const hours = timeOffInterval({ startDate: "2026-12-24", endDate: "2026-12-24", startMinute: h(13), endMinute: h(15) }, CR);
    expect(iso(hours.start)).toBe("2026-12-24T19:00:00.000Z");
    expect(iso(hours.end)).toBe("2026-12-24T21:00:00.000Z");
  });
});
