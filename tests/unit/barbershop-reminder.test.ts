import { describe, expect, it } from "vitest";
import { es } from "@/i18n/es";
import { renderReminder, reminderPhone, reminderProblemMessage, reminderTimingProblem, reminderWhen, type ReminderContext } from "@/server/modules/barbershop/reminder";
import { waMeUrl } from "@/server/modules/messaging/composer-domain";

const NOW = new Date("2026-12-20T15:00:00Z");
const TZ = "America/Costa_Rica"; // UTC−6
// 2026-12-23T03:30Z = martes 22 de diciembre, 21:30 en Costa Rica (en UTC ya es miércoles 23).
const START = new Date("2026-12-23T03:30:00Z");

const base: ReminderContext = {
  customerName: "María José Pérez",
  businessName: "Barbería El Corte",
  serviceName: "Corte clásico",
  professionalName: "Carlos",
  startsAt: START,
  timezone: TZ,
  country: "CR",
};

describe("reminderTimingProblem", () => {
  it("permite citas pendientes o confirmadas que no empezaron", () => {
    expect(reminderTimingProblem({ status: "PENDING", startsAt: START }, NOW)).toBeNull();
    expect(reminderTimingProblem({ status: "CONFIRMED", startsAt: START }, NOW)).toBeNull();
    expect(reminderTimingProblem({ status: "CONFIRMED", startsAt: new Date(NOW.getTime() + 1) }, NOW)).toBeNull();
  });
  it("rechaza estados finales o no activos", () => {
    for (const status of ["COMPLETED", "CANCELLED", "NO_SHOW"] as const) expect(reminderTimingProblem({ status, startsAt: START }, NOW)).toBe("NOT_ACTIVE");
  });
  it("rechaza desde el inicio de la cita", () => {
    expect(reminderTimingProblem({ status: "PENDING", startsAt: NOW }, NOW)).toBe("PAST");
    expect(reminderTimingProblem({ status: "PENDING", startsAt: new Date(NOW.getTime() - 60_000) }, NOW)).toBe("PAST");
  });
});

describe("reminderPhone", () => {
  it("con perfil usa su E.164 y no el de invitado", () => {
    expect(reminderPhone({ profile: { phoneE164: "+50688881234", anonymizedAt: null }, guestPhone: "87770000", country: "CR" })).toEqual({
      ok: true,
      e164: "+50688881234",
      kind: "MOBILE",
      whatsappLikely: true,
      source: "PROFILE",
    });
    expect(reminderPhone({ profile: { phoneE164: null, anonymizedAt: null }, guestPhone: "87770000", country: "CR" })).toEqual({ ok: false, problem: "NO_PHONE" });
  });
  it("un perfil anonimizado no se contacta", () => {
    expect(reminderPhone({ profile: { phoneE164: "+50688881234", anonymizedAt: NOW }, guestPhone: null, country: "CR" })).toEqual({ ok: false, problem: "ANONYMIZED" });
  });
  it("sin perfil normaliza el teléfono de invitado con el país del negocio", () => {
    expect(reminderPhone({ profile: null, guestPhone: " 8777-0000 ", country: "CR" })).toMatchObject({ ok: true, e164: "+50687770000", source: "GUEST" });
    expect(reminderPhone({ profile: null, guestPhone: "(506) 6111 2222", country: "CR" })).toMatchObject({ ok: true, e164: "+50661112222" });
    expect(reminderPhone({ profile: null, guestPhone: "+506 6111 2222", country: "CR" })).toMatchObject({ ok: true, e164: "+50661112222" });
  });
  it("fijo: válido pero marcado; inválido o vacío: bloqueado", () => {
    expect(reminderPhone({ profile: null, guestPhone: "2222-3333", country: "CR" })).toMatchObject({ ok: true, kind: "LANDLINE", whatsappLikely: false });
    expect(reminderPhone({ profile: null, guestPhone: "1234", country: "CR" })).toEqual({ ok: false, problem: "INVALID_PHONE" });
    expect(reminderPhone({ profile: null, guestPhone: null, country: "CR" })).toEqual({ ok: false, problem: "NO_PHONE" });
    expect(reminderPhone({ profile: null, guestPhone: "  ", country: "CR" })).toEqual({ ok: false, problem: "NO_PHONE" });
  });
});

describe("renderReminder", () => {
  it("usa la fecha y hora locales del negocio (no UTC)", () => {
    expect(reminderWhen(START, TZ)).toEqual({ date: "martes 22 de diciembre", time: "21:30" });
    expect(reminderWhen(START, "UTC")).toEqual({ date: "miércoles 23 de diciembre", time: "03:30" });
  });

  it("texto fijo en tú con primer nombre, servicio, barbero, fecha y hora", () => {
    expect(renderReminder(base)).toBe(
      [
        "Hola María, te recordamos tu cita en Barbería El Corte:",
        "Corte clásico con Carlos",
        "martes 22 de diciembre a las 21:30",
        "",
        "Si no puedes venir, avísanos respondiendo este mensaje.",
      ].join("\n"),
    );
  });

  it("agrega dirección y teléfono del negocio solo si existen", () => {
    const text = renderReminder({ ...base, businessAddress: " 100 m norte\ndel parque ", businessPhone: "2222 3333" });
    expect(text).toContain("\nDirección: 100 m norte del parque\nTeléfono: +506 2222 3333\n");
    expect(renderReminder({ ...base, businessAddress: "  ", businessPhone: "" })).not.toMatch(/Dirección|Teléfono/);
    expect(renderReminder({ ...base, businessPhone: "ext. 12" })).toContain("Teléfono: ext. 12");
  });

  it("sin nombre saluda sin nombre (no 'Hola cliente')", () => {
    expect(renderReminder({ ...base, customerName: "   " }).split("\n")[0]).toBe("Hola, te recordamos tu cita en Barbería El Corte:");
  });

  it("no hay texto libre: los valores no se expanden ni rompen el formato", () => {
    const text = renderReminder({ ...base, customerName: "{negocio}", businessName: "Pelu $& $1", serviceName: "Corte\n¡50% OFF!", professionalName: "{fecha}" });
    expect(text.split("\n")[0]).toBe("Hola {negocio}, te recordamos tu cita en Pelu $& $1:");
    expect(text.split("\n")[1]).toBe("Corte ¡50% OFF! con {fecha}");
    // Siempre las mismas líneas de la plantilla: nada que agregue el personal.
    expect(text.split("\n")).toHaveLength(5);
    expect(text.endsWith(es.agenda.reminder.template.closing)).toBe(true);
    expect(text).not.toContain(es.campaigns.footer.split("{")[0]!.trim());
  });

  it("el enlace de wa.me lleva el texto codificado y se decodifica igual", () => {
    const text = renderReminder({ ...base, businessName: "Barbería & Spa #1?" });
    const url = waMeUrl("+50688881234", text);
    expect(url.startsWith("https://wa.me/50688881234?text=")).toBe(true);
    expect(url).toContain("%0A");
    expect(url.split("?text=")[1]).not.toMatch(/[ \n&#?]/);
    expect(new URL(url).searchParams.get("text")).toBe(text);
  });
});

describe("reminderProblemMessage", () => {
  it("tiene un texto para cada motivo", () => {
    for (const p of ["NOT_ACTIVE", "PAST", "ANONYMIZED", "NO_PHONE", "INVALID_PHONE", "NO_CONTACT"] as const) expect(reminderProblemMessage(p).length).toBeGreaterThan(10);
  });
});
