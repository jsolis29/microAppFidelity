import type { Prisma } from "@/generated/prisma/client";
import { prismaBase } from "./client";

export type Tx = Prisma.TransactionClient;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TxOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  timeout?: number;
}

/**
 * Ejecuta `fn` en una transacción con el contexto RLS del negocio.
 * Las políticas de PostgreSQL solo dejan ver/escribir filas de ese negocio.
 * `businessId` debe provenir de la membresía validada en el servidor, nunca del cliente.
 */
export async function withTenant<T>(businessId: string, fn: (tx: Tx) => Promise<T>, opts: TxOptions = {}): Promise<T> {
  if (!UUID_RE.test(businessId)) throw new Error("withTenant: businessId inválido");
  return prismaBase().$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.business_id', ${businessId}, true), set_config('app.bypass_rls', 'off', true)`;
      return fn(tx);
    },
    { timeout: opts.timeout ?? 10_000, isolationLevel: opts.isolationLevel },
  );
}

/**
 * Contexto de plataforma (omite RLS). Solo para:
 *  - casos de uso de SUPER_ADMIN ya autorizados,
 *  - procesos internos (worker de wallets, autenticación, seed),
 *  - lecturas públicas acotadas (p. ej. resolver un negocio por slug).
 */
export async function withPlatform<T>(fn: (tx: Tx) => Promise<T>, opts: TxOptions = {}): Promise<T> {
  return prismaBase().$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true), set_config('app.business_id', '', true)`;
      return fn(tx);
    },
    { timeout: opts.timeout ?? 10_000, isolationLevel: opts.isolationLevel },
  );
}

/**
 * Dentro de una transacción de withPlatform: abandona el bypass y aplica RLS del negocio
 * para el resto de la transacción (operaciones mixtas, p. ej. alta de cliente + tarjeta).
 */
export async function switchToTenant(tx: Tx, businessId: string): Promise<void> {
  if (!UUID_RE.test(businessId)) throw new Error("switchToTenant: businessId inválido");
  await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'off', true), set_config('app.business_id', ${businessId}, true)`;
}
