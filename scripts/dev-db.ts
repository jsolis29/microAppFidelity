/** `npm run db:start` — PostgreSQL local persistente en .data/pg (puerto 54329). */
import "dotenv/config";
import path from "node:path";
import { startEmbeddedPostgres } from "./embedded-pg";

const db = await startEmbeddedPostgres({
  dataDir: path.resolve(".data/pg"),
  port: 54329,
  persistent: true,
  database: "selloclub",
  appUser: "selloclub_app",
  appPassword: "selloclub_dev_only",
});
console.log(`PostgreSQL de desarrollo listo: ${db.url.replace(/:[^:@]+@/, ":***@")}`);
console.log("Ctrl+C para detener.");
const shutdown = async () => {
  await db.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
setInterval(() => {}, 1 << 30);
