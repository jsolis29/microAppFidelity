import "server-only";
import { unstable_rethrow } from "next/navigation";
import { AppError, toErrorResult, type ActionResult } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";

/**
 * Envoltorio de Server Actions: respuesta uniforme y manejo centralizado de errores.
 * Los errores inesperados se registran y se devuelve un mensaje genérico (sin detalles internos).
 */
export async function runAction<T>(name: string, fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    unstable_rethrow(err); // deja pasar redirect()/notFound() de Next
    if (err instanceof AppError) return toErrorResult(err);
    logger.error({ err, action: name }, "action.failed");
    return { ok: false, error: { code: "INTERNAL", message: "Ocurrió un error inesperado. Intenta de nuevo." } };
  }
}
