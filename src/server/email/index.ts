import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/server/env";
import { logger } from "@/server/lib/logger";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Buzón en memoria, solo en pruebas. */
export const testOutbox: EmailMessage[] = [];

let transporter: Transporter | undefined;

/**
 * Límites de espera del envío: el correo sale dentro de la petición del usuario y nodemailer, por defecto,
 * espera hasta 2 minutos para conectar y 10 de inactividad si el proveedor no responde.
 */
export function smtpOptions(url: string, timeoutMs = 10_000) {
  return {
    url,
    dnsTimeout: timeoutMs,
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs * 2,
  };
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const cfg = env();
  if (cfg.NODE_ENV === "test") {
    testOutbox.push(message);
    return;
  }
  if (!cfg.SMTP_URL) {
    // Solo desarrollo (env() exige SMTP_URL en producción): se muestra el texto para poder usar los enlaces.
    logger.warn({ subject: message.subject }, "SMTP_URL no configurado: correo no enviado (modo desarrollo)");
    console.info(`\n──── CORREO (desarrollo) ────\nPara: ${message.to}\nAsunto: ${message.subject}\n\n${message.text}\n─────────────────────────────\n`);
    // Buzón local de desarrollo (lo usan también las pruebas E2E): .data/dev-mail/*.json
    const fs = await import("node:fs/promises");
    await fs.mkdir(".data/dev-mail", { recursive: true });
    await fs.writeFile(`.data/dev-mail/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`, JSON.stringify({ ...message, at: new Date().toISOString() }));
    return;
  }
  transporter ??= nodemailer.createTransport(smtpOptions(cfg.SMTP_URL));
  await transporter.sendMail({ from: cfg.EMAIL_FROM, ...message });
}

/**
 * Envía sin lanzar: para correos posteriores a algo que ya se guardó (o cuya falla no se debe revelar).
 * Devuelve si el proveedor lo aceptó; la falla queda en los registros, sin el destinatario.
 */
export async function trySendEmail(message: EmailMessage): Promise<boolean> {
  try {
    await sendEmail(message);
    return true;
  } catch (err) {
    logger.error({ err, subject: message.subject }, "email.failed");
    return false;
  }
}

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Plantilla mínima con un botón. Todo el contenido variable se escapa. */
export function buttonEmail(opts: { title: string; intro: string; cta: string; url: string; footer?: string }) {
  const text = `${opts.title}\n\n${opts.intro}\n\n${opts.cta}: ${opts.url}\n\n${opts.footer ?? ""}`.trim();
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f6f7f9;padding:24px">
<div style="max-width:480px;margin:auto;background:#fff;border-radius:12px;padding:32px;border:1px solid #e5e7eb">
<h1 style="font-size:20px;margin:0 0 12px">${escape(opts.title)}</h1>
<p style="color:#374151;line-height:1.5">${escape(opts.intro)}</p>
<p style="margin:28px 0"><a href="${escape(opts.url)}" style="background:#111827;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block">${escape(opts.cta)}</a></p>
<p style="color:#6b7280;font-size:13px">${escape(opts.footer ?? "")}</p>
</div></body></html>`;
  return { text, html };
}
