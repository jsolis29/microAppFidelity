import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { joinProgram } from "@/server/modules/cards/service";
import { addStamp, adjustStamps, getCardForStaff, lookupCard, redeemReward } from "@/server/modules/loyalty/service";
import { cedula, createActiveProgram, createTenantWithStaff, ctx, key } from "../support/factories";

afterAll(disconnectPrisma);

async function newCustomerCard(businessSlug: string, programId: string) {
  const email = `cliente-${key().slice(2, 12)}@test.local`;
  const r = await joinProgram(businessSlug, programId, { cedula: cedula(), name: "Ana Cliente", email, acceptTerms: "on" }, ctx, null);
  if (r.status !== "SESSION_CREATED") throw new Error(`alta inesperada: ${r.status}`);
  return { cardId: r.cardId, email, session: r.session };
}

async function ledgerSum(businessId: string, cardId: string, cycle: number) {
  return withTenant(businessId, async (tx) => {
    const agg = await tx.stampTransaction.aggregate({ where: { cardId, cycle }, _sum: { delta: true } });
    return agg._sum.delta ?? 0;
  });
}

describe("Sellos y recompensas", () => {
  let t: Awaited<ReturnType<typeof createTenantWithStaff>>;
  let programId: string;

  beforeAll(async () => {
    t = await createTenantWithStaff({ name: "Cafetería Central" });
    programId = (await createActiveProgram(t.owner, t.business.id)).id;
  });

  it("emite la tarjeta y el empleado la encuentra por el código del QR", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    const code = await withTenant(t.business.id, (tx) => tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } }));
    const found = await lookupCard(t.employee, t.business.id, code.publicCode.toLowerCase());
    expect(found.id).toBe(cardId);
    expect(found.stampCount).toBe(0);
  });

  it("un doble clic (misma clave) no duplica el sello", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    const k = key();
    const [a, b] = await Promise.all([
      addStamp(t.employee, t.business.id, { cardId, idempotencyKey: k }, ctx),
      addStamp(t.employee, t.business.id, { cardId, idempotencyKey: k }, ctx),
    ]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(a.transactionId).toBe(b.transactionId);
    const card = await getCardForStaff(t.employee, t.business.id, cardId);
    expect(card.stampCount).toBe(1);
  });

  it("sellos concurrentes nunca superan lo requerido y el libro mayor cuadra", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx)),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok).toHaveLength(3);
    const card = await getCardForStaff(t.employee, t.business.id, cardId);
    expect(card.stampCount).toBe(3);
    expect(card.rewards).toHaveLength(1);
    expect(await ledgerSum(t.business.id, cardId, card.cycle)).toBe(3);
  });

  it("la tarjeta completa no acepta más sellos hasta canjear", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    for (let i = 0; i < 3; i++) await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    await expect(addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("canje atómico: solo uno de dos canjes simultáneos tiene éxito y el ciclo se reinicia", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    for (let i = 0; i < 3; i++) await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    const card = await getCardForStaff(t.employee, t.business.id, cardId);
    const rewardId = card.rewards[0]!.id;

    const results = await Promise.allSettled([
      redeemReward(t.employee, t.business.id, { rewardId, idempotencyKey: key() }, ctx),
      redeemReward(t.employee, t.business.id, { rewardId, idempotencyKey: key() }, ctx),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "CONFLICT" });

    const after = await getCardForStaff(t.employee, t.business.id, cardId);
    expect(after.stampCount).toBe(0);
    expect(after.cycle).toBe(2);
    expect(after.status).toBe("ACTIVE");
    expect(await ledgerSum(t.business.id, cardId, 1)).toBe(0); // 3 sellos + CYCLE_RESET(-3)
    const reward = await withTenant(t.business.id, (tx) => tx.reward.findUniqueOrThrow({ where: { id: rewardId } }));
    expect(reward.status).toBe("REDEEMED");
    expect(reward.redeemedById).toBe(t.employee.userId);
  });

  it("estrategia NEW_CARD: completa la tarjeta y emite una nueva", async () => {
    const p = await createActiveProgram(t.owner, t.business.id, { name: "Desayuno", stampsRequired: 1, afterRedeem: "NEW_CARD" });
    const { cardId } = await newCustomerCard(t.business.slug, p.id);
    await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    const card = await getCardForStaff(t.employee, t.business.id, cardId);
    const r = await redeemReward(t.employee, t.business.id, { rewardId: card.rewards[0]!.id, idempotencyKey: key() }, ctx);
    expect(r.newCardId).toBeTruthy();
    const old = await getCardForStaff(t.employee, t.business.id, cardId);
    expect(old.status).toBe("COMPLETED");
    const fresh = await getCardForStaff(t.employee, t.business.id, r.newCardId!);
    expect(fresh.status).toBe("ACTIVE");
    expect(fresh.stampCount).toBe(0);
  });

  it("respeta el tiempo mínimo entre sellos configurado por el negocio", async () => {
    const t2 = await createTenantWithStaff();
    await withPlatform((tx) => tx.businessSettings.update({ where: { businessId: t2.business.id }, data: { stampCooldownSeconds: 3600 } }));
    const p = await createActiveProgram(t2.owner, t2.business.id);
    const { cardId } = await newCustomerCard(t2.business.slug, p.id);
    await addStamp(t2.employee, t2.business.id, { cardId, idempotencyKey: key() }, ctx);
    await expect(addStamp(t2.employee, t2.business.id, { cardId, idempotencyKey: key() }, ctx)).rejects.toMatchObject({
      message: expect.stringContaining("hace muy poco"),
    });
  });

  it("ajuste manual: solo propietario/administrador y con motivo", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    await expect(
      adjustStamps(t.employee, t.business.id, { cardId, delta: 2, reason: "Error de caja", idempotencyKey: key() }, ctx),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const r = await adjustStamps(t.owner, t.business.id, { cardId, delta: 2, reason: "Error de caja", idempotencyKey: key() }, ctx);
    expect(r.stampCount).toBe(2);
    await expect(
      adjustStamps(t.owner, t.business.id, { cardId, delta: -5, reason: "Corrección", idempotencyKey: key() }, ctx),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("registra trazabilidad completa del sello y auditoría", async () => {
    const { cardId } = await newCustomerCard(t.business.slug, programId);
    const r = await addStamp(t.employee, t.business.id, { cardId, idempotencyKey: key() }, ctx);
    const row = await withTenant(t.business.id, (tx) => tx.stampTransaction.findUniqueOrThrow({ where: { id: r.transactionId } }));
    expect(row).toMatchObject({ cardId, businessId: t.business.id, programId, performedById: t.employee.userId, type: "STAMP", delta: 1 });
    const log = await withTenant(t.business.id, (tx) => tx.auditLog.findFirst({ where: { action: "stamp.added", entityId: cardId } }));
    expect(log?.actorId).toBe(t.employee.userId);
  });
});
