import { Wallet } from "lucide-react";
import type { DevicePlatform, WalletKind } from "@/lib/wallet-platform";
import { walletChoices } from "@/lib/wallet-platform";
import { cn } from "@/lib/utils";

const LINKS: Record<WalletKind, { href: (cardId: string) => string; label: string }> = {
  apple: { href: (id) => `/api/wallet/apple/pass/${id}`, label: "Agregar a Apple Wallet" },
  google: { href: (id) => `/api/wallet/google/save/${id}`, label: "Agregar a Google Wallet" },
};

/**
 * Botón "Agregar al wallet" del celular del cliente. Solo muestra wallets con credenciales
 * configuradas: si no hay ninguno, no inventa un botón que no funcione.
 */
export function AddToWallet({
  cardId,
  platform,
  available,
  className,
}: {
  cardId: string;
  platform: DevicePlatform;
  available: Record<WalletKind, boolean>;
  className?: string;
}) {
  const { primary, others } = walletChoices(platform, available);
  if (primary.length === 0 && others.length === 0) {
    return <p className={cn("text-xs text-muted-foreground", className)}>Guarda esta página en tu pantalla de inicio para tenerla siempre a mano.</p>;
  }
  return (
    <div className={cn("grid gap-2", className)}>
      {/* Negro: el de los distintivos oficiales de Apple/Google Wallet (fuera del tema, ver docs/DESIGN.md). */}
      {primary.map((w) => (
        <a
          key={w}
          href={LINKS[w].href(cardId)}
          data-testid={`add-to-${w}-wallet`}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-black px-4 font-semibold text-white hover:bg-black/85"
        >
          <Wallet className="size-5" aria-hidden /> {LINKS[w].label}
        </a>
      ))}
      {others.length ? (
        <p className="text-center text-sm text-muted-foreground">
          {primary.length ? "¿Otro celular? " : null}
          {others.map((w, i) => (
            <span key={w}>
              {i > 0 ? " · " : null}
              <a href={LINKS[w].href(cardId)} data-testid={`add-to-${w}-wallet`} className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4">
                {LINKS[w].label}
              </a>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
