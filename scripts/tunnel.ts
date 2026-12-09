/**
 * Expone la app local en internet con un túnel rápido de Cloudflare (sin cuenta), para pruebas:
 *   npm run tunnel       → modo producción (requiere `npm run build` y SMTP_URL)
 *   npm run tunnel:dev   → modo desarrollo (los correos se muestran en esta terminal)
 *
 * Abre el túnel, toma la URL https://….trycloudflare.com y arranca Next con APP_URL = esa URL,
 * para que los QR, enlaces e invitaciones apunten a la dirección pública.
 * La URL cambia cada vez que se reinicia el túnel. Requiere la base de datos en marcha (`npm run db:start`).
 */
import "dotenv/config";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { cloudflaredCandidates, parseTunnelUrl, preflightProblems, tunnelConnected } from "./tunnel-lib";

const mode: "dev" | "prod" = process.argv.includes("--dev") ? "dev" : "prod";
const port = Number(process.env.PORT ?? 3000);
const root = path.resolve(import.meta.dirname, "..");
const children: ChildProcess[] = [];

function fail(msg: string): never {
  console.error(`\n✖ ${msg}\n`);
  shutdown(1);
}

function shutdown(code = 0): never {
  for (const c of children) {
    if (c.pid && c.exitCode === null) {
      // En Windows, kill() no termina los procesos hijos de Next: se usa taskkill /T.
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { stdio: "ignore" });
      else c.kill("SIGTERM");
    }
  }
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function portInUse(p: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ port: p, host: "127.0.0.1" });
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}

function findCloudflared(): string | null {
  for (const c of cloudflaredCandidates(process.platform, process.env)) {
    if (spawnSync(c, ["--version"], { stdio: "ignore" }).status === 0) return c;
  }
  return null;
}

function openTunnel(bin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const cf = spawn(bin, ["tunnel", "--url", `http://localhost:${port}`, "--no-autoupdate"], { stdio: ["ignore", "pipe", "pipe"] });
    children.push(cf);
    let log = "";
    const timer = setTimeout(() => reject(new Error(`cloudflared no entregó una URL en 45 s:\n${log.slice(-1500)}`)), 45_000);
    const onData = (chunk: Buffer) => {
      log += chunk.toString();
      // Se espera a la URL y a la conexión registrada: antes, la URL responde con error 1033.
      const url = parseTunnelUrl(log);
      if (url && tunnelConnected(log)) {
        clearTimeout(timer);
        resolve(url);
      }
    };
    cf.stdout.on("data", onData);
    cf.stderr.on("data", onData);
    cf.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`cloudflared terminó (código ${code}):\n${log.slice(-1500)}`));
    });
  });
}

async function waitForHealth(base: string, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true;
    } catch {
      // aún no responde
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function main() {
  const problems = preflightProblems(mode, process.env, existsSync(path.join(root, ".next", "BUILD_ID")));
  if (problems.length) fail(problems.join("\n  "));
  if (await portInUse(port)) fail(`El puerto ${port} ya está en uso. Detén el otro servidor (p. ej. \`npm run dev\`) o usa PORT=3001.`);
  const bin = findCloudflared() ?? fail("No se encontró cloudflared. Instálalo con: winget install --id Cloudflare.cloudflared");

  console.log("Abriendo túnel de Cloudflare…");
  const url = await openTunnel(bin).catch((e: Error) => fail(e.message));

  console.log(`Arrancando la app en modo ${mode === "dev" ? "desarrollo" : "producción"} con APP_URL=${url}…`);
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const app = spawn(process.execPath, [nextBin, mode === "dev" ? "dev" : "start", "-p", String(port)], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, APP_URL: url, ...(mode === "prod" ? { NODE_ENV: "production" } : {}) },
  });
  children.push(app);
  app.once("exit", (code) => {
    console.error(`La app se detuvo (código ${code}).`);
    shutdown(code ?? 1);
  });

  if (!(await waitForHealth(`http://localhost:${port}`, 120_000))) fail("La app no respondió en /api/health. Revisa que la base de datos esté en marcha (`npm run db:start`).");
  // El DNS del túnel puede tardar en propagarse.
  console.log("Comprobando el acceso desde internet (puede tardar hasta 2 minutos)…");
  const publicOk = await waitForHealth(url, 120_000);

  console.log(`
────────────────────────────────────────────────────────────
  SelloClub en internet: ${url}
  ${publicOk ? "✔ responde a través del túnel" : "⚠ desde esta PC aún no responde; suele ser el DNS. Prueba en 1–2 minutos (o desde el celular)"}

  Entrar (admin / negocio):  ${url}/entrar
  Los QR de registro ya apuntan a esta URL.

  • La URL cambia cada vez que reinicias este comando:
    vuelve a imprimir los QR si lo haces.
  • Funciona mientras esta terminal y tu PC estén encendidas.
  ${mode === "dev" ? "• Modo desarrollo: los correos (invitaciones, enlaces de acceso) aparecen en esta terminal.\n  " : ""}• Ctrl+C para detener la app y el túnel.
────────────────────────────────────────────────────────────
`);
}

void main();
