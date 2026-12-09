import { describe, expect, it } from "vitest";
import { cloudflaredCandidates, parseTunnelUrl, preflightProblems, tunnelConnected } from "../../scripts/tunnel-lib";

describe("parseTunnelUrl", () => {
  it("toma la URL del recuadro que imprime cloudflared", () => {
    const out = [
      "2026-12-09T23:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...",
      "2026-12-09T23:00:02Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |",
      "2026-12-09T23:00:02Z INF |  https://Calm-River-Lamp-Demo.trycloudflare.com                                         |",
    ].join("\n");
    expect(parseTunnelUrl(out)).toBe("https://calm-river-lamp-demo.trycloudflare.com");
  });

  it("no confunde el dominio sin subdominio ni otras URLs", () => {
    expect(parseTunnelUrl("INF Requesting new quick Tunnel on trycloudflare.com...")).toBeNull();
    expect(parseTunnelUrl("INF Starting metrics server on 127.0.0.1:20241/metrics https://api.trycloudflare.com.evil.io")).toBe(
      "https://api.trycloudflare.com",
    );
    expect(parseTunnelUrl("")).toBeNull();
  });
});

describe("tunnelConnected", () => {
  it("detecta la conexión registrada con Cloudflare", () => {
    expect(tunnelConnected("INF |  https://a-b.trycloudflare.com  |")).toBe(false);
    expect(tunnelConnected("INF Registered tunnel connection connIndex=0 connection=abc event=0 ip=198.41.200.13 location=mia05 protocol=quic")).toBe(true);
  });
});

describe("cloudflaredCandidates", () => {
  it("en Windows busca en PATH y en las rutas de instalación de winget/MSI", () => {
    const c = cloudflaredCandidates("win32", { "ProgramFiles(x86)": "C:\\Program Files (x86)", ProgramFiles: "C:\\Program Files" });
    expect(c).toEqual(["cloudflared", "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe", "C:\\Program Files\\cloudflared\\cloudflared.exe"]);
  });

  it("en otros sistemas usa solo el PATH", () => {
    expect(cloudflaredCandidates("linux", {})).toEqual(["cloudflared"]);
  });
});

describe("preflightProblems", () => {
  const db = { DATABASE_URL: "postgresql://u:p@localhost:54329/db" };

  it("modo desarrollo solo necesita la base de datos", () => {
    expect(preflightProblems("dev", db, false)).toEqual([]);
    expect(preflightProblems("dev", {}, false)).toHaveLength(1);
  });

  it("modo producción exige SMTP_URL y un build", () => {
    const p = preflightProblems("prod", { ...db, SMTP_URL: " " }, false);
    expect(p).toHaveLength(2);
    expect(p[0]).toContain("SMTP_URL");
    expect(p[0]).toContain("tunnel:dev");
    expect(p[1]).toContain("npm run build");
    expect(preflightProblems("prod", { ...db, SMTP_URL: "smtps://u:p@smtp.example.com:465" }, true)).toEqual([]);
  });
});
