import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { StaffActor } from "@/server/auth/rbac";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { AppError } from "@/server/lib/errors";
import { addDaysToDate, todayIn } from "@/server/modules/barbershop/scheduling";
import { anonymizeCustomer, exportCustomerData } from "@/server/modules/cards/service";
import {
  closeCampaign,
  getCampaignSend,
  markRecipientSent,
  openRecipient,
  prepareCampaign,
  skipRecipient,
  undoRecipient,
} from "@/server/modules/messaging/campaign-send";
import { createCampaignDraft } from "@/server/modules/messaging/campaigns";
import { waMeUrl } from "@/server/modules/messaging/composer-domain";
import { staffWithdrawConsent } from "@/server/modules/messaging/consent";
import { addContactExclusion } from "@/server/modules/messaging/exclusions";
import { previewSegment } from "@/server/modules/messaging/segments";
import { changePromotionStatus, createPromotion, updatePromotion } from "@/server/modules/promotions/service";
import { actorFor, addMember, createTenantWithStaff, createTestUser, ctx } from "../support/factories";

afterAll(disconnectPrisma);

const TZ = "America/Bogota"; // zona de createTestBusiness
const DAY = 86_400_000;
const inDays = (n: number) => addDaysToDate(todayIn(TZ), n);

type Tenant = Awaited<ReturnType<typeof createTenantWithStaff>> & { manager: StaffActor };

async function tenant(name = "Barbería Envíos"): Promise<Tenant> {
  const t = await createTenantWithStaff({ name, category: "BARBERSHOP" });
  const u = await createTestUser();
  await addMember(t.business.id, u.id, "MANAGER");
  return { ...t, manager: await actorFor(u.id) };
}

async function promotion(t: Tenant, o: { endDate?: string | null } = {}) {
  const p = await createPromotion(
    t.owner,
    t.business.id,
    {
      template: "PERCENT",
      name: "Diciembre feliz",
      benefitType: "PERCENT",
      percent: "15",
      startDate: todayIn(TZ),
      endDate: o.endDate === null ? undefined : (o.endDate ?? inDays(30)),
    },
    ctx,
  );
  await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ACTIVE" }, ctx);
  return p;
}

let phoneSeq = 0;
const nextPhone = () => `+5068${String(3_000_000 + ++phoneSeq * 13 + Math.floor(Math.random() * 13)).slice(-7)}`;

/** Perfil con teléfono; `consent` = número consentido (null: sin consentimiento). */
async function profile(t: Tenant, o: { name?: string; phone?: string; consent?: string | null; createdAt?: Date } = {}) {
  const phone = o.phone ?? nextPhone();
  const consent = o.consent === undefined ? phone : o.consent;
  return withPlatform(async (tx) => {
    const customer = await tx.customer.create({ data: { email: `send-${randomUUID().slice(0, 12)}@test.local` } });
    const p = await tx.customerBusinessProfile.create({
      data: {
        businessId: t.business.id,
        customerId: customer.id,
        displayName: o.name ?? "Ana Pérez",
        phone,
        phoneE164: phone,
        termsAcceptedAt: new Date(),
        termsVersion: "t1",
        ...(o.createdAt ? { createdAt: o.createdAt } : {}),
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
          phoneE164: consent,
          textVersion: "wa-test",
        },
      });
    }
    return p;
  });
}

/** Muchos perfiles contactables de una vez (prueba del tope de 100). */
async function manyContactables(t: Tenant, n: number) {
  await withPlatform(async (tx) => {
    const rows = Array.from({ length: n }, () => ({ customerId: randomUUID(), profileId: randomUUID(), phone: nextPhone() }));
    await tx.customer.createMany({ data: rows.map((r) => ({ id: r.customerId, email: `bulk-${randomUUID().slice(0, 12)}@test.local` })) });
    await tx.customerBusinessProfile.createMany({
      data: rows.map((r, i) => ({
        id: r.profileId,
        businessId: t.business.id,
        customerId: r.customerId,
        displayName: `Cliente${i}`,
        phone: r.phone,
        phoneE164: r.phone,
        termsAcceptedAt: new Date(),
        termsVersion: "t1",
      })),
    });
    await tx.consentRecord.createMany({
      data: rows.map((r) => ({
        businessId: t.business.id,
        profileId: r.profileId,
        channel: "WHATSAPP" as const,
        actorType: "CUSTOMER" as const,
        actorId: r.customerId,
        action: "GRANTED" as const,
        source: "SIGNUP_FORM" as const,
        phoneE164: r.phone,
        textVersion: "wa-test",
      })),
    });
  });
}

const TEMPLATE = "Hola {nombre_cliente}, en {nombre_negocio} tienes {beneficio} hasta el {fecha_vencimiento}.";

async function draft(t: Tenant, p: { id: string }, over: Record<string, unknown> = {}) {
  return createCampaignDraft(t.manager, t.business.id, p.id, { segment: "ALL", messageTemplate: TEMPLATE, ...over }, ctx);
}

async function recipients(t: Tenant, campaignId: string) {
  return withTenant(t.business.id, (tx) => tx.campaignRecipient.findMany({ where: { campaignId }, orderBy: { id: "asc" } }));
}

async function recipientOf(t: Tenant, campaignId: string, profileId: string) {
  return withTenant(t.business.id, (tx) => tx.campaignRecipient.findFirstOrThrow({ where: { campaignId, profileId } }));
}

/**
 * Un envío MARKED_SENT de hace `daysAgo` días en otra campaña (historial para el límite de frecuencia). Se inserta
 * PENDING (el trigger lo exige) y luego se marca con fechas del pasado.
 */
async function pastSend(
  t: Tenant,
  promotionId: string,
  o: { profileId: string; phone: string; daysAgo: number; status?: "MARKED_SENT" | "OPENED" | "SKIPPED" },
) {
  const at = new Date(Date.now() - o.daysAgo * DAY);
  await withPlatform(async (tx) => {
    const c = await tx.campaign.create({
      data: {
        businessId: t.business.id,
        promotionId,
        segment: "ALL",
        messageTemplate: "Hola {nombre_cliente}",
        status: "PREPARED",
        preparedAt: at,
        preparedById: t.owner.userId,
      },
    });
    const r = await tx.campaignRecipient.create({
      data: { businessId: t.business.id, campaignId: c.id, profileId: o.profileId, phoneE164: o.phone, renderedMessage: "Hola" },
    });
    const status = o.status ?? "MARKED_SENT";
    await tx.campaignRecipient.update({
      where: { id: r.id },
      data:
        status === "MARKED_SENT"
          ? { status, openedAt: at, markedSentAt: at, markedById: t.owner.userId }
          : status === "OPENED"
            ? { status, openedAt: at }
            : { status, openedAt: at, skippedAt: at, skippedById: t.owner.userId },
    });
  });
}

async function auditRows(businessId: string, where: Record<string, unknown> = {}) {
  return withTenant(businessId, (tx) =>
    tx.auditLog.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { action: true, metadata: true, entityId: true } }),
  );
}

async function expectCode(p: Promise<unknown>, code: string, message?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `esperaba ${code}`).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
  if (message) expect((err as AppError).message).toContain(message);
  return err as AppError;
}

describe("Preparar el envío (PRO-08, PRO-RN-14, CA-PRO-10)", () => {
  it("congela los contactables con conteos exactos, deduplica por número y audita solo conteos", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const a = await profile(t, { name: "Ana   María\tPérez" });
    const b = await profile(t, { name: "Bruno Díaz" });
    await profile(t, { consent: null }); // NO_CONSENT
    const ex = await profile(t); // EXCLUDED
    await addContactExclusion(t.owner, t.business.id, { phone: ex.phoneE164!, reason: "CUSTOMER_REQUEST" }, ctx);
    // CA-PRO-10: dos perfiles con el mismo número → un solo destinatario (el más reciente).
    const shared = nextPhone();
    await profile(t, { phone: shared, name: "Viejo", createdAt: new Date(Date.now() - 20 * DAY) });
    const newer = await profile(t, { phone: shared, name: "Nuevo", createdAt: new Date(Date.now() - 2 * DAY) });
    const c = await draft(t, p);

    const r = await prepareCampaign(t.manager, t.business.id, c.id, ctx);
    expect(r).toEqual({
      alreadyPrepared: false,
      prepared: 3,
      segment: 6,
      contactables: 3,
      leftOut: 0,
      excluded: { NO_CONSENT: 1, INVALID_PHONE: 0, EXCLUDED: 1, FREQUENCY_LIMIT: 0, DUPLICATE_PHONE: 1 },
    });
    const rows = await recipients(t, c.id);
    expect(rows.map((x) => x.profileId).sort()).toEqual([a.id, b.id, newer.id].sort());
    expect(new Set(rows.map((x) => x.phoneE164)).size).toBe(3);
    expect(rows.every((x) => x.status === "PENDING" && x.openedAt === null)).toBe(true);
    // Snapshot con el primer nombre y el pie de baja (PRO-RN-06, 11, 13).
    const ra = rows.find((x) => x.profileId === a.id)!;
    expect(ra.renderedMessage).toMatch(/^Hola Ana, en Barbería Envíos tienes 15 % de descuento hasta el /);
    expect(ra.renderedMessage).toContain("Responde BAJA si no quieres recibir más promociones de Barbería Envíos.");
    expect(ra.phoneE164).toBe(a.phoneE164);

    const camp = await withTenant(t.business.id, (tx) => tx.campaign.findUniqueOrThrow({ where: { id: c.id } }));
    expect(camp).toMatchObject({ status: "PREPARED", preparedById: t.manager.userId });
    expect(camp.preparedAt).toBeInstanceOf(Date);

    const logs = await auditRows(t.business.id, { action: "campaign.prepared" });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.metadata).toMatchObject({ prepared: 3, contactables: 3, segmentTotal: 6, leftOut: 0 });
    const json = JSON.stringify(logs);
    for (const x of rows) expect(json).not.toContain(x.phoneE164!.slice(4));
    expect(json).not.toContain("Hola");
    expect(json).not.toContain("Ana");
  });

  it("es idempotente: preparar dos veces (o a la vez) no duplica ni vuelve a auditar", async () => {
    const t = await tenant();
    const p = await promotion(t);
    await profile(t);
    await profile(t);
    const c = await draft(t, p);
    const [x, y] = await Promise.all([
      prepareCampaign(t.manager, t.business.id, c.id, ctx),
      prepareCampaign(t.owner, t.business.id, c.id, ctx),
    ]);
    expect([x.alreadyPrepared, y.alreadyPrepared].sort()).toEqual([false, true]);
    expect(await prepareCampaign(t.manager, t.business.id, c.id, ctx)).toEqual({ alreadyPrepared: true, prepared: 2 });
    expect(await recipients(t, c.id)).toHaveLength(2);
    expect(await auditRows(t.business.id, { action: "campaign.prepared" })).toHaveLength(1);
  });

  it("PRO-RN-14: prepara como máximo 100 y dice cuántos quedaron fuera", async () => {
    const t = await tenant();
    const p = await promotion(t);
    await manyContactables(t, 103);
    const c = await draft(t, p);
    const r = await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    expect(r).toMatchObject({ prepared: 100, contactables: 103, leftOut: 3 });
    expect(await recipients(t, c.id)).toHaveLength(100);
  });

  it("con 0 contactables se bloquea y la campaña sigue en borrador", async () => {
    const t = await tenant();
    const p = await promotion(t);
    await profile(t, { consent: null });
    const c = await draft(t, p);
    await expectCode(prepareCampaign(t.owner, t.business.id, c.id, ctx), "PRECONDITION_FAILED", "Invita a tus clientes");
    const camp = await withTenant(t.business.id, (tx) => tx.campaign.findUniqueOrThrow({ where: { id: c.id } }));
    expect(camp).toMatchObject({ status: "DRAFT", preparedAt: null });
  });

  it("INC-10 N-1: un borrador que dejó de ser válido responde VALIDATION en el mensaje y no crea destinatarios", async () => {
    const t = await tenant();
    const p = await promotion(t);
    await profile(t);
    const c = await draft(t, p);
    await updatePromotion(t.owner, t.business.id, p.id, { noEnd: "on" }, ctx);
    const err = await expectCode(prepareCampaign(t.owner, t.business.id, c.id, ctx), "VALIDATION");
    expect(err.fieldErrors?.messageTemplate?.[0]).toContain("Esta promoción no vence");
    expect(await recipients(t, c.id)).toHaveLength(0);
  });

  it("PRO-RN-03: con la promoción pausada no se prepara", async () => {
    const t = await tenant();
    const p = await promotion(t);
    await profile(t);
    const c = await draft(t, p);
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "PAUSED" }, ctx);
    await expectCode(prepareCampaign(t.owner, t.business.id, c.id, ctx), "PRECONDITION_FAILED", "La promoción está pausada");
  });

  it("INC-03 N-8: el teléfono de un invitado de una cita nunca se usa", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const member = await profile(t);
    const guestPhone = nextPhone();
    await withPlatform(async (tx) => {
      const pro = await tx.professional.create({ data: { businessId: t.business.id, name: "Barbero" } });
      const svc = await tx.catalogService.create({ data: { businessId: t.business.id, name: "Corte", durationMinutes: 30, priceCents: 500000 } });
      const startsAt = new Date(Date.now() - 2 * DAY);
      for (const phone of [guestPhone, member.phoneE164!]) {
        await tx.appointment.create({
          data: {
            businessId: t.business.id,
            professionalId: pro.id,
            serviceId: svc.id,
            guestName: "Invitado",
            guestPhone: phone,
            startsAt,
            endsAt: new Date(startsAt.getTime() + 30 * 60_000),
            serviceName: "Corte",
            durationMinutes: 30,
            priceCents: 500000,
            status: "COMPLETED",
            completedAt: startsAt,
          },
        });
      }
    });
    const c = await draft(t, p);
    const r = await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    expect(r).toMatchObject({ prepared: 1, segment: 1 });
    const rows = await recipients(t, c.id);
    expect(rows.map((x) => x.phoneE164)).toEqual([member.phoneE164]);
    expect(rows.map((x) => x.phoneE164)).not.toContain(guestPhone);
  });
});

describe("Límite de frecuencia con envíos reales (PRO-14, PRO-RN-25, CA-PRO-09)", () => {
  it("2 marcados en 30 días o 1 hace menos de 7 → excluidos; 1 hace 8 días → contactable", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const two = await profile(t);
    await pastSend(t, p.id, { profileId: two.id, phone: two.phoneE164!, daysAgo: 10 });
    await pastSend(t, p.id, { profileId: two.id, phone: two.phoneE164!, daysAgo: 20 });
    const recent = await profile(t);
    await pastSend(t, p.id, { profileId: recent.id, phone: recent.phoneE164!, daysAgo: 3 });
    const spaced = await profile(t);
    await pastSend(t, p.id, { profileId: spaced.id, phone: spaced.phoneE164!, daysAgo: 8 });
    const old = await profile(t);
    await pastSend(t, p.id, { profileId: old.id, phone: old.phoneE164!, daysAgo: 31 });
    await pastSend(t, p.id, { profileId: old.id, phone: old.phoneE164!, daysAgo: 40 });

    const c = await draft(t, p);
    const r = await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    expect(r).toMatchObject({ prepared: 2, contactables: 2, excluded: { FREQUENCY_LIMIT: 2 } });
    expect((await recipients(t, c.id)).map((x) => x.profileId).sort()).toEqual([spaced.id, old.id].sort());
    // El conteo en vivo (INC-09) usa la misma fuente.
    expect((await previewSegment(t.owner, t.business.id, { segment: "ALL" })).excluded.FREQUENCY_LIMIT).toBe(2);
  });

  it("INC-09 fallo 3: cambiar de número no reinicia el cupo (cuenta por perfil) y otro perfil con el número tampoco (por número)", async () => {
    const t = await tenant();
    const p = await promotion(t);
    // Envió al número viejo hace 3 días; hoy el perfil tiene otro número consentido.
    const changed = await profile(t);
    await pastSend(t, p.id, { profileId: changed.id, phone: nextPhone(), daysAgo: 3 });
    // Un perfil anterior con este número (hoy sin consentimiento) recibió un envío hace 2 días.
    const phone = nextPhone();
    const previous = await profile(t, { phone, consent: null });
    await pastSend(t, p.id, { profileId: previous.id, phone, daysAgo: 2 });
    const reused = await profile(t, { phone });
    const fresh = await profile(t);

    const c = await draft(t, p);
    const r = await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    expect(r).toMatchObject({ prepared: 1, segment: 4, excluded: { NO_CONSENT: 1, FREQUENCY_LIMIT: 2 } });
    expect((await recipients(t, c.id)).map((x) => x.profileId)).toEqual([fresh.id]);
    expect(reused.id).not.toBe(fresh.id);
  });

  it("B-2: una marca deshecha vuelve a OPENED y sigue contando; abrir y saltar no cuenta", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const a = await profile(t);
    const b = await profile(t);
    const c1 = await draft(t, p);
    await prepareCampaign(t.owner, t.business.id, c1.id, ctx);
    const ra = await recipientOf(t, c1.id, a.id);
    const rb = await recipientOf(t, c1.id, b.id);
    await openRecipient(t.owner, t.business.id, ra.id, ctx);
    await markRecipientSent(t.owner, t.business.id, ra.id, ctx);
    await undoRecipient(t.owner, t.business.id, ra.id, ctx);
    await openRecipient(t.owner, t.business.id, rb.id, ctx);
    await skipRecipient(t.owner, t.business.id, rb.id, ctx);
    const r = await previewSegment(t.owner, t.business.id, { segment: "ALL" });
    expect(r).toMatchObject({ contactables: 1, excluded: { FREQUENCY_LIMIT: 1 } });
  });

  it("B-2: un chat OPENED sin confirmar cuenta al preparar otra campaña (y respeta los 7 días)", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const recent = await profile(t);
    await pastSend(t, p.id, { profileId: recent.id, phone: recent.phoneE164!, daysAgo: 2, status: "OPENED" });
    const spaced = await profile(t);
    await pastSend(t, p.id, { profileId: spaced.id, phone: spaced.phoneE164!, daysAgo: 8, status: "OPENED" });
    const sixDays = await profile(t);
    await pastSend(t, p.id, { profileId: sixDays.id, phone: sixDays.phoneE164!, daysAgo: 6, status: "OPENED" });
    const skipped = await profile(t);
    await pastSend(t, p.id, { profileId: skipped.id, phone: skipped.phoneE164!, daysAgo: 1, status: "SKIPPED" });

    const c = await draft(t, p);
    const r = await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    expect(r).toMatchObject({ prepared: 2, excluded: { FREQUENCY_LIMIT: 2 } });
    expect((await recipients(t, c.id)).map((x) => x.profileId).sort()).toEqual([spaced.id, skipped.id].sort());
  });
});

describe("Abrir, marcar, saltar y deshacer (PRO-09, CA-PRO-06 a 08)", () => {
  async function prepared(names = ["Ana Pérez", "Bruno Díaz"]) {
    const t = await tenant();
    const p = await promotion(t);
    const profiles = [];
    for (const name of names) profiles.push(await profile(t, { name }));
    const c = await draft(t, p);
    await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    const rows = await Promise.all(profiles.map((x) => recipientOf(t, c.id, x.id)));
    return { t, p, c, profiles, rows };
  }

  it("CA-PRO-06: 'Lo envié' sin abrir no está disponible; CA-PRO-07: abierto cuenta en abiertos, no en enviados", async () => {
    const { t, c, rows } = await prepared();
    const [r] = rows;
    await expectCode(markRecipientSent(t.manager, t.business.id, r!.id, ctx), "PRECONDITION_FAILED", "Primero abre WhatsApp");

    const o = await openRecipient(t.manager, t.business.id, r!.id, ctx);
    expect(o).toEqual({ opened: true, firstTime: true, url: waMeUrl(r!.phoneE164!, r!.renderedMessage!) });
    if (!o.opened) throw new Error("esperaba el enlace");
    expect(o.url).toMatch(/^https:\/\/wa\.me\/5068\d{7}\?text=Hola%20Ana/); // CA-PRO-14
    const opened = await recipientOf(t, c.id, r!.profileId);
    expect(opened.status).toBe("OPENED");
    expect(opened.openedAt).toBeInstanceOf(Date);

    // Abrir otra vez no cambia la hora ni se vuelve a auditar.
    const again = await openRecipient(t.manager, t.business.id, r!.id, ctx);
    expect(again).toMatchObject({ opened: true, firstTime: false });
    expect((await recipientOf(t, c.id, r!.profileId)).openedAt).toEqual(opened.openedAt);

    let view = await getCampaignSend(t.owner, t.business.id, c.id);
    expect(view.metrics).toMatchObject({ prepared: 2, opened: 1, markedSent: 0, skippedOrExcluded: 0 });

    expect(await markRecipientSent(t.manager, t.business.id, r!.id, ctx)).toEqual({ changed: true });
    const sent = await recipientOf(t, c.id, r!.profileId);
    expect(sent).toMatchObject({ status: "MARKED_SENT", markedById: t.manager.userId });
    expect(sent.markedSentAt!.getTime()).toBeGreaterThanOrEqual(sent.openedAt!.getTime());
    view = await getCampaignSend(t.owner, t.business.id, c.id);
    expect(view.metrics).toMatchObject({ prepared: 2, opened: 1, markedSent: 1 });
    expect(view.recipients.find((x) => x.id === r!.id)).toMatchObject({ firstName: "Ana", status: "MARKED_SENT" });
    expect(view.recipients[0]!.maskedPhone).toMatch(/^\+506 •••• \d{4}$/);
    expect(view.recipients.find((x) => x.id === r!.id)!.undoSecondsLeft).toBeGreaterThan(500);
  });

  it("CA-PRO-08: si se dio de baja después de preparar, al abrir queda excluido, sin enlace y auditado", async () => {
    const { t, c, profiles, rows } = await prepared();
    await staffWithdrawConsent(t.employee, t.business.id, profiles[0]!.id, { channel: "WHATSAPP" }, ctx);
    const o = await openRecipient(t.owner, t.business.id, rows[0]!.id, ctx);
    expect(o).toEqual({ opened: false, excludedReason: "NO_CONSENT", message: "Excluido: retiró el consentimiento" });
    expect(JSON.stringify(o)).not.toContain("wa.me");
    expect(await recipientOf(t, c.id, profiles[0]!.id)).toMatchObject({ status: "EXCLUDED", excludedReason: "NO_CONSENT" });
    const logs = await auditRows(t.business.id, { action: "campaign_recipient.excluded" });
    expect(logs).toEqual([expect.objectContaining({ entityId: rows[0]!.id, metadata: expect.objectContaining({ reason: "NO_CONSENT" }) })]);

    // "No contactar" después de preparar → mismo motivo que el desglose de INC-09.
    await addContactExclusion(t.owner, t.business.id, { phone: rows[1]!.phoneE164!, reason: "REPLIED_STOP" }, ctx);
    expect(await openRecipient(t.owner, t.business.id, rows[1]!.id, ctx)).toMatchObject({ opened: false, excludedReason: "EXCLUDED" });
    // Excluido es terminal.
    await expectCode(openRecipient(t.owner, t.business.id, rows[0]!.id, ctx), "PRECONDITION_FAILED");
    await expectCode(skipRecipient(t.owner, t.business.id, rows[0]!.id, ctx), "PRECONDITION_FAILED");
    expect((await getCampaignSend(t.owner, t.business.id, c.id)).metrics).toMatchObject({ skippedOrExcluded: 2, excluded: 2 });
  });

  it("la frecuencia se revalida al abrir: un envío marcado en otra campaña excluye al cliente", async () => {
    const { t, p, profiles, rows } = await prepared(["Ana"]);
    await pastSend(t, p.id, { profileId: profiles[0]!.id, phone: rows[0]!.phoneE164!, daysAgo: 1 });
    expect(await openRecipient(t.owner, t.business.id, rows[0]!.id, ctx)).toMatchObject({ opened: false, excludedReason: "FREQUENCY_LIMIT" });
  });

  it("B-2: un OPENED en la campaña A bloquea abrir al mismo cliente en la B; su propia fila no lo bloquea", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const a = await profile(t, { name: "Ana" });
    const ca = await draft(t, p);
    const cb = await draft(t, p);
    await prepareCampaign(t.owner, t.business.id, ca.id, ctx);
    await prepareCampaign(t.owner, t.business.id, cb.id, ctx);
    const ra = await recipientOf(t, ca.id, a.id);
    const rb = await recipientOf(t, cb.id, a.id);
    // Un envío confirmado hace 10 días + el chat abierto ahora en A = 2 en 30 días.
    await pastSend(t, p.id, { profileId: a.id, phone: a.phoneE164!, daysAgo: 10 });
    expect(await openRecipient(t.owner, t.business.id, ra.id, ctx)).toMatchObject({ opened: true, firstTime: true });
    // "Abrir de nuevo" en A: su propia fila OPENED no lo excluye.
    expect(await openRecipient(t.owner, t.business.id, ra.id, ctx)).toMatchObject({ opened: true, firstTime: false });
    // En B queda fuera por el límite aunque en A nadie tocó "Lo envié".
    expect(await openRecipient(t.owner, t.business.id, rb.id, ctx)).toMatchObject({ opened: false, excludedReason: "FREQUENCY_LIMIT" });
  });

  it("PRO-RN-03 / B-1: pausar o finalizar bloquea abrir; lo ya abierto se puede confirmar o saltar", async () => {
    const { t, p, c, rows } = await prepared(["Ana", "Bruno", "Carla"]);
    await openRecipient(t.owner, t.business.id, rows[0]!.id, ctx);
    await openRecipient(t.owner, t.business.id, rows[2]!.id, ctx);
    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "PAUSED" }, ctx);
    await expectCode(openRecipient(t.owner, t.business.id, rows[1]!.id, ctx), "PRECONDITION_FAILED", "La promoción está pausada");
    await expectCode(openRecipient(t.owner, t.business.id, rows[0]!.id, ctx), "PRECONDITION_FAILED", "La promoción está pausada");
    expect((await getCampaignSend(t.owner, t.business.id, c.id)).canOperate).toBe(false);
    // Un chat ya abierto se confirma aunque la promoción esté pausada.
    expect(await markRecipientSent(t.owner, t.business.id, rows[0]!.id, ctx)).toEqual({ changed: true });
    expect(await skipRecipient(t.owner, t.business.id, rows[1]!.id, ctx)).toEqual({ changed: true });

    await changePromotionStatus(t.owner, t.business.id, p.id, { to: "ENDED" }, ctx);
    await undoRecipient(t.owner, t.business.id, rows[1]!.id, ctx);
    await expectCode(openRecipient(t.owner, t.business.id, rows[1]!.id, ctx), "PRECONDITION_FAILED", "La promoción finalizó");
    // Finalizada: el abierto también se confirma.
    expect(await markRecipientSent(t.owner, t.business.id, rows[2]!.id, ctx)).toEqual({ changed: true });
    expect((await getCampaignSend(t.owner, t.business.id, c.id)).metrics.markedSent).toBe(2);
  });

  it("PRO-RN-16: deshacer en los 10 minutos (hora de la base) y no después", async () => {
    const { t, c, rows } = await prepared();
    const [r, s] = rows;
    await openRecipient(t.owner, t.business.id, r!.id, ctx);
    await markRecipientSent(t.owner, t.business.id, r!.id, ctx);
    expect(await undoRecipient(t.owner, t.business.id, r!.id, ctx)).toEqual({ status: "OPENED" });
    expect(await recipientOf(t, c.id, r!.profileId)).toMatchObject({ status: "OPENED", markedSentAt: null, markedById: null });

    // Saltar sin abrir y deshacer → vuelve a PENDING.
    await skipRecipient(t.owner, t.business.id, s!.id, ctx);
    expect(await undoRecipient(t.owner, t.business.id, s!.id, ctx)).toEqual({ status: "PENDING" });
    await expectCode(undoRecipient(t.owner, t.business.id, s!.id, ctx), "PRECONDITION_FAILED", "No hay nada que deshacer");

    // Marca de hace 10 minutos y 1 segundo (según la base) → ya no se deshace.
    await markRecipientSent(t.owner, t.business.id, r!.id, ctx);
    await withPlatform((tx) => tx.$executeRaw`
      UPDATE campaign_recipients
         SET opened_at = now() - interval '20 minutes', marked_sent_at = now() - interval '10 minutes 1 second'
       WHERE id = ${r!.id}::uuid`);
    await expectCode(undoRecipient(t.owner, t.business.id, r!.id, ctx), "PRECONDITION_FAILED", "Pasaron más de 10 minutos");
    expect((await getCampaignSend(t.owner, t.business.id, c.id)).recipients.find((x) => x.id === r!.id)!.undoSecondsLeft).toBe(0);
    // A los 9 minutos todavía se puede.
    await withPlatform((tx) => tx.$executeRaw`
      UPDATE campaign_recipients SET marked_sent_at = now() - interval '9 minutes' WHERE id = ${r!.id}::uuid`);
    expect(await undoRecipient(t.owner, t.business.id, r!.id, ctx)).toEqual({ status: "OPENED" });

    const actions = (await auditRows(t.business.id, { entityId: { in: [r!.id, s!.id] } })).map((x) => x.action);
    expect(actions.filter((a) => a === "campaign_recipient.undone")).toHaveLength(3);
    expect(actions.filter((a) => a === "campaign_recipient.marked_sent")).toHaveLength(2);
    expect(actions.filter((a) => a === "campaign_recipient.skipped")).toHaveLength(1);
  });

  it("concurrencia: dos 'Lo envié' a la vez dejan una sola marca y una sola auditoría", async () => {
    const { t, rows } = await prepared(["Ana"]);
    const [r] = rows;
    await openRecipient(t.owner, t.business.id, r!.id, ctx);
    const results = await Promise.all([
      markRecipientSent(t.owner, t.business.id, r!.id, ctx),
      markRecipientSent(t.manager, t.business.id, r!.id, ctx),
    ]);
    expect(results.map((x) => x.changed).sort()).toEqual([false, true]);
    expect(await auditRows(t.business.id, { action: "campaign_recipient.marked_sent", entityId: r!.id })).toHaveLength(1);
  });

  it("la auditoría de cada acción no guarda el número ni el mensaje", async () => {
    const { t, c, rows } = await prepared();
    await openRecipient(t.owner, t.business.id, rows[0]!.id, ctx);
    await markRecipientSent(t.owner, t.business.id, rows[0]!.id, ctx);
    await skipRecipient(t.owner, t.business.id, rows[1]!.id, ctx);
    await undoRecipient(t.owner, t.business.id, rows[1]!.id, ctx);
    await closeCampaign(t.owner, t.business.id, c.id, ctx);
    const logs = await auditRows(t.business.id);
    const json = JSON.stringify(logs);
    for (const r of rows) {
      expect(json).not.toContain(r.phoneE164!.slice(4));
      expect(json).not.toContain(r.renderedMessage!.slice(0, 20));
    }
    expect(json).not.toContain("Responde BAJA");
    expect(logs.map((x) => x.action)).toEqual(
      expect.arrayContaining([
        "campaign.prepared",
        "campaign_recipient.opened",
        "campaign_recipient.marked_sent",
        "campaign_recipient.skipped",
        "campaign_recipient.undone",
        "campaign.closed",
      ]),
    );
  });

  it("cerrar la campaña bloquea las acciones y conserva las métricas", async () => {
    const { t, c, rows } = await prepared();
    await openRecipient(t.owner, t.business.id, rows[0]!.id, ctx);
    expect(await closeCampaign(t.owner, t.business.id, c.id, ctx)).toEqual({ changed: true });
    expect(await closeCampaign(t.owner, t.business.id, c.id, ctx)).toEqual({ changed: false });
    await expectCode(openRecipient(t.owner, t.business.id, rows[1]!.id, ctx), "PRECONDITION_FAILED", "cerrada");
    await expectCode(prepareCampaign(t.owner, t.business.id, c.id, ctx), "PRECONDITION_FAILED");
    const view = await getCampaignSend(t.owner, t.business.id, c.id);
    expect(view.campaign.status).toBe("CLOSED");
    expect(view.metrics).toMatchObject({ prepared: 2, opened: 1 });
  });
});

describe("Anonimización y exportación (PRO-RN-27)", () => {
  it("la exportación incluye los mensajes preparados; anonimizar excluye los pendientes y borra número y mensaje", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const a = await profile(t, { name: "Ana Pérez" });
    const other = await profile(t);
    const c1 = await draft(t, p);
    await prepareCampaign(t.owner, t.business.id, c1.id, ctx);
    const r1 = await recipientOf(t, c1.id, a.id);
    await openRecipient(t.owner, t.business.id, r1.id, ctx);
    await markRecipientSent(t.owner, t.business.id, r1.id, ctx);
    // Otra campaña con Ana pendiente (abierta) y otro cliente pendiente. La de Ana marcada hace > 7 días para que entre.
    await withPlatform((tx) => tx.$executeRaw`
      UPDATE campaign_recipients SET opened_at = now() - interval '9 days', marked_sent_at = now() - interval '8 days' WHERE id = ${r1.id}::uuid`);
    const c2 = await draft(t, p);
    await prepareCampaign(t.owner, t.business.id, c2.id, ctx);
    const r2 = await recipientOf(t, c2.id, a.id);
    await openRecipient(t.owner, t.business.id, r2.id, ctx);

    const exported = await exportCustomerData(t.owner, t.business.id, a.id, ctx);
    expect(exported.campaignMessages).toHaveLength(2);
    expect(exported.campaignMessages[0]).toMatchObject({ promotion: "Diciembre feliz", status: "MARKED_SENT", phoneE164: a.phoneE164 });
    expect(exported.campaignMessages[0]!.message).toContain("Hola Ana");

    await anonymizeCustomer(t.owner, t.business.id, a.id, ctx);
    const after1 = await recipientOf(t, c1.id, a.id);
    const after2 = await recipientOf(t, c2.id, a.id);
    // Lo marcado se conserva como marca (métricas), sin datos personales.
    expect(after1).toMatchObject({ status: "MARKED_SENT", phoneE164: null, renderedMessage: null });
    expect(after1.redactedAt).toBeInstanceOf(Date);
    // Lo pendiente sale de la campaña.
    expect(after2).toMatchObject({ status: "EXCLUDED", excludedReason: "ANONYMIZED", phoneE164: null, renderedMessage: null });
    // El otro cliente no cambia.
    expect(await recipientOf(t, c2.id, other.id)).toMatchObject({ status: "PENDING", redactedAt: null });
    await expectCode(openRecipient(t.owner, t.business.id, after2.id, ctx), "PRECONDITION_FAILED");
    const view = await getCampaignSend(t.owner, t.business.id, c2.id);
    expect(view.recipients.find((x) => x.id === after2.id)).toMatchObject({ maskedPhone: "—", status: "EXCLUDED" });
    const anonLog = await auditRows(t.business.id, { action: "customer.anonymized" });
    expect(anonLog[0]!.metadata).toEqual({ campaignRecipientsExcluded: 1 });
  });

  it("el trigger impide cambiar el número o el mensaje preparados (salvo la redacción de un anonimizado)", async () => {
    const t = await tenant();
    const p = await promotion(t);
    const a = await profile(t);
    const c = await draft(t, p);
    await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    const r = await recipientOf(t, c.id, a.id);
    await expect(
      withTenant(t.business.id, (tx) => tx.campaignRecipient.update({ where: { id: r.id }, data: { renderedMessage: "otro texto" } })),
    ).rejects.toThrow();
    await expect(withTenant(t.business.id, (tx) => tx.campaignRecipient.update({ where: { id: r.id }, data: { phoneE164: nextPhone() } }))).rejects.toThrow();
    // Redactar sin anonimizar el perfil tampoco.
    await expect(
      withTenant(t.business.id, (tx) =>
        tx.campaignRecipient.update({ where: { id: r.id }, data: { phoneE164: null, renderedMessage: null, redactedAt: new Date() } }),
      ),
    ).rejects.toThrow();
    await expect(withTenant(t.business.id, (tx) => tx.campaignRecipient.delete({ where: { id: r.id } }))).rejects.toThrow();
    // CHECK de estado: MARKED_SENT sin haber abierto.
    await expect(
      withTenant(t.business.id, (tx) =>
        tx.campaignRecipient.update({ where: { id: r.id }, data: { status: "MARKED_SENT", markedSentAt: new Date(), markedById: t.owner.userId } }),
      ),
    ).rejects.toThrow(/campaign_recipients_status_chk/);
    // Se inserta siempre PENDING.
    const late = await profile(t);
    await expect(
      withTenant(t.business.id, (tx) =>
        tx.campaignRecipient.create({
          data: { businessId: t.business.id, campaignId: c.id, profileId: late.id, phoneE164: late.phoneE164!, renderedMessage: "x", status: "OPENED", openedAt: new Date() },
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("Permisos y aislamiento (CA-PRO-13)", () => {
  it("EMPLOYEE → FORBIDDEN; super admin solo ve métricas; otro negocio → NOT_FOUND; RLS", async () => {
    const t = await tenant();
    const p = await promotion(t);
    await profile(t);
    const c = await draft(t, p);
    const e = t.employee;
    await expectCode(prepareCampaign(e, t.business.id, c.id, ctx), "FORBIDDEN");
    await prepareCampaign(t.owner, t.business.id, c.id, ctx);
    const [r] = await recipients(t, c.id);
    for (const fn of [openRecipient, markRecipientSent, skipRecipient, undoRecipient]) await expectCode(fn(e, t.business.id, r!.id, ctx), "FORBIDDEN");
    await expectCode(closeCampaign(e, t.business.id, c.id, ctx), "FORBIDDEN");
    await expectCode(getCampaignSend(e, t.business.id, c.id), "FORBIDDEN");

    const admin = await actorFor((await createTestUser({ platformRole: "SUPER_ADMIN" })).id);
    await expectCode(openRecipient(admin, t.business.id, r!.id, ctx), "FORBIDDEN");
    const adminView = await getCampaignSend(admin, t.business.id, c.id);
    expect(adminView).toMatchObject({ canSend: false, canOperate: false, recipients: [] });
    expect(adminView.metrics.prepared).toBe(1);

    const other = await tenant("Otro negocio");
    await expectCode(prepareCampaign(other.owner, other.business.id, c.id, ctx), "NOT_FOUND");
    await expectCode(getCampaignSend(other.owner, other.business.id, c.id), "NOT_FOUND");
    for (const fn of [openRecipient, markRecipientSent, skipRecipient, undoRecipient]) {
      await expectCode(fn(other.owner, other.business.id, r!.id, ctx), "NOT_FOUND");
    }
    await expectCode(closeCampaign(other.owner, other.business.id, c.id, ctx), "NOT_FOUND");
    expect(await withTenant(other.business.id, (tx) => tx.campaignRecipient.count({ where: { id: r!.id } }))).toBe(0);
    expect((await recipientOf(t, c.id, r!.profileId)).status).toBe("PENDING");
  });
});
