/**
 * Worker de wallets y de mensajes de WhatsApp (mismo código del monolito, proceso aparte):
 *   npm run worker
 * Procesa el outbox cada WORKER_INTERVAL_MS (por defecto 5 s). Se detiene limpiamente con SIGTERM.
 */
import "dotenv/config";
import { disconnectPrisma } from "../src/server/db/client";
import { logger } from "../src/server/lib/logger";
import { purgeRateLimitBuckets } from "../src/server/lib/rate-limit";
import { processWhatsappBatch } from "../src/server/modules/whatsapp/dispatch";
import { processWalletSyncBatch } from "../src/server/wallet/service";

const interval = Number(process.env.WORKER_INTERVAL_MS ?? 5000);
let running = true;

async function loop() {
  logger.info({ interval }, "worker.started");
  let lastPurge = 0;
  let lastWhatsapp = 0;
  while (running) {
    try {
      if (Date.now() - lastWhatsapp >= 15_000) {
        lastWhatsapp = Date.now();
        await processWhatsappBatch().catch((e) => logger.error({ err: e }, "worker.whatsapp_error"));
      }
      const r = await processWalletSyncBatch(50);
      if (Date.now() - lastPurge > 3_600_000) {
        await purgeRateLimitBuckets();
        lastPurge = Date.now();
      }
      if (r.processed === 50) continue; // hay más trabajo: no esperar
    } catch (e) {
      logger.error({ err: e }, "worker.batch_error");
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  await disconnectPrisma();
  logger.info("worker.stopped");
}

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (running = false));
void loop();
