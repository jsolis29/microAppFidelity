import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/server/env";
import { deleteStoredFile, readStoredFile, storeImage } from "@/server/storage";

const BUSINESS = "11111111-1111-4111-8111-111111111111";
const png = () => sharp({ create: { width: 20, height: 20, channels: 4, background: "#8B5E14" } }).png().toBuffer();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("archivos en disco (sin BUCKET_NAME)", () => {
  it("guarda, lee y borra", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "selloclub-storage-"));
    vi.stubEnv("STORAGE_DIR", dir);
    vi.stubEnv("BUCKET_NAME", "");
    resetEnvCache();
    const send = vi.spyOn(S3Client.prototype, "send");
    try {
      const key = await storeImage(await png(), BUSINESS, "logo");
      expect((await readStoredFile(key))!.subarray(1, 4).toString()).toBe("PNG");
      await deleteStoredFile(key);
      expect(await readStoredFile(key)).toBeNull();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("archivos en S3 (con BUCKET_NAME)", () => {
  beforeEach(() => {
    vi.stubEnv("BUCKET_NAME", "mi-bucket");
    vi.stubEnv("BUCKET_REGION", "us-east-2");
    resetEnvCache();
  });

  it("guarda, lee y borra el mismo objeto en el bucket", async () => {
    const objects = new Map<string, Uint8Array>();
    vi.spyOn(S3Client.prototype, "send").mockImplementation((async (cmd: unknown) => {
      if (cmd instanceof PutObjectCommand) {
        expect(cmd.input).toMatchObject({ Bucket: "mi-bucket", ContentType: "image/png" });
        objects.set(cmd.input.Key!, cmd.input.Body as Uint8Array);
        return {};
      }
      if (cmd instanceof GetObjectCommand) {
        const body = objects.get(cmd.input.Key!);
        if (!body) throw Object.assign(new Error("no existe"), { name: "NoSuchKey" });
        return { Body: { transformToByteArray: async () => body } };
      }
      if (cmd instanceof DeleteObjectCommand) objects.delete(cmd.input.Key!);
      return {};
    }) as never);

    const key = await storeImage(await png(), BUSINESS, "icon");
    expect([...objects.keys()]).toEqual([key]);
    expect((await readStoredFile(key))!.subarray(1, 4).toString()).toBe("PNG");
    await deleteStoredFile(key);
    expect(await readStoredFile(key)).toBeNull();
  });

  it("no consulta S3 con claves que no son de la app", async () => {
    const send = vi.spyOn(S3Client.prototype, "send");
    expect(await readStoredFile("../../.env")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("si S3 falla al subir, el error llega a quien llama", async () => {
    vi.spyOn(S3Client.prototype, "send").mockRejectedValue(new Error("AccessDenied") as never);
    await expect(storeImage(await png(), BUSINESS, "logo")).rejects.toThrow("AccessDenied");
  });
});
