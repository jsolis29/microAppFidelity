import { afterAll, describe, expect, it } from "vitest";
import { prismaBase, disconnectPrisma } from "@/server/db/client";
import { withPlatform, withTenant } from "@/server/db/tenant";
import { createTestBusiness } from "../support/factories";

afterAll(disconnectPrisma);

describe("Seguridad de la base de datos", () => {
  it("la app se conecta con un rol sin superusuario ni BYPASSRLS (si no, RLS no aplicaría)", async () => {
    const rows = await prismaBase().$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("el reloj de SQL (now()) y las fechas escritas desde JS coinciden (sesión en UTC)", async () => {
    // Regresión: con la zona horaria del servidor ≠ UTC el adaptador desfasaba now() horas
    // y el worker de wallets nunca encontraba eventos "vencidos".
    const [row] = await prismaBase().$queryRaw<{ n: Date; tz: string }[]>`SELECT now() AS n, current_setting('TimeZone') AS tz`;
    expect(row!.tz).toBe("UTC");
    expect(Math.abs(row!.n.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("sin contexto de tenant no se ve ninguna fila (falla cerrado)", async () => {
    await createTestBusiness();
    const count = await prismaBase().business.count();
    expect(count).toBe(0);
  });

  it("RLS solo deja ver el negocio del contexto", async () => {
    const a = await createTestBusiness();
    const b = await createTestBusiness();
    const visible = await withTenant(a.id, (tx) => tx.business.findMany({ select: { id: true } }));
    expect(visible.map((x) => x.id)).toEqual([a.id]);
    const other = await withTenant(a.id, (tx) => tx.business.findUnique({ where: { id: b.id } }));
    expect(other).toBeNull();
  });

  it("RLS impide escribir filas de otro negocio aunque el código lo intente", async () => {
    const a = await createTestBusiness();
    const b = await createTestBusiness();
    await expect(
      withTenant(a.id, (tx) =>
        tx.loyaltyProgram.create({
          data: { businessId: b.id, name: "Intruso", stampsRequired: 5, rewardDescription: "x" },
        }),
      ),
    ).rejects.toThrow();
    const n = await withPlatform((tx) => tx.loyaltyProgram.count({ where: { businessId: b.id } }));
    expect(n).toBe(0);
  });
});
