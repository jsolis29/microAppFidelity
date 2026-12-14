/**
 * Seed de DESARROLLO. Crea:
 *  - un SUPER_ADMIN (SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASSWORD),
 *  - un negocio de demostración con propietario y empleado, y un programa activo.
 * Se niega a ejecutarse con NODE_ENV=production. Es idempotente.
 * En producción el primer super admin se crea con `npm run admin:create`.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { hashPassword } from "../src/server/auth/password";
import { disconnectPrisma, prismaBase } from "../src/server/db/client";
import { withPlatform } from "../src/server/db/tenant";

if (process.env.NODE_ENV === "production") {
  console.error("El seed de desarrollo no se ejecuta en producción.");
  process.exit(1);
}

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || "selloclub-demo-123";

async function upsertUser(email: string, name: string, password: string, platformRole: "USER" | "SUPER_ADMIN" = "USER") {
  const db = prismaBase();
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) return existing;
  return db.user.create({ data: { email, name, passwordHash: await hashPassword(password), platformRole, passwordChangedAt: new Date() } });
}

async function main() {
  const adminEmail = (process.env.SEED_SUPER_ADMIN_EMAIL || "admin@selloclub.local").toLowerCase();
  const adminPassword = process.env.SEED_SUPER_ADMIN_PASSWORD || randomBytes(12).toString("base64url");
  const adminExists = await prismaBase().user.findUnique({ where: { email: adminEmail } });
  await upsertUser(adminEmail, "Administrador", adminPassword, "SUPER_ADMIN");

  const owner = await upsertUser("propietario@demo.local", "Laura Propietaria", DEMO_PASSWORD);
  const employee = await upsertUser("empleado@demo.local", "Carlos Empleado", DEMO_PASSWORD);

  await withPlatform(async (tx) => {
    let business = await tx.business.findUnique({ where: { slug: "cafeteria-central" } });
    if (!business) {
      business = await tx.business.create({
        data: {
          slug: "cafeteria-central",
          name: "Cafetería Central (demo)",
          description: "Negocio de demostración del entorno de desarrollo.",
          category: "CAFE",
          country: "CO",
          timezone: "America/Bogota",
          currency: "COP",
          primaryColor: "#3B2A20",
          secondaryColor: "#F2B544",
          // Demo con acceso: suscripción pagada por un año.
          paidUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        },
      });
      await tx.businessSettings.create({ data: { businessId: business.id, stampCooldownSeconds: 10 } });
      await tx.businessMembership.createMany({
        data: [
          { businessId: business.id, userId: owner.id, role: "OWNER" },
          { businessId: business.id, userId: employee.id, role: "EMPLOYEE" },
        ],
      });
      await tx.loyaltyProgram.create({
        data: {
          businessId: business.id,
          name: "Café gratis",
          description: "Compra 9 cafés y recibe el décimo gratis.",
          stampIcon: "☕",
          stampsRequired: 9,
          rewardDescription: "1 café gratis",
          status: "ACTIVE",
          terms: "Válido para cafés de la carta. Un sello por compra.",
        },
      });
    }
  });

  console.log("\nSeed de desarrollo completado.");
  console.log(`  Super admin: ${adminEmail}${adminExists ? " (ya existía; contraseña sin cambios)" : ` / ${adminPassword}`}`);
  console.log(`  Propietario demo: propietario@demo.local / ${DEMO_PASSWORD}`);
  console.log(`  Empleado demo:    empleado@demo.local / ${DEMO_PASSWORD}`);
  console.log("  Página pública:   /n/cafeteria-central\n");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
