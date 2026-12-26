import pino from "pino";

/**
 * Logger estructurado (JSON). Nunca registrar secretos ni datos personales:
 * los campos listados se redactan automáticamente.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  base: { service: "miclubcr" },
  redact: {
    paths: [
      "password",
      "*.password",
      "token",
      "*.token",
      "email",
      "*.email",
      "phone",
      "*.phone",
      "authorization",
      "*.authorization",
      "accessToken",
      "*.accessToken",
      "appSecret",
      "*.appSecret",
      "cookie",
      "*.cookie",
      "headers.cookie",
      "headers.authorization",
    ],
    censor: "[redactado]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export type Logger = typeof logger;
