import { cn } from "@/lib/utils";

export interface StampCardProps {
  businessName: string;
  programName: string;
  logoUrl?: string | null;
  primaryColor: string;
  secondaryColor: string;
  stampIcon: string;
  stampCount: number;
  stampsRequired: number;
  rewardDescription: string;
  rewardAvailable?: boolean;
  statusLabel?: string;
  className?: string;
}

/** Contraste de texto (blanco/negro) según la luminancia del color de fondo. */
function textOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111827" : "#ffffff";
}

/** Vista web enriquecida de la tarjeta de sellos (la de Wallet usa los campos nativos de cada plataforma). */
export function StampCard(p: StampCardProps) {
  const fg = textOn(p.primaryColor);
  const cols = p.stampsRequired <= 6 ? p.stampsRequired : p.stampsRequired <= 10 ? 5 : 6;
  return (
    <div
      className={cn("relative overflow-hidden rounded-2xl p-5 shadow-lg", p.className)}
      style={{ background: p.primaryColor, color: fg }}
      role="img"
      aria-label={`${p.businessName}, ${p.programName}: ${p.stampCount} de ${p.stampsRequired} sellos`}
    >
      <div className="flex items-center gap-3">
        {p.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.logoUrl} alt="" className="size-10 rounded-lg bg-white object-contain p-1" />
        ) : (
          <div className="grid size-10 place-items-center rounded-lg text-lg font-bold" style={{ background: p.secondaryColor, color: textOn(p.secondaryColor) }}>
            {p.businessName.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <div className="truncate text-xs uppercase tracking-widest opacity-75">{p.businessName}</div>
          <div className="truncate text-lg font-semibold">{p.programName}</div>
        </div>
        {p.statusLabel ? <span className="ml-auto rounded-full bg-black/20 px-2 py-0.5 text-xs">{p.statusLabel}</span> : null}
      </div>
      <div className="mt-5 grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: p.stampsRequired }, (_, i) => {
          const filled = i < p.stampCount;
          return (
            <span
              key={i}
              className="grid aspect-square place-items-center rounded-full text-xl transition-transform"
              style={filled ? { background: p.secondaryColor, color: textOn(p.secondaryColor) } : { border: `2px dashed ${fg}`, opacity: 0.45 }}
            >
              {filled ? p.stampIcon : ""}
            </span>
          );
        })}
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <div>
          <div className="text-2xl font-semibold tabular-nums">
            {p.stampCount} <span className="text-base font-normal opacity-75">de {p.stampsRequired}</span>
          </div>
          <div className="text-sm opacity-80">Recompensa: {p.rewardDescription}</div>
        </div>
        {p.rewardAvailable ? (
          <span className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: p.secondaryColor, color: textOn(p.secondaryColor) }}>
            ¡Recompensa disponible!
          </span>
        ) : null}
      </div>
    </div>
  );
}
