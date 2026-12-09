import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // `npm run tunnel:dev`: permite cargar los recursos de desarrollo desde la URL del túnel de Cloudflare.
  allowedDevOrigins: ["*.trycloudflare.com"],
  // Paquetes nativos / con binarios: se cargan desde node_modules en el servidor.
  serverExternalPackages: ["@node-rs/argon2", "sharp", "pino", "passkit-generator", "pg", "embedded-postgres"],
  experimental: {
    serverActions: { bodySizeLimit: "3mb" }, // subida de logos (límite real validado en el servidor: 2 MB)
  },
  async headers() {
    // La CSP con nonce se fija por petición en src/proxy.ts.
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
