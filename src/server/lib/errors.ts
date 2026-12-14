import { ZodError } from "zod";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "PRECONDITION_FAILED"
  | "RATE_LIMITED"
  | "INTEGRATION_NOT_CONFIGURED"
  | "SUBSCRIPTION_EXPIRED"
  | "INTERNAL";

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 422,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  RATE_LIMITED: 429,
  INTEGRATION_NOT_CONFIGURED: 503,
  SUBSCRIPTION_EXPIRED: 402,
  INTERNAL: 500,
};

/** Error de dominio con mensaje seguro para mostrar al usuario (en español). */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "AppError";
  }

  get status() {
    return HTTP_STATUS[this.code];
  }
}

export const errors = {
  unauthenticated: () => new AppError("UNAUTHENTICATED", "Debes iniciar sesión."),
  forbidden: () => new AppError("FORBIDDEN", "No tienes permiso para realizar esta acción."),
  // Para recursos de otro tenant devolvemos NOT_FOUND: no revelamos que existen.
  notFound: (what = "El recurso") => new AppError("NOT_FOUND", `${what} no existe.`),
  conflict: (msg: string) => new AppError("CONFLICT", msg),
  precondition: (msg: string) => new AppError("PRECONDITION_FAILED", msg),
  rateLimited: () => new AppError("RATE_LIMITED", "Demasiadas solicitudes. Intenta de nuevo en un momento."),
  // La prueba o la suscripción anual del negocio venció: el personal no puede operar.
  subscriptionExpired: () =>
    new AppError("SUBSCRIPTION_EXPIRED", "La suscripción de este negocio venció. Paga la suscripción anual para seguir operando."),
  notConfigured: (what: string) =>
    new AppError("INTEGRATION_NOT_CONFIGURED", `${what} no está configurado en este entorno.`),
};

export function fromZodError(err: ZodError): AppError {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return new AppError("VALIDATION", "Revisa los datos del formulario.", fieldErrors);
}

/** Respuesta uniforme para Server Actions y Route Handlers. */
export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } };

export function toErrorResult(err: AppError): ActionResult<never> {
  return { ok: false, error: { code: err.code, message: err.message, fieldErrors: err.fieldErrors } };
}
