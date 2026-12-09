/** Indica qué wallets están configurados (sin exponer valores). Seguro para usar en páginas. */
export function walletAvailability() {
  const e = process.env;
  return {
    apple: Boolean((e.WALLET_AUTH_SECRET?.length ?? 0) >= 32 && e.APPLE_PASS_TYPE_ID && e.APPLE_TEAM_ID && e.APPLE_PASS_CERT_PEM_BASE64 && e.APPLE_PASS_KEY_PEM_BASE64 && e.APPLE_WWDR_CERT_PEM_BASE64),
    google: Boolean(e.GOOGLE_WALLET_ISSUER_ID && e.GOOGLE_WALLET_SERVICE_ACCOUNT_BASE64),
  };
}
