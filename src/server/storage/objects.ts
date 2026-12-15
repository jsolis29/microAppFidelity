import fs from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "@/server/env";
import { logger } from "@/server/lib/logger";

/**
 * Dónde viven los archivos: S3 si hay BUCKET_NAME, si no el disco (STORAGE_DIR).
 * Las claves llegan ya validadas por ./index. Las credenciales de S3 son las del entorno (rol de AWS).
 */
let s3: S3Client | undefined;

function bucket(): { client: S3Client; Bucket: string } | null {
  const { BUCKET_NAME, BUCKET_REGION } = env();
  if (!BUCKET_NAME) return null;
  s3 ??= new S3Client({ region: BUCKET_REGION });
  return { client: s3, Bucket: BUCKET_NAME };
}

const filePath = (key: string) => path.join(path.resolve(env().STORAGE_DIR), key);

export async function putObject(key: string, body: Buffer): Promise<void> {
  const b = bucket();
  if (b) {
    await b.client.send(new PutObjectCommand({ Bucket: b.Bucket, Key: key, Body: body, ContentType: "image/png" }));
    return;
  }
  const target = filePath(key);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, body);
}

/** null si no existe o no se puede leer (quien llama muestra un valor por defecto o un 404). */
export async function getObject(key: string): Promise<Buffer | null> {
  const b = bucket();
  try {
    if (!b) return await fs.readFile(filePath(key));
    const res = await b.client.send(new GetObjectCommand({ Bucket: b.Bucket, Key: key }));
    return res.Body ? Buffer.from(await res.Body.transformToByteArray()) : null;
  } catch (e) {
    if (b && (e as { name?: string }).name !== "NoSuchKey") logger.error({ err: e, key }, "storage.read_failed");
    return null;
  }
}

export async function deleteObject(key: string): Promise<void> {
  const b = bucket();
  if (b) await b.client.send(new DeleteObjectCommand({ Bucket: b.Bucket, Key: key }));
  else await fs.rm(filePath(key), { force: true });
}
