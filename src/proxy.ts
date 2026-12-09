import { NextResponse, type NextRequest } from "next/server";

/**
 * - Content-Security-Policy con nonce por petición (scripts solo con nonce + 'strict-dynamic').
 * - Redirección optimista de áreas privadas cuando no hay cookie de sesión.
 *   NO es la autorización: cada página/acción vuelve a validar sesión, rol y tenant en el servidor.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Estilos en línea requeridos por componentes (Radix, Recharts). Los scripts siguen bloqueados.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const { pathname } = request.nextUrl;
  const needsStaff = pathname.startsWith("/admin") || pathname.startsWith("/panel") || pathname.startsWith("/cuenta");
  const staffCookie = request.cookies.has("__Host-sc_staff") || request.cookies.has("sc_staff");
  if (needsStaff && !staffCookie) {
    const url = request.nextUrl.clone();
    url.pathname = "/entrar";
    url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    // Excluye estáticos, imágenes y el servicio web de Apple Wallet (no es HTML).
    { source: "/((?!_next/static|_next/image|favicon.ico|api/).*)", missing: [{ type: "header", key: "next-router-prefetch" }] },
  ],
};
