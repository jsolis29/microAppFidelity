import fs from "node:fs/promises";
import path from "node:path";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { generateToken } from "@/server/auth/crypto";
import { env } from "@/server/env";
import { AppError } from "@/server/lib/errors";

export type ImageKind = "logo" | "icon" | "program";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const KEY_RE = /^b\/[0-9a-f-]{36}\/(logo|icon|program)-[A-Za-z0-9_-]{16,64}\.png$/;

const SIZES: Record<ImageKind, { width: number; height: number; fit: "inside" | "cover" }> = {
  logo: { width: 600, height: 600, fit: "inside" },
  icon: { width: 512, height: 512, fit: "cover" }, // cuadrado: se usa como icono del pase
  program: { width: 1200, height: 630, fit: "inside" },
};

function root() {
  return path.resolve(env().STORAGE_DIR);
}

/**
 * Valida y almacena una imagen:
 *  - tamaño máximo 2 MB,
 *  - tipo detectado por *magic bytes* (no por extensión ni por el Content-Type del cliente),
 *  - re-codificada a PNG con sharp: elimina metadatos y cualquier contenido no-imagen.
 * SVG no está permitido (puede contener scripts).
 */
export async function storeImage(file: File | Buffer, businessId: string, kind: ImageKind): Promise<string> {
  const buffer = Buffer.isBuffer(file) ? file : Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) throw new AppError("VALIDATION", "El archivo está vacío.");
  if (buffer.length > MAX_UPLOAD_BYTES) throw new AppError("VALIDATION", "La imagen supera el máximo de 2 MB.");

  const type = await fileTypeFromBuffer(buffer);
  if (!type || !ALLOWED_MIME.has(type.mime)) {
    throw new AppError("VALIDATION", "Formato no permitido. Usa PNG, JPG o WebP.");
  }

  let output: Buffer;
  try {
    const size = SIZES[kind];
    output = await sharp(buffer, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: size.width, height: size.height, fit: size.fit, withoutEnlargement: kind !== "icon" })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    throw new AppError("VALIDATION", "La imagen está dañada o no se puede procesar.");
  }

  const key = `b/${businessId}/${kind}-${generateToken(12)}.png`;
  const target = path.join(root(), key);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, output);
  return key;
}

export function isValidStorageKey(key: string): boolean {
  return KEY_RE.test(key);
}

export async function readStoredFile(key: string): Promise<Buffer | null> {
  if (!isValidStorageKey(key)) return null;
  try {
    return await fs.readFile(path.join(root(), key));
  } catch {
    return null;
  }
}

export async function deleteStoredFile(key: string | null | undefined): Promise<void> {
  if (!key || !isValidStorageKey(key)) return;
  await fs.rm(path.join(root(), key), { force: true });
}

export function publicFileUrl(key: string | null | undefined): string | null {
  return key ? `/api/files/${key}` : null;
}
