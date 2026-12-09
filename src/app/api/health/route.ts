import { prismaBase } from "@/server/db/client";

export const dynamic = "force-dynamic";

/** Liveness + readiness: verifica la conexión a PostgreSQL. */
export async function GET() {
  const started = Date.now();
  try {
    await prismaBase().$queryRaw`SELECT 1`;
    return Response.json({ status: "ok", db: "ok", latencyMs: Date.now() - started }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ status: "error", db: "unreachable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
