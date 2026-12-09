/** Utilidades puras de scripts/tunnel.ts (probadas en tests/unit/tunnel.test.ts). */

/** Extrae la URL pública que imprime `cloudflared tunnel --url …` (túnel rápido). */
export function parseTunnelUrl(output: string): string | null {
  const m = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  return m ? m[0].toLowerCase() : null;
}

/** cloudflared registró al menos una conexión con el borde de Cloudflare (el túnel ya enruta tráfico). */
export function tunnelConnected(output: string): boolean {
  return /Registered tunnel connection/i.test(output);
}

/** Rutas donde buscar cloudflared: PATH primero, luego las de instalación de Windows (winget/MSI). */
export function cloudflaredCandidates(platform: NodeJS.Platform, env: Record<string, string | undefined>): string[] {
  if (platform !== "win32") return ["cloudflared"];
  const paths = [
    env["ProgramFiles(x86)"] && `${env["ProgramFiles(x86)"]}\\cloudflared\\cloudflared.exe`,
    env.ProgramFiles && `${env.ProgramFiles}\\cloudflared\\cloudflared.exe`,
    env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Microsoft\\WinGet\\Links\\cloudflared.exe`,
  ];
  return ["cloudflared", ...paths.filter((p): p is string => Boolean(p))];
}

/**
 * Problemas de configuración que impedirían usar la app desde el túnel, como mensajes para el usuario.
 * En producción el correo es obligatorio (la app no arranca sin SMTP_URL).
 */
export function preflightProblems(mode: "dev" | "prod", env: Record<string, string | undefined>, hasBuild: boolean): string[] {
  const problems: string[] = [];
  if (!env.DATABASE_URL) problems.push("Falta DATABASE_URL en .env.");
  if (mode === "prod") {
    if (!env.SMTP_URL?.trim()) {
      problems.push(
        "Falta SMTP_URL en .env: en modo producción la app no arranca sin correo. " +
          "Configura un SMTP (p. ej. Brevo o Resend) o usa `npm run tunnel:dev`, que muestra los correos en la terminal.",
      );
    }
    if (!hasBuild) problems.push("No hay build de producción: ejecuta `npm run build` primero.");
  }
  return problems;
}
