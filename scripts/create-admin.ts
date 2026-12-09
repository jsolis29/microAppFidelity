/**
 * Crea (o promueve) un SUPER_ADMIN. Uso en producción:
 *   ADMIN_EMAIL=... ADMIN_NAME=... ADMIN_PASSWORD=... npm run admin:create
 * La contraseña se lee del entorno para no quedar en el historial de la shell.
 */
import "dotenv/config";
import { hashPassword, PASSWORD_MIN_LENGTH } from "../src/server/auth/password";
import { disconnectPrisma, prismaBase } from "../src/server/db/client";
import { withPlatform } from "../src/server/db/tenant";
import { audit } from "../src/server/lib/audit";

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const name = process.env.ADMIN_NAME?.trim() || "Administrador";
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("ADMIN_EMAIL inválido");
  const db = prismaBase();
  const existing = await db.user.findUnique({ where: { email } });
  let userId: string;
  if (existing) {
    await db.user.update({ where: { id: existing.id }, data: { platformRole: "SUPER_ADMIN" } });
    userId = existing.id;
    console.log(`Usuario existente promovido a SUPER_ADMIN: ${email}`);
  } else {
    if (password.length < PASSWORD_MIN_LENGTH) throw new Error(`ADMIN_PASSWORD debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`);
    const u = await db.user.create({ data: { email, name, passwordHash: await hashPassword(password), platformRole: "SUPER_ADMIN", passwordChangedAt: new Date() } });
    userId = u.id;
    console.log(`SUPER_ADMIN creado: ${email}`);
  }
  await withPlatform((tx) => audit(tx, { kind: "system" }, { businessId: null, action: "user.platform_role_changed", entityType: "user", entityId: userId, metadata: { role: "SUPER_ADMIN", via: "cli" } }));
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
