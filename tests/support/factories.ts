import { randomUUID } from "node:crypto";
import { withPlatform } from "@/server/db/tenant";

export function uniqueSlug(prefix = "neg") {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export async function createTestBusiness(overrides: { name?: string; slug?: string } = {}) {
  return withPlatform(async (tx) => {
    const business = await tx.business.create({
      data: {
        name: overrides.name ?? "Negocio de prueba",
        slug: overrides.slug ?? uniqueSlug(),
        country: "CO",
        timezone: "America/Bogota",
        currency: "COP",
      },
    });
    await tx.businessSettings.create({ data: { businessId: business.id, stampCooldownSeconds: 0 } });
    return business;
  });
}
