/** Genera `migrations/` (Amplify) desde `prisma/migrations/`: npm run amplify:migrations */
import fs from "node:fs";
import path from "node:path";
import { amplifyMigrations } from "./amplify-migrations-lib";

const files = amplifyMigrations("prisma/migrations");
fs.mkdirSync("migrations", { recursive: true });
for (const [name, sql] of files) fs.writeFileSync(path.join("migrations", name), sql);
console.log(`${files.size} migraciones escritas en migrations/`);
