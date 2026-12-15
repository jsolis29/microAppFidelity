/** INC-14: reglas puras de "Mis citas" (CIT-16) y de vincular una visita a un cliente (CIT-17). */
import { describe, expect, it } from "vitest";
import {
  agendaFilterParam,
  defaultsToMyAppointments,
  isMyAppointmentsFilter,
  linkCustomerProblem,
  LINK_CUSTOMER_WINDOW_DAYS,
  professionalLinkProblem,
  resolveAgendaProfessionals,
  stampStateAfterLink,
  wantsAllProfessionals,
} from "@/server/modules/barbershop/links";

const MINE = "0190a0b0-0000-7000-8000-000000000001";
const OTHER = "0190a0b0-0000-7000-8000-000000000002";
const DAY = 24 * 60 * 60 * 1000;

describe("Mis citas: filtro por defecto", () => {
  it("solo EMPLOYEE con barbero vinculado y activo abre en Mis citas", () => {
    expect(defaultsToMyAppointments("EMPLOYEE", { id: MINE, active: true })).toBe(true);
    expect(defaultsToMyAppointments("EMPLOYEE", { id: MINE, active: false })).toBe(false);
    expect(defaultsToMyAppointments("EMPLOYEE", null)).toBe(false);
    expect(defaultsToMyAppointments("OWNER", { id: MINE, active: true })).toBe(false);
    expect(defaultsToMyAppointments("MANAGER", { id: MINE, active: true })).toBe(false);
    expect(defaultsToMyAppointments(undefined, { id: MINE, active: true })).toBe(false);
  });

  it("la URL manda; sin URL y sin 'todos', el barbero propio si corresponde", () => {
    expect(resolveAgendaProfessionals({ requested: [OTHER], explicitAll: false, myProfessionalId: MINE, defaultMine: true })).toEqual([OTHER]);
    expect(resolveAgendaProfessionals({ requested: [], explicitAll: false, myProfessionalId: MINE, defaultMine: true })).toEqual([MINE]);
    expect(resolveAgendaProfessionals({ requested: [], explicitAll: true, myProfessionalId: MINE, defaultMine: true })).toEqual([]);
    expect(resolveAgendaProfessionals({ requested: [], explicitAll: false, myProfessionalId: MINE, defaultMine: false })).toEqual([]);
    expect(resolveAgendaProfessionals({ requested: [], explicitAll: false, myProfessionalId: null, defaultMine: true })).toEqual([]);
  });

  it("lee 'barbero=todos' y arma los enlaces que lo conservan", () => {
    expect(wantsAllProfessionals("todos")).toBe(true);
    expect(wantsAllProfessionals([MINE, " TODOS "])).toBe(true);
    expect(wantsAllProfessionals([MINE])).toBe(false);
    expect(wantsAllProfessionals(undefined)).toBe(false);
    expect(agendaFilterParam([], true)).toEqual(["todos"]);
    expect(agendaFilterParam([], false)).toEqual([]);
    expect(agendaFilterParam([MINE], true)).toEqual([MINE]);
  });

  it("reconoce el filtro 'Mis citas'", () => {
    expect(isMyAppointmentsFilter([MINE], MINE)).toBe(true);
    expect(isMyAppointmentsFilter([MINE, OTHER], MINE)).toBe(false);
    expect(isMyAppointmentsFilter([], MINE)).toBe(false);
    expect(isMyAppointmentsFilter([MINE], null)).toBe(false);
  });

  it("solo se vincula una membresía activa", () => {
    expect(professionalLinkProblem({ status: "ACTIVE" })).toBeNull();
    expect(professionalLinkProblem({ status: "REVOKED" })).toBe("INACTIVE");
    expect(professionalLinkProblem(null)).toBe("NOT_FOUND");
  });
});

describe("Vincular una visita a un cliente", () => {
  const now = new Date("2026-12-15T18:00:00Z");
  const visit = { status: "COMPLETED" as const, profileId: null, attendanceVoidedAt: null, startsAt: new Date(now.getTime() - DAY) };

  it("solo visitas atendidas, sin perfil y sin anular", () => {
    expect(linkCustomerProblem(visit, now)).toBeNull();
    expect(linkCustomerProblem({ ...visit, status: "CONFIRMED" }, now)).toBe("NOT_COMPLETED");
    expect(linkCustomerProblem({ ...visit, status: "NO_SHOW" }, now)).toBe("NOT_COMPLETED");
    expect(linkCustomerProblem({ ...visit, attendanceVoidedAt: now }, now)).toBe("VOIDED");
    expect(linkCustomerProblem({ ...visit, profileId: MINE }, now)).toBe("HAS_CUSTOMER");
  });

  it(`ventana de ${LINK_CUSTOMER_WINDOW_DAYS} días desde el inicio de la visita (borde incluido)`, () => {
    expect(LINK_CUSTOMER_WINDOW_DAYS).toBe(30);
    const edge = new Date(now.getTime() - 30 * DAY);
    expect(linkCustomerProblem({ ...visit, startsAt: edge }, now)).toBeNull();
    expect(linkCustomerProblem({ ...visit, startsAt: new Date(edge.getTime() - 1) }, now)).toBe("TOO_OLD");
  });

  it("vincular no sella: el NOT_APPLICABLE de invitado vuelve a NONE y lo demás no cambia", () => {
    expect(stampStateAfterLink({ stampStatus: "NOT_APPLICABLE", stampDenialReason: "GUEST" })).toEqual({ stampStatus: "NONE", stampDenialReason: null });
    expect(stampStateAfterLink({ stampStatus: "NONE", stampDenialReason: null })).toEqual({ stampStatus: "NONE", stampDenialReason: null });
    expect(stampStateAfterLink({ stampStatus: "NOT_APPLICABLE", stampDenialReason: "OUT_OF_DAY" })).toEqual({ stampStatus: "NOT_APPLICABLE", stampDenialReason: "OUT_OF_DAY" });
  });
});
