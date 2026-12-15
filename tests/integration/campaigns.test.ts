import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StaffActor } from "@/server/auth/rbac";
import { disconnectPrisma, prismaBase } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { AppError } from "@/server/lib/errors";
import { addDaysToDate, todayIn } from "@/server/modules/barbershop/scheduling";
import {
  createCampaignDraft,
  deleteCampaignDraft,
  getCampaignComposer,
  listPromotionCampaigns,
  previewCampaign,
  revalidateCampaignDraftTx,
  updateCampaignDraft,
} from "@/server/modules/messaging/campaigns";
import { sampleContactable } from "@/server/modules/messaging/segments";
import { changePromotionStatus, createPromotion, updatePromotion } from "@/server/modules/promotions/service";
import { actorFor, addMember, createTenantWithStaff, createTestUser, ctx } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Bogota"; // zona de createTestBusiness
const today = () => todayIn(TZ);
const inDays = (n: number) => addDaysToDate(today(), n);

type Tenant = Awaited<ReturnType<typeof createTenantWithStaff>> & { manager: StaffActor };

async function tenant(name: string): Promise<Tenant> {
  const t = await createTenantWithStaff({ name, category: "BARBERSHOP" });
  const u = await createTestUser();
  await addMember(t.business.id, u.id, "MANAGER");
  return { ...t, manager: await actorFor(u.id) };
}

/** Promoción en el estado pedido (ACTIVE vigente por defecto). */
async function promotion(t: Tenant, o: { state?: "DRAFT" | "ACTIVE" | "SCHEDULED" | "PAUSED" | "ENDED"; endDate?: string | null; name?: string } = {}) {
  const state = o.state ?? "ACTIVE";
  const p = await createPromotion(
    t.owner,
    t.business.id,
    {
      template: "PERCENT",
      name: o.name ?? "Diciembre feliz",
      benefitType: "PERCENT",
      percent: "15",
      startDate: state === "SCHEDULED" ? inDays(5) : today(),
      endDate: o.endDate === null ? undefined : (o.endDate ?? inDays(30)),
    },
    ctx,
  );
  if (state === "DRAFT") return p;
  await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
  if (state === "PAUSED" || state === "ENDED") await changePromotionStatus(t.owner, t.business.id, p.id, { to: state }, ctx);
  return p;
}

let phoneSeq = 0;
const nextPhone = () => `+5068${String(2_000_000 + ++phoneSeq * 11 + Math.floor(Math.random() * 11)).slice(-7)}`;

/** Perfil con teléfono; `consent: true` = consentimiento WhatsApp al mismo número (contactable). */
async function profile(t: Tenant, name: string, consent: boolean) {
  const phone = nextPhone();
  return withPlatform(async (tx) => {
    const customer = await tx.customer.create({ data: { email: `camp-${randomUUID().slice(0, 12)}@test.local` } });
    const p = await tx.customerBusinessProfile.create({
      data: {
        businessId: t.business.id,
        customerId: customer.id,
        displayName: name,
        phone,
        phoneE164: phone,
        termsAcceptedAt: new Date(),
        termsVersion: "t1",
      },
    });
    if (consent) {
      await tx.consentRecord.create({
        data: {
          businessId: t.business.id,
          profileId: p.id,
          channel: "WHATSAPP",
          actorType: "CUSTOMER",
          actorId: customer.id,
          action: "GRANTED",
          source: "SIGNUP_FORM",
          phoneE164: phone,
          textVersion: "wa-test",
        },
      });
    }
    return p;
  });
}

const draftInput = (over: Record<string, unknown> = {}) => ({
  segment: "ALL",
  messageTemplate: "Hola {nombre_cliente}, en {nombre_negocio} tienes {beneficio} hasta el {fecha_vencimiento}.",
  ...over,
});

async function auditRows(businessId: string, entityId: string) {
  return withTenant(businessId, (tx) =>
    tx.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { action: true, metadata: true, actorId: true } }),
  );
}

async function expectCode(p: Promise<unknown>, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `esperaba ${code}`).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
  return err as AppError;
}

describe("Campañas: borradores (INC-10)", () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await tenant("Barbería Campañas");
  });

  it("crea un borrador para una promoción vigente, lo lista y lo audita sin texto libre", async () => {
    const p = await promotion(t);
    const c = await createCampaignDraft(t.manager, t.business.id, p.id, draftInput({ segment: "INACTIVE", days: "60" }), ctx);
    expect(c).toMatchObject({
      promotionId: p.id,
      status: "DRAFT",
      channel: "WHATSAPP_MANUAL",
      segment: { segment: "INACTIVE", days: 60 },
      messageTemplate: draftInput().messageTemplate,
    });
    const row = await withTenant(t.business.id, (tx) => tx.campaign.findUniqueOrThrow({ where: { id: c.id } }));
    expect(row).toMatchObject({ segment: "INACTIVE", segmentParams: { days: 60 }, createdById: t.manager.userId, preparedAt: null });

    const list = await listPromotionCampaigns(t.owner, t.business.id, p.id);
    expect(list.map((x) => x.id)).toEqual([c.id]);

    const logs = await auditRows(t.business.id, c.id);
    expect(logs).toEqual([
      {
        action: "campaign.created",
        actorId: t.manager.userId,
        metadata: { promotionId: p.id, segment: "INACTIVE", segmentParams: { days: 60 }, channel: "WHATSAPP_MANUAL" },
      },
    ]);
    expect(JSON.stringify(logs)).not.toContain("Hola");
  });

  it("aplica los defaults del segmento y normaliza el mensaje", async () => {
    const p = await promotion(t);
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ segment: "FREQUENT", messageTemplate: "  Hola {nombre_cliente}\r\n¡Ven!  " }), ctx);
    expect(c.segment).toEqual({ segment: "FREQUENT", minDays: 3, days: 90 });
    expect(c.messageTemplate).toBe("Hola {nombre_cliente}\n¡Ven!");
  });

  it("PRO-RN-03: no crea campañas de un borrador, una programada, una pausada ni una finalizada", async () => {
    for (const state of ["DRAFT", "SCHEDULED", "PAUSED", "ENDED"] as const) {
      const p = await promotion(t, { state });
      const err = await expectCode(createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx), "PRECONDITION_FAILED");
      expect(err.message).toBe("Solo puedes crear o editar campañas de una promoción vigente.");
      const composer = await getCampaignComposer(t.owner, t.business.id, p.id, null);
      expect(composer.canCompose).toBe(false);
    }
    expect(await withTenant(t.business.id, (tx) => tx.campaign.count({ where: { promotion: { status: { not: "ACTIVE" } } } }))).toBe(0);
  });

  it("CA-PRO-05 y PRO-07: errores del mensaje como error del campo, junto con los del segmento", async () => {
    const p = await promotion(t);
    let err = await expectCode(createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ messageTemplate: "Hola {nombre_cliente}, {descuento}" }), ctx), "VALIDATION");
    expect(err.fieldErrors).toEqual({ messageTemplate: ["Variable desconocida: {descuento}"] });

    err = await expectCode(createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ messageTemplate: "{nombre_cliente}" }), ctx), "VALIDATION");
    expect(err.fieldErrors?.messageTemplate?.[0]).toMatch(/más que variables/);

    err = await expectCode(
      createCampaignDraft(t.owner, t.business.id, p.id, { segment: "FREQUENT", minDays: "10", days: "5", messageTemplate: "" }, ctx),
      "VALIDATION",
    );
    expect(Object.keys(err.fieldErrors ?? {}).sort()).toEqual(["messageTemplate", "minDays"]);
  });

  it("PRO-RN-09: {fecha_vencimiento} en una promoción sin fin se rechaza", async () => {
    const p = await promotion(t, { endDate: null });
    const err = await expectCode(createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx), "VALIDATION");
    expect(err.fieldErrors?.messageTemplate).toEqual(["Esta promoción no vence: quita {fecha_vencimiento} o agrega una fecha de fin"]);
    await expect(createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ messageTemplate: "Hola {nombre_cliente}" }), ctx)).resolves.toBeDefined();
  });

  it("PRO-RN-10: el largo se valida con el peor caso (nombre de 40 caracteres + pie)", async () => {
    const p = await promotion(t);
    const footer = `\n\nResponde BAJA si no quieres recibir más promociones de ${t.business.name}.`;
    // Con un nombre corto cabría, pero con 40 caracteres se pasa: se rechaza.
    const filler = "x".repeat(600 - footer.length - "{nombre_cliente} ".length - 10);
    const err = await expectCode(createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ messageTemplate: `{nombre_cliente} ${filler}` }), ctx), "VALIDATION");
    expect(err.fieldErrors?.messageTemplate?.[0]).toMatch(/^Con el pie de baja y un nombre largo, el mensaje llega a 614 caracteres/);
    const fits = "x".repeat(600 - footer.length - 41);
    await expect(createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ messageTemplate: `{nombre_cliente} ${fits}` }), ctx)).resolves.toBeDefined();
  });

  it("edita un borrador (segmento y mensaje) y lo audita; con la promoción pausada ya no se edita", async () => {
    const p = await promotion(t);
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx);
    const u = await updateCampaignDraft(t.manager, t.business.id, c.id, draftInput({ segment: "NEAR_REWARD", maxMissing: "3", messageTemplate: "Te faltan pocos sellos, {nombre_cliente}." }), ctx);
    expect(u).toMatchObject({ id: c.id, segment: { segment: "NEAR_REWARD", maxMissing: 3 }, messageTemplate: "Te faltan pocos sellos, {nombre_cliente}." });
    await updateCampaignDraft(t.manager, t.business.id, c.id, draftInput({ segment: "NEW" }), ctx);
    const logs = await auditRows(t.business.id, c.id);
    expect(logs.map((l) => l.action)).toEqual(["campaign.created", "campaign.updated", "campaign.updated"]);
    expect(logs[1]!.metadata).toEqual({ promotionId: p.id, segment: "NEAR_REWARD", segmentParams: { maxMissing: 3 }, messageChanged: true });
    expect(logs[2]!.metadata).toMatchObject({ segment: "NEW", segmentParams: { days: 30 }, messageChanged: true });

    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "PAUSED" }, ctx);
    await expectCode(updateCampaignDraft(t.owner, t.business.id, c.id, draftInput(), ctx), "PRECONDITION_FAILED");
  });

  it("elimina un borrador aunque la promoción esté pausada; dos veces → NOT_FOUND", async () => {
    const p = await promotion(t);
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx);
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "PAUSED" }, ctx);
    await expect(deleteCampaignDraft(t.manager, t.business.id, c.id, ctx)).resolves.toEqual({ promotionId: p.id });
    expect(await listPromotionCampaigns(t.owner, t.business.id, p.id)).toEqual([]);
    const logs = await auditRows(t.business.id, c.id);
    expect(logs.at(-1)).toMatchObject({ action: "campaign.deleted", metadata: { promotionId: p.id, segment: "ALL" } });
    await expectCode(deleteCampaignDraft(t.manager, t.business.id, c.id, ctx), "NOT_FOUND");
  });

  it("una campaña que ya no es borrador no se edita ni se elimina", async () => {
    const p = await promotion(t);
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx);
    await withTenant(t.business.id, (tx) => tx.campaign.update({ where: { id: c.id }, data: { status: "PREPARED", preparedAt: new Date(), preparedById: t.owner.userId } }));
    await expectCode(updateCampaignDraft(t.owner, t.business.id, c.id, draftInput(), ctx), "PRECONDITION_FAILED");
    await expectCode(deleteCampaignDraft(t.owner, t.business.id, c.id, ctx), "PRECONDITION_FAILED");
  });

  it("RBAC: el EMPLOYEE recibe FORBIDDEN en todo; el super admin no gestiona", async () => {
    const p = await promotion(t);
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx);
    const e = t.employee;
    await expectCode(listPromotionCampaigns(e, t.business.id, p.id), "FORBIDDEN");
    await expectCode(getCampaignComposer(e, t.business.id, p.id, null), "FORBIDDEN");
    await expectCode(previewCampaign(e, t.business.id, p.id, draftInput()), "FORBIDDEN");
    await expectCode(createCampaignDraft(e, t.business.id, p.id, draftInput(), ctx), "FORBIDDEN");
    await expectCode(updateCampaignDraft(e, t.business.id, c.id, draftInput(), ctx), "FORBIDDEN");
    await expectCode(deleteCampaignDraft(e, t.business.id, c.id, ctx), "FORBIDDEN");

    const admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    expect((await listPromotionCampaigns(admin, t.business.id, p.id)).length).toBe(1);
    await expectCode(createCampaignDraft(admin, t.business.id, p.id, draftInput(), ctx), "FORBIDDEN");
  });
});

describe("Campañas: revalidación de borradores con el contexto actual (N-1)", () => {
  it("un borrador con {fecha_vencimiento} queda marcado si la promoción pasa a 'Sin fecha de fin'", async () => {
    const t = await tenant("Barbería Revalidar Fin");
    const p = await promotion(t);
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput(), ctx);
    expect((await listPromotionCampaigns(t.owner, t.business.id, p.id))[0]!.problem).toBeNull();

    await updatePromotion(t.owner, t.business.id, p.id, { noEnd: "on" }, ctx);
    const expected = "Esta promoción no vence: quita {fecha_vencimiento} o agrega una fecha de fin";
    const [listed] = await listPromotionCampaigns(t.owner, t.business.id, p.id);
    expect(listed).toMatchObject({ id: c.id, problem: expected });
    expect((await getCampaignComposer(t.owner, t.business.id, p.id, c.id)).campaign?.problem).toBe(expected);
    const row = await withTenant(t.business.id, (tx) => tx.campaign.findUniqueOrThrow({ where: { id: c.id } }));
    expect(await withTenant(t.business.id, (tx) => revalidateCampaignDraftTx(tx, t.business.id, row))).toBe(expected);
  });

  it("renombrar el negocio que lleva el mensaje a más de 600 lo marca", async () => {
    const t = await tenant("Neg");
    const p = await promotion(t);
    const footer = `\n\nResponde BAJA si no quieres recibir más promociones de ${t.business.name}.`;
    // Peor caso exacto: 40 (nombre) + 1 + relleno + pie = 600.
    const template = `{nombre_cliente} ${"x".repeat(600 - footer.length - 41)}`;
    const c = await createCampaignDraft(t.owner, t.business.id, p.id, draftInput({ messageTemplate: template }), ctx);
    expect((await listPromotionCampaigns(t.owner, t.business.id, p.id))[0]!.problem).toBeNull();

    await withPlatform((tx) => tx.business.update({ where: { id: t.business.id }, data: { name: `${t.business.name} y Asociados` } }));
    const [listed] = await listPromotionCampaigns(t.owner, t.business.id, p.id);
    expect(listed!.id).toBe(c.id);
    expect(listed!.problem).toMatch(/^Con el pie de baja y un nombre largo, el mensaje llega a 612 caracteres\. El máximo es 600/);
  });
});

describe("Campañas: aislamiento entre negocios (IDOR y RLS)", () => {
  let a: Tenant;
  let b: Tenant;
  beforeAll(async () => {
    a = await tenant("Negocio A campañas");
    b = await tenant("Negocio B campañas");
  });

  it("IDs de otro negocio responden NOT_FOUND y no cambian nada", async () => {
    const pa = await promotion(a);
    const ca = await createCampaignDraft(a.owner, a.business.id, pa.id, draftInput(), ctx);
    await expectCode(createCampaignDraft(b.owner, b.business.id, pa.id, draftInput(), ctx), "NOT_FOUND");
    await expectCode(listPromotionCampaigns(b.owner, b.business.id, pa.id), "NOT_FOUND");
    await expectCode(getCampaignComposer(b.owner, b.business.id, pa.id, null), "NOT_FOUND");
    await expectCode(previewCampaign(b.owner, b.business.id, pa.id, draftInput()), "NOT_FOUND");
    await expectCode(updateCampaignDraft(b.owner, b.business.id, ca.id, draftInput({ messageTemplate: "hack" }), ctx), "NOT_FOUND");
    await expectCode(deleteCampaignDraft(b.owner, b.business.id, ca.id, ctx), "NOT_FOUND");
    // Una campaña propia pedida con una promoción ajena tampoco aparece.
    const pb = await promotion(b);
    await expectCode(getCampaignComposer(b.owner, b.business.id, pb.id, ca.id), "NOT_FOUND");
    // El actor de B no puede usar el businessId de A (sin membresía: NOT_FOUND, no revela que existe).
    await expectCode(createCampaignDraft(b.owner, a.business.id, pa.id, draftInput(), ctx), "NOT_FOUND");
    const still = await listPromotionCampaigns(a.owner, a.business.id, pa.id);
    expect(still.map((x) => [x.id, x.messageTemplate])).toEqual([[ca.id, draftInput().messageTemplate]]);
  });

  it("RLS FORCE: sin contexto no se ve nada; con contexto solo lo propio; la FK compuesta impide mezclar negocios", async () => {
    const pa = await promotion(a);
    const ca = await createCampaignDraft(a.owner, a.business.id, pa.id, draftInput(), ctx);
    expect(await prismaBase().campaign.count()).toBe(0);
    const seen = await withTenant(b.business.id, (tx) => tx.campaign.findMany({ select: { businessId: true } }));
    expect(seen.every((x) => x.businessId === b.business.id)).toBe(true);
    const moved = await withTenant(b.business.id, (tx) => tx.campaign.updateMany({ where: { id: ca.id }, data: { messageTemplate: "hack" } }));
    expect(moved.count).toBe(0);
    // Escribir en otro negocio (RLS) o apuntar a la promoción de otro negocio (FK compuesta) falla.
    await expect(
      withTenant(b.business.id, (tx) => tx.campaign.create({ data: { businessId: a.business.id, promotionId: pa.id, segment: "ALL", messageTemplate: "Hola" } })),
    ).rejects.toThrow();
    await expect(
      withPlatform((tx) => tx.campaign.create({ data: { businessId: b.business.id, promotionId: pa.id, segment: "ALL", messageTemplate: "Hola" } })),
    ).rejects.toThrow();
  });

  it("CHECKs: mensaje vacío o de más de 600, params que no son objeto y borrador con datos de preparación", async () => {
    const pa = await promotion(a);
    const base = { businessId: a.business.id, promotionId: pa.id, segment: "ALL" as const, messageTemplate: "Hola" };
    await expect(withTenant(a.business.id, (tx) => tx.campaign.create({ data: base }))).resolves.toBeDefined();
    for (const data of [
      { ...base, messageTemplate: "   " },
      { ...base, messageTemplate: "x".repeat(601) },
      { ...base, segmentParams: [1, 2] },
      { ...base, segmentParams: 5 },
      { ...base, preparedAt: new Date() },
      { ...base, status: "PREPARED" as const },
    ]) {
      await expect(withTenant(a.business.id, (tx) => tx.campaign.create({ data })), JSON.stringify(data)).rejects.toThrow();
    }
  });
});

describe("Campañas: vista previa (PRO-RN-06, PRO-RN-12)", () => {
  let t: Tenant;
  beforeAll(async () => {
    t = await tenant("Barbería Vista Previa");
  });

  it("usa un contactable real del segmento con solo id y primer nombre, y muestra el conteo en vivo", async () => {
    const p = await promotion(t, { name: "Corte y barba" });
    const ana = await profile(t, "Ana María Pérez Solano", true);
    await profile(t, "Bruno Sin Permiso", false);

    // INC-09 entrega solo id y primer nombre.
    expect(await sampleContactable(t.owner, t.business.id, { segment: "ALL" })).toEqual({ profileId: ana.id, firstName: "Ana" });

    const r = await previewCampaign(t.owner, t.business.id, p.id, draftInput({ messageTemplate: "Hola {nombre_cliente}: {nombre_promocion}, {beneficio}." }));
    expect(r.sample).toEqual({ firstName: "Ana" });
    expect(r.isExample).toBe(false);
    expect(r.audience).toMatchObject({ segment: 2, contactables: 1, excluded: { NO_CONSENT: 1 } });
    expect(r.preview).toEqual({
      ok: true,
      text: `Hola Ana: Corte y barba, 15 % de descuento.\n\nResponde BAJA si no quieres recibir más promociones de ${t.business.name}.`,
    });
    expect(r.worstCaseLength).toBe(r.preview.ok ? r.preview.text.length - "Ana".length + 40 : null);
    // Ni apellidos ni el id del perfil salen en la respuesta.
    expect(JSON.stringify(r)).not.toContain("Pérez");
    expect(JSON.stringify(r)).not.toContain(ana.id);
  });

  it("con 0 contactables usa datos de ejemplo; con un mensaje inválido devuelve el error", async () => {
    const p = await promotion(t);
    const r = await previewCampaign(t.owner, t.business.id, p.id, draftInput({ segment: "REWARD_AVAILABLE", messageTemplate: "Hola {nombre_cliente}" }));
    expect(r).toMatchObject({ sample: null, isExample: true, audience: { segment: 0, contactables: 0 } });
    expect(r.preview.ok && r.preview.text.startsWith("Hola María\n\n")).toBe(true);

    const bad = await previewCampaign(t.owner, t.business.id, p.id, draftInput({ messageTemplate: "Hola {descuento}" }));
    expect(bad.preview).toEqual({ ok: false, error: "Variable desconocida: {descuento}" });
    expect(bad.worstCaseLength).toBeNull();
  });
});
