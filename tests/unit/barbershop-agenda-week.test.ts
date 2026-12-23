import { describe, expect, it } from "vitest";
import {
  agendaHref,
  parseAgendaView,
  firstName,
  groupByLocalDay,
  localWeekBounds,
  MAX_PROFESSIONAL_FILTER,
  professionalDayOff,
  readProfessionalFilter,
  weekDates,
  weekStartOf,
} from "@/server/modules/barbershop/agenda-week";
import { agendaDaySchema, agendaWeekSchema } from "@/server/modules/barbershop/schemas";
import { zonedTimeToUtc } from "@/server/modules/barbershop/scheduling";

const CR = "America/Costa_Rica"; // UTC−6, sin cambio de hora
const TOKYO = "Asia/Tokyo"; // UTC+9, sin cambio de hora
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("weekStartOf / weekDates", () => {
  it("la semana empieza el lunes", () => {
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14"); // lunes
    expect(weekStartOf("2026-12-16")).toBe("2026-12-14"); // miércoles
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14"); // domingo → lunes anterior
    expect(weekStartOf("2026-12-21")).toBe("2026-12-21");
  });

  it("cruza mes y año", () => {
    expect(weekDates("2026-01-01")).toEqual(["2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"]);
    expect(weekDates("2026-03-01")).toEqual(["2026-02-23", "2026-02-24", "2026-02-25", "2026-02-26", "2026-02-27", "2026-02-28", "2026-03-01"]);
    expect(weekDates("2028-03-01")[0]).toBe("2028-02-28"); // año bisiesto: 28 y 29 de febrero en la semana
    expect(weekDates("2028-03-01")[1]).toBe("2028-02-29");
  });

  it("rechaza fechas inválidas", () => {
    expect(() => weekStartOf("2026-02-30")).toThrow(RangeError);
  });
});

describe("localWeekBounds", () => {
  it("lunes 00:00 local → lunes siguiente 00:00 local, en UTC (Costa Rica, UTC−6)", () => {
    const r = localWeekBounds("2026-12-17", CR);
    expect(r.start.toISOString()).toBe("2026-12-14T06:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-21T06:00:00.000Z");
  });

  it("zona adelantada a UTC: el inicio cae el domingo en UTC (Tokio, UTC+9)", () => {
    const r = localWeekBounds("2026-12-14", TOKYO);
    expect(r.start.toISOString()).toBe("2026-12-13T15:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-20T15:00:00.000Z");
  });

  it("semana que cruza el año", () => {
    const r = localWeekBounds("2026-01-01", CR);
    expect(r.start.toISOString()).toBe("2025-12-29T06:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-01-05T06:00:00.000Z");
  });
});

describe("groupByLocalDay", () => {
  const dates = weekDates("2026-12-14");

  it("23:30 local que en UTC ya es el día siguiente queda en su día local", () => {
    const late = { id: "late", startsAt: zonedTimeToUtc("2026-12-15", 23 * 60 + 30, CR) };
    expect(late.startsAt.toISOString()).toBe("2026-12-16T05:30:00.000Z");
    const g = groupByLocalDay([late], dates, CR);
    expect(g.get("2026-12-15")).toEqual([late]);
    expect(g.get("2026-12-16")).toEqual([]);
  });

  it("00:30 local que en UTC todavía es el día anterior (Tokio)", () => {
    const early = { id: "early", startsAt: zonedTimeToUtc("2026-12-14", 30, TOKYO) };
    expect(early.startsAt.toISOString().slice(0, 10)).toBe("2026-12-13");
    expect(groupByLocalDay([early], dates, TOKYO).get("2026-12-14")).toEqual([early]);
  });

  it("los 7 días aparecen aunque estén vacíos; lo de fuera de la semana se descarta; conserva el orden", () => {
    const a = { id: "a", startsAt: zonedTimeToUtc("2026-12-20", 9 * 60, CR) };
    const b = { id: "b", startsAt: zonedTimeToUtc("2026-12-20", 10 * 60, CR) };
    const outside = { id: "x", startsAt: zonedTimeToUtc("2026-12-21", 0, CR) };
    const g = groupByLocalDay([a, b, outside], dates, CR);
    expect([...g.keys()]).toEqual(dates);
    expect(g.get("2026-12-20")!.map((x) => x.id)).toEqual(["a", "b"]);
    expect([...g.values()].flat().map((x) => x.id)).not.toContain("x");
  });
});

describe("professionalDayOff", () => {
  const shifts = [{ weekday: 1, startMinute: 9 * 60, endMinute: 13 * 60 }, { weekday: 1, startMinute: 14 * 60, endMinute: 18 * 60 }];
  const at = (date: string, h: number) => zonedTimeToUtc(date, h * 60, CR);

  it("sin turno ese día de la semana", () => {
    expect(professionalDayOff("2026-12-15", CR, { weekdays: shifts, timeOff: [] })).toBe("NO_SHIFT"); // martes
    expect(professionalDayOff("2026-12-14", CR, { weekdays: shifts, timeOff: [] })).toBeNull(); // lunes
  });

  it("día libre que cubre todos los turnos (también con bloques contiguos)", () => {
    const fullDay = [{ start: at("2026-12-14", 0), end: at("2026-12-15", 0) }];
    expect(professionalDayOff("2026-12-14", CR, { weekdays: shifts, timeOff: fullDay })).toBe("TIME_OFF");
    const pieces = [{ start: at("2026-12-14", 8), end: at("2026-12-14", 12) }, { start: at("2026-12-14", 12), end: at("2026-12-14", 19) }];
    expect(professionalDayOff("2026-12-14", CR, { weekdays: shifts, timeOff: pieces })).toBe("TIME_OFF");
  });

  it("un bloqueo parcial no lo marca como libre", () => {
    const morning = [{ start: at("2026-12-14", 9), end: at("2026-12-14", 13) }];
    expect(professionalDayOff("2026-12-14", CR, { weekdays: shifts, timeOff: morning })).toBeNull();
  });
});

describe("filtro de barberos en la URL", () => {
  it("readProfessionalFilter: uno o varios, sin repetir, solo UUID, máximo 20", () => {
    expect(readProfessionalFilter(undefined)).toEqual([]);
    expect(readProfessionalFilter(ID1)).toEqual([ID1]);
    expect(readProfessionalFilter([ID1, ID2.toUpperCase(), ID1, "x", ""])).toEqual([ID1, ID2]);
    const many = Array.from({ length: 25 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(readProfessionalFilter(many)).toHaveLength(MAX_PROFESSIONAL_FILTER);
  });

  it("agendaHref conserva vista, fecha y barberos; la semana es la vista por defecto", () => {
    expect(agendaHref("/panel/x/agenda", {})).toBe("/panel/x/agenda");
    expect(agendaHref("/panel/x/agenda", { vista: "dia", fecha: "2026-12-15" })).toBe("/panel/x/agenda?vista=dia&fecha=2026-12-15");
    expect(agendaHref("/panel/x/agenda", { vista: "semana", fecha: "2026-12-14", barberos: [ID1, ID2] })).toBe(
      `/panel/x/agenda?fecha=2026-12-14&barbero=${ID1}&barbero=${ID2}`,
    );
  });

  it("parseAgendaView: semana por defecto (también con el ?vista=semana de los enlaces viejos); día solo con vista=dia", () => {
    expect(parseAgendaView(undefined)).toBe("semana");
    expect(parseAgendaView("semana")).toBe("semana");
    expect(parseAgendaView("otra")).toBe("semana");
    expect(parseAgendaView(["dia"])).toBe("semana");
    expect(parseAgendaView("dia")).toBe("dia");
  });

  it("firstName", () => {
    expect(firstName("  Luis   Cliente ")).toBe("Luis");
    expect(firstName("Pedro")).toBe("Pedro");
    expect(firstName("")).toBe("");
  });

  it("esquemas: acepta uno o varios UUID, descarta vacíos y repetidos; rechaza inválidos y más de 20", () => {
    expect(agendaWeekSchema.parse({}).professionalIds).toEqual([]);
    expect(agendaWeekSchema.parse({ professionalIds: ID1 }).professionalIds).toEqual([ID1]);
    expect(agendaWeekSchema.parse({ professionalIds: [ID1, "", ID1.toUpperCase(), ID2] }).professionalIds).toEqual([ID1, ID2]);
    expect(agendaWeekSchema.safeParse({ professionalIds: ["nope"] }).success).toBe(false);
    expect(agendaWeekSchema.safeParse({ date: "2026-13-01" }).success).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(agendaWeekSchema.safeParse({ professionalIds: many }).success).toBe(false);
    expect(agendaDaySchema.parse({ professionalId: ID1 })).toMatchObject({ professionalId: ID1, professionalIds: [] });
  });
});
