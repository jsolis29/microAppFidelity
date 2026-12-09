import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve(".data/dev-mail");

/** Espera el correo más reciente para `to` en el buzón de desarrollo y devuelve el primer enlace. */
export async function waitForLink(to: string, since: number, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(DIR)) {
      const files = fs.readdirSync(DIR).filter((f) => Number(f.split("-")[0]) >= since).sort().reverse();
      for (const f of files) {
        const msg = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")) as { to: string; text: string };
        if (msg.to === to) {
          const url = msg.text.match(/https?:\/\/\S+/)?.[0];
          if (url) return url;
        }
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No llegó correo para ${to}`);
}
