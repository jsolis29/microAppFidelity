import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prismaBase, disconnectPrisma } from "@/server/db/client";
import { withTenant } from "@/server/db/tenant";
import type { StaffActor } from "@/server/auth/rbac";
import { addDaysToDate, localDayBounds, todayIn } from "@/server/modules/barbershop/scheduling";
import { canPrepareCampaign } from "@/server/modules/promotions/domain";
import {
  changePromotionStatus,
  createPromotion,
  duplicatePromotion,
  getPromotion,
  listPromotions,
  updatePromotion,
} from "@/server/modules/promotions/service";
import { actorFor, addMember, createTenantWithStaff, createTestUser, ctx } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Bogota"; // zona de createTestBusiness
const DAY = 86_400_000;
const today = () => todayIn(TZ);
const inDays = (n: number) => addDaysToDate(today(), n);

const percentInput = (over: Record<string, unknown> = {}) => ({
  template: "PERCENT",
  name: "Diciembre feliz",
  benefitType: "PERCENT",
  percent: "15",
  startDate: today(),
  endDate: inDays(30),
  terms: "No acumulable.",
  ...over,
});

async function auditActions(businessId: string, entityId: string) {
  const rows = await withTenant(businessId, (tx) =>
    tx.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { action: true, metadata: true } }),
  );
  return rows;
}

describe("Promociones: CRUD y ciclo de vida", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let manager: StaffActor;

  beforeAll(async () => {
    t = await createTenantWithStaff({ name: "Barbería Promo", category: "BARBERSHOP" });
    const u = await createTestUser();
    await addMember(t.business.id, u.id, "MANAGER");
    manager = await actorFor(u.id);
  });

  it("PRO-01: crea un borrador con días locales del negocio (fin exclusivo) y lo audita", async () => {
    const p = await createPromotion(t.owner, t.business.id, percentInput(), ctx);
    expect(p).toMatchObject({ status: "DRAFT", template: "PERCENT", benefitType: "PERCENT", benefitValue: 15, benefitText: null, createdById: t.owner.userId });
    expect(p.startsAt).toEqual(localDayBounds(today(), TZ).start);
    expect(p.endsAt).toEqual(localDayBounds(inDays(30), TZ).end);

    const view = await getPromotion(manager, t.business.id, p.id);
    expect(view.promotion).toMatchObject({ effectiveStatus: "DRAFT", startDate: today(), endDate: inDays(30), editMode: "ALL", transitions: ["ACTIVE"] });
    expect(view.promotion.benefitLabel).toBe("15 % de descuento");
    expect((await auditActions(t.business.id, p.id)).map((a) => a.action)).toEqual(["promotion.created"]);
  });

  it("PRO-03: monto fijo en centavos de la moneda del negocio y personalizada con texto", async () => {
    const fixed = await createPromotion(manager, t.business.id, { template: "FIXED", name: "Fijo", benefitType: "FIXED_AMOUNT", amount: "2000", startDate: today() }, ctx);
    expect(fixed).toMatchObject({ benefitType: "FIXED_AMOUNT", benefitValue: 200_000, endsAt: null });
    const custom = await createPromotion(manager, t.business.id, { template: "FREQUENCY", name: "Frecuentes", benefitType: "CUSTOM", benefitText: "Lavado gratis", startDate: today() }, ctx);
    expect(custom).toMatchObject({ template: "FREQUENCY", benefitType: "CUSTOM", benefitValue: null, benefitText: "Lavado gratis" });
  });

  it("CA-PRO-01 y PRO-RN-04: errores de validación por campo", async () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ percent: "0" }, "percent", "El porcentaje debe estar entre 1 y 100"],
      [{ percent: "101" }, "percent", "El porcentaje debe estar entre 1 y 100"],
      [{ template: "FIXED", benefitType: "FIXED_AMOUNT", amount: "0" }, "amount", "El monto debe ser mayor que 0 (solo números, con hasta 2 decimales)."],
      [{ template: "CUSTOM", benefitType: "CUSTOM", benefitText: "   " }, "benefitText", "Describe el beneficio."],
      [{ endDate: inDays(-1), startDate: inDays(-5) }, "endDate", "La fecha de fin ya pasó."],
      [{ endDate: today(), startDate: inDays(1) }, "endDate", "La fecha de fin no puede ser anterior al inicio."],
      [{ name: "  " }, "name", "Escribe el nombre."],
    ];
    for (const [over, field, message] of cases) {
      await expect(createPromotion(t.owner, t.business.id, percentInput(over), ctx), JSON.stringify(over)).rejects.toMatchObject({
        code: "VALIDATION",
        fieldErrors: { [field]: [message] },
      });
    }
  });

  it("PRO-02: DRAFT → ACTIVE → PAUSED → ACTIVE → ENDED, con auditoría; ENDED es terminal", async () => {
    const p = await createPromotion(t.owner, t.business.id, percentInput({ name: "Ciclo" }), ctx);
    await expect(changePromotionStatus(t.owner, t.business.id, p.id, { to: "PAUSED" }, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx)).status).toBe("ACTIVE");
    // Doble clic: mismo estado, sin cambios ni auditoría repetida.
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
    expect((await changePromotionStatus(manager, t.business.id, p.id, { to: "PAUSED" }, ctx)).status).toBe("PAUSED");
    expect((await getPromotion(t.owner, t.business.id, p.id)).promotion.effectiveStatus).toBe("PAUSED");
    expect((await changePromotionStatus(manager, t.business.id, p.id, { to: "ACTIVE" }, ctx)).status).toBe("ACTIVE");
    expect((await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ENDED" }, ctx)).status).toBe("ENDED");
    await expect(changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "Esta promoción ya finalizó.",
    });
    await expect(updatePromotion(t.owner, t.business.id, p.id, { description: "x" }, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(changePromotionStatus(t.owner, t.business.id, p.id, { to: "DRAFT" }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });

    const audits = await auditActions(t.business.id, p.id);
    expect(audits.map((a) => a.action)).toEqual([
      "promotion.created",
      "promotion.activated",
      "promotion.paused",
      "promotion.resumed",
      "promotion.ended",
    ]);
    expect(audits[4]!.metadata).toEqual({ from: "ACTIVE", to: "ENDED" });
  });

  it("borrador: se edita todo; publicada: solo descripción, condiciones y extender el fin", async () => {
    const p = await createPromotion(t.owner, t.business.id, percentInput({ name: "Editable" }), ctx);
    const edited = await updatePromotion(t.owner, t.business.id, p.id, percentInput({ name: "Editada", percent: "20", startDate: inDays(1), endDate: inDays(10) }), ctx);
    expect(edited).toMatchObject({ name: "Editada", benefitValue: 20, startsAt: localDayBounds(inDays(1), TZ).start, endsAt: localDayBounds(inDays(10), TZ).end });

    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
    // Inicio futuro: activada pero "Programada".
    expect((await getPromotion(t.owner, t.business.id, p.id)).promotion).toMatchObject({ effectiveStatus: "SCHEDULED", editMode: "LIVE" });

    // Los campos bloqueados se ignoran; el fin se puede extender.
    // Las condiciones omitidas se conservan (B-1).
    const live = await updatePromotion(t.owner, t.business.id, p.id, { name: "Hack", percent: "99", description: "Nueva descripción", endDate: inDays(20) }, ctx);
    expect(live).toMatchObject({ name: "Editada", benefitValue: 20, description: "Nueva descripción", terms: "No acumulable.", endsAt: localDayBounds(inDays(20), TZ).end });
    // Acortar no.
    await expect(updatePromotion(t.owner, t.business.id, p.id, { endDate: inDays(15) }, ctx)).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { endDate: ["Solo puedes extender la fecha de fin."] },
    });
    // B-1: `{}` no cambia nada (antes borraba descripción, condiciones y fin a la vez).
    expect(await updatePromotion(t.owner, t.business.id, p.id, {}, ctx)).toMatchObject({
      description: "Nueva descripción",
      terms: "No acumulable.",
      endsAt: localDayBounds(inDays(20), TZ).end,
    });
    // Quitar el fin solo con la casilla explícita; luego ya no se puede volver a poner uno.
    expect((await updatePromotion(t.owner, t.business.id, p.id, { noEnd: "on", endDate: inDays(20) }, ctx)).endsAt).toBeNull();
    await expect(updatePromotion(t.owner, t.business.id, p.id, { endDate: inDays(40) }, ctx)).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await auditActions(t.business.id, p.id)).filter((a) => a.action === "promotion.updated")).toHaveLength(4);
  });

  describe("B-1: edición en vivo sin borrados accidentales", () => {
    async function published(name: string) {
      const p = await createPromotion(t.owner, t.business.id, percentInput({ name, description: "Descripción", endDate: inDays(10) }), ctx);
      await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
      return p;
    }
    const tenDays = () => localDayBounds(inDays(10), TZ).end;

    it("vaciar el campo de fecha (como llega del formulario) conserva el fin actual", async () => {
      const p = await published("Fin conservado");
      for (const endDate of [undefined, "", "   ", null]) {
        const r = await updatePromotion(t.owner, t.business.id, p.id, { endDate, description: "Otra" }, ctx);
        expect(r.endsAt, String(endDate)).toEqual(tenDays());
      }
    });

    it("noEnd=on quita el fin (aunque venga la fecha prellenada) y lo audita con from/to", async () => {
      const p = await published("Sin fin explícito");
      const r = await updatePromotion(t.owner, t.business.id, p.id, { noEnd: "on", endDate: inDays(10) }, ctx);
      expect(r.endsAt).toBeNull();
      const updates = (await auditActions(t.business.id, p.id)).filter((a) => a.action === "promotion.updated");
      expect(updates.at(-1)!.metadata).toEqual({ mode: "LIVE", status: "ACTIVE", endsAt: { from: tenDays().toISOString(), to: null } });
    });

    it("extender el fin audita metadata.endsAt {from,to}; sin cambio de fin no hay endsAt", async () => {
      const p = await published("Extiende");
      await updatePromotion(t.owner, t.business.id, p.id, { endDate: inDays(12) }, ctx);
      await updatePromotion(t.owner, t.business.id, p.id, { description: "Solo texto" }, ctx);
      const updates = (await auditActions(t.business.id, p.id)).filter((a) => a.action === "promotion.updated");
      expect(updates.map((a) => a.metadata)).toEqual([
        { mode: "LIVE", status: "ACTIVE", endsAt: { from: tenDays().toISOString(), to: localDayBounds(inDays(12), TZ).end.toISOString() } },
        { mode: "LIVE", status: "ACTIVE" },
      ]);
    });

    it("description/terms omitidos se conservan; solo una cadena vacía los borra", async () => {
      const p = await published("Textos");
      expect(await updatePromotion(t.owner, t.business.id, p.id, { terms: "Nuevas" }, ctx)).toMatchObject({ description: "Descripción", terms: "Nuevas" });
      expect(await updatePromotion(t.owner, t.business.id, p.id, { description: "" }, ctx)).toMatchObject({ description: null, terms: "Nuevas" });
      expect(await updatePromotion(t.owner, t.business.id, p.id, { terms: "  " }, ctx)).toMatchObject({ description: null, terms: null });
    });
  });

  it("CA-PRO-02: ACTIVE con fin ayer se ve 'Finalizada', no admite campañas ni cambios de estado", async () => {
    const p = await createPromotion(t.owner, t.business.id, percentInput({ name: "Vence" }), ctx);
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
    // Simula el paso del tiempo: la vigencia terminó ayer (sin cron, el estado guardado sigue ACTIVE).
    await withTenant(t.business.id, (tx) =>
      tx.promotion.update({ where: { id: p.id }, data: { startsAt: new Date(Date.now() - 10 * DAY), endsAt: localDayBounds(inDays(-1), TZ).end } }),
    );
    const list = await listPromotions(t.owner, t.business.id);
    const row = list.items.find((x) => x.id === p.id)!;
    expect(row).toMatchObject({ status: "ACTIVE", effectiveStatus: "ENDED", editMode: "NONE", transitions: [] });
    expect(canPrepareCampaign(row, new Date())).toBe(false);
    for (const to of ["PAUSED", "ENDED"] as const) {
      await expect(changePromotionStatus(t.owner, t.business.id, p.id, { to }, ctx)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    // Pausada y vencida tampoco se reanuda.
    const q = await createPromotion(t.owner, t.business.id, percentInput({ name: "Pausada vence" }), ctx);
    await changePromotionStatus(t.owner, t.business.id, q.id, { to: "ACTIVE" }, ctx);
    await changePromotionStatus(t.owner, t.business.id, q.id, { to: "PAUSED" }, ctx);
    const later = new Date(Date.now() + 60 * DAY);
    await expect(changePromotionStatus(t.owner, t.business.id, q.id, { to: "ACTIVE" }, ctx, later)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await getPromotion(t.owner, t.business.id, q.id, later)).promotion.effectiveStatus).toBe("ENDED");
  });

  it("un borrador con el fin vencido sigue en borrador y no se activa", async () => {
    const p = await createPromotion(t.owner, t.business.id, percentInput({ name: "Borrador viejo" }), ctx);
    const later = new Date(Date.now() + 60 * DAY);
    // N-1: la vista expone `endPassed` para explicar por qué no se ofrece "Activar".
    expect((await getPromotion(t.owner, t.business.id, p.id, later)).promotion).toMatchObject({ effectiveStatus: "DRAFT", editMode: "ALL", transitions: [], endPassed: true });
    expect((await getPromotion(t.owner, t.business.id, p.id)).promotion.endPassed).toBe(false);
    await expect(changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx, later)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "La fecha de fin ya pasó: cámbiala antes de activar.",
    });
  });

  it("PRO-RN-01: duplica una finalizada como borrador nuevo (empieza hoy, misma duración) y lo audita", async () => {
    const p = await createPromotion(t.owner, t.business.id, percentInput({ name: "Original", startDate: today(), endDate: inDays(6) }), ctx);
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ENDED" }, ctx);
    const copy = await duplicatePromotion(manager, t.business.id, p.id, ctx);
    expect(copy).toMatchObject({ name: "Original (copia)", status: "DRAFT", benefitValue: 15, terms: "No acumulable.", template: "PERCENT", createdById: manager.userId });
    expect(copy.id).not.toBe(p.id);
    expect(copy.startsAt).toEqual(localDayBounds(today(), TZ).start);
    expect(copy.endsAt!.getTime() - copy.startsAt.getTime()).toBe(p.endsAt!.getTime() - p.startsAt.getTime());
    expect((await getPromotion(t.owner, t.business.id, p.id)).promotion.status).toBe("ENDED");
    const audits = await auditActions(t.business.id, copy.id);
    expect(audits).toEqual([{ action: "promotion.duplicated", metadata: { sourceId: p.id } }]);
  });

  it("la lista ordena vigentes primero y finalizadas al final", async () => {
    const { items } = await listPromotions(t.owner, t.business.id);
    const order = items.map((x) => x.effectiveStatus);
    const rank = { ACTIVE: 0, SCHEDULED: 1, PAUSED: 2, DRAFT: 3, ENDED: 4 } as const;
    expect(order).toEqual([...order].sort((a, b) => rank[a] - rank[b]));
    expect(order).toContain("ENDED");
  });
});

describe("Promociones: permisos y aislamiento", () => {
  let a: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let b: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let promoB: { id: string };

  beforeAll(async () => {
    a = await createTenantWithStaff({ name: "Negocio A" });
    b = await createTenantWithStaff({ name: "Negocio B" });
    promoB = await createPromotion(b.owner, b.business.id, percentInput({ name: "De B" }), ctx);
  });

  it("el empleado no ve ni gestiona promociones (FORBIDDEN)", async () => {
    await expect(listPromotions(a.employee, a.business.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createPromotion(a.employee, a.business.id, percentInput(), ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(changePromotionStatus(b.employee, b.business.id, promoB.id, { to: "ACTIVE" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(duplicatePromotion(b.employee, b.business.id, promoB.id, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("el super admin solo lee", async () => {
    const sa = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    expect((await listPromotions(sa, b.business.id)).items.map((x) => x.id)).toContain(promoB.id);
    await expect(createPromotion(sa, b.business.id, percentInput(), ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(changePromotionStatus(sa, b.business.id, promoB.id, { to: "ACTIVE" }, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("IDOR: la promoción de otro negocio responde NOT_FOUND por su propio negocio y por el ajeno", async () => {
    await expect(getPromotion(a.owner, a.business.id, promoB.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updatePromotion(a.owner, a.business.id, promoB.id, percentInput({ name: "Hack" }), ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(changePromotionStatus(a.owner, a.business.id, promoB.id, { to: "ACTIVE" }, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(duplicatePromotion(a.owner, a.business.id, promoB.id, ctx)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getPromotion(a.owner, b.business.id, promoB.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await listPromotions(a.owner, a.business.id)).items.some((x) => x.id === promoB.id)).toBe(false);
    expect((await getPromotion(b.owner, b.business.id, promoB.id)).promotion.status).toBe("DRAFT");
  });
});

describe("Base de datos: CHECKs y RLS de promotions", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  beforeAll(async () => {
    t = await createTenantWithStaff({ name: "Negocio CHECK" });
  });

  it("los CHECK rechazan beneficios incoherentes, fechas invertidas y textos fuera de rango", async () => {
    const start = new Date();
    const base = { businessId: t.business.id, name: "X", template: "PERCENT" as const, benefitType: "PERCENT" as const, benefitValue: 10, startsAt: start };
    await expect(withTenant(t.business.id, (tx) => tx.promotion.create({ data: base }))).resolves.toBeDefined();
    for (const data of [
      { ...base, benefitValue: 0 },
      { ...base, benefitValue: 101 },
      { ...base, benefitValue: null },
      { ...base, benefitText: "extra" },
      { ...base, benefitType: "FIXED_AMOUNT" as const, benefitValue: 0 },
      { ...base, benefitType: "FIXED_AMOUNT" as const, benefitValue: null },
      { ...base, benefitType: "CUSTOM" as const, benefitValue: null, benefitText: null },
      { ...base, benefitType: "CUSTOM" as const, benefitValue: null, benefitText: "  " },
      { ...base, benefitType: "CUSTOM" as const, benefitValue: null, benefitText: "x".repeat(121) },
      { ...base, benefitType: "CUSTOM" as const, benefitValue: 5, benefitText: "Gratis" },
      { ...base, endsAt: start },
      { ...base, endsAt: new Date(start.getTime() - 1) },
      { ...base, name: "   " },
      { ...base, name: "x".repeat(81) },
      { ...base, terms: "x".repeat(1001) },
    ]) {
      await expect(withTenant(t.business.id, (tx) => tx.promotion.create({ data })), JSON.stringify(data)).rejects.toThrow();
    }
  });

  it("RLS: sin contexto no se ve nada; con contexto solo lo propio; no se escribe en otro negocio", async () => {
    const other = await createTenantWithStaff({ name: "Otro" });
    const theirs = await createPromotion(other.owner, other.business.id, percentInput({ name: "Ajena" }), ctx);
    await createPromotion(t.owner, t.business.id, percentInput({ name: "Propia" }), ctx);
    expect(await prismaBase().promotion.count()).toBe(0);
    const seen = await withTenant(t.business.id, (tx) => tx.promotion.findMany({ select: { businessId: true } }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => x.businessId === t.business.id)).toBe(true);
    const moved = await withTenant(t.business.id, (tx) => tx.promotion.updateMany({ where: { id: theirs.id }, data: { name: "hack" } }));
    expect(moved.count).toBe(0);
    await expect(
      withTenant(t.business.id, (tx) =>
        tx.promotion.create({ data: { businessId: other.business.id, name: "X", template: "PERCENT", benefitType: "PERCENT", benefitValue: 10, startsAt: new Date() } }),
      ),
    ).rejects.toThrow();
  });
});
