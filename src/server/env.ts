import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  /** La define Amplify en el código de servidor desplegado. */
  AMPLIFY_APP_NAME: optional,
  /** URL pública canónica (sin barra final). Se usa en enlaces, QR y wallets. */
  APP_URL: z.string().url().default("http://localhost:3000").transform((v) => v.replace(/\/$/, "")),
  /**
   * Otros hosts de la propia plataforma, separados por comas (además del de APP_URL, localhost y *.amplifyapp.com).
   * Cualquier otro host se trata como el dominio propio del sitio web de un negocio (ver src/proxy.ts).
   */
  PLATFORM_HOSTS: optional,
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  /** Proxies de confianza delante de la app que agregan una IP a X-Forwarded-For (ver docs/DEPLOYMENT.md). */
  TRUSTED_PROXY_HOPS: optional.transform((v) => Number(v ?? 1)).pipe(z.number().int().min(1).max(5)),

  // Correo
  EMAIL_FROM: z.string().default("MiClubCR <no-reply@localhost>"),
  /** smtp(s)://usuario:clave@host:puerto. Sin valor: en desarrollo los correos se registran en el log. */
  SMTP_URL: optional,

  // Almacenamiento de archivos
  STORAGE_DIR: z.string().default(".data/uploads"),
  /** Bucket S3 (los define la integración `s3` de Amplify). Con BUCKET_NAME no se usa STORAGE_DIR. */
  BUCKET_NAME: optional,
  BUCKET_REGION: optional,

  // Tareas programadas
  CRON_SECRET: optional,

  /** Secreto (≥32 caracteres) para derivar los authenticationToken de los pases de Apple. */
  WALLET_AUTH_SECRET: optional,

  /** Clave de 32 bytes en base64 (`openssl rand -base64 32`) que cifra las credenciales de WhatsApp de los negocios. */
  MESSAGING_ENCRYPTION_KEY: optional,

  // Apple Wallet (todas necesarias para habilitar la integración)
  APPLE_PASS_TYPE_ID: optional,
  APPLE_TEAM_ID: optional,
  /** Certificado del Pass Type ID en PEM, codificado en base64. */
  APPLE_PASS_CERT_PEM_BASE64: optional,
  APPLE_PASS_KEY_PEM_BASE64: optional,
  APPLE_PASS_KEY_PASSPHRASE: optional,
  /** Certificado intermedio Apple WWDR (G4) en PEM, base64. */
  APPLE_WWDR_CERT_PEM_BASE64: optional,

  // Google Wallet
  GOOGLE_WALLET_ISSUER_ID: optional,
  /** JSON de la cuenta de servicio, codificado en base64. */
  GOOGLE_WALLET_SERVICE_ACCOUNT_BASE64: optional,
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Variables de entorno validadas (perezoso, para no fallar durante el build). */
export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      throw new Error(`Configuración inválida: ${issues}`);
    }
    if (parsed.data.AMPLIFY_APP_NAME && !parsed.data.BUCKET_NAME) {
      // El disco de Amplify es de solo lectura: sin bucket, las imágenes subidas fallarían.
      throw new Error("Configuración inválida: en Amplify falta BUCKET_NAME (conecta la integración s3)");
    }
    if (parsed.data.NODE_ENV === "production" && !parsed.data.SMTP_URL) {
      throw new Error("Configuración inválida: SMTP_URL es obligatorio en producción");
    }
    cached = parsed.data;
  }
  return cached;
}

/** Solo para pruebas. */
export function resetEnvCache() {
  cached = undefined;
}
