import { inkOn, textOn } from "@/lib/color";
import { cn } from "@/lib/utils";
import { InkStamp, stampRotation } from "./ink-stamp";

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
  /** Índice del sello que "cae" al mostrarse (respuesta a la acción de sellar). */
  landingIndex?: number;
  className?: string;
}

const PAPER = "#ffffff";

/**
 * Vista web de la tarjeta de sellos, como una de papel: franja con la marca del negocio
 * y casillas numeradas que se llenan con sellos de tinta en su color.
 * (La de Wallet usa los campos nativos de cada plataforma.)
 */
export function StampCard(p: StampCardProps) {
  const bandText = textOn(p.primaryColor);
  const ink = inkOn(PAPER, [p.primaryColor, p.secondaryColor]);
  const cols = p.stampsRequired <= 6 ? p.stampsRequired : p.stampsRequired <= 10 ? 5 : 6;
  const filled = Math.min(p.stampCount, p.stampsRequired);
  return (
    <div
      className={cn("overflow-hidden rounded-[14px] border bg-white shadow-[0_22px_40px_-28px_rgba(30,28,36,0.55)]", p.className)}
      role="img"
      aria-label={`${p.businessName}, ${p.programName}: ${filled} de ${p.stampsRequired} sellos${p.rewardAvailable ? ", recompensa disponible" : ""}`}
    >
      <div className="flex items-center gap-3 px-5 py-4" style={{ background: p.primaryColor, color: bandText }}>
        {p.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.logoUrl} alt="" className="size-10 shrink-0 rounded-md bg-white object-contain p-1" />
        ) : (
          <div
            className="type-title grid size-10 shrink-0 place-items-center rounded-md text-lg"
            style={{ background: p.secondaryColor, color: textOn(p.secondaryColor) }}
          >
            {p.businessName.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <div className="truncate text-sm opacity-85">{p.businessName}</div>
          <div className="type-title truncate text-xl">{p.programName}</div>
        </div>
        {p.statusLabel ? <span className="ml-auto shrink-0 rounded-sm bg-black/25 px-2 py-0.5 text-xs font-medium text-white">{p.statusLabel}</span> : null}
      </div>

      <div className="relative px-5 pb-5 pt-5">
        <div className="grid gap-2.5 text-muted-foreground" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: p.stampsRequired }, (_, i) => (
            <InkStamp key={i} index={i} icon={p.stampIcon} ink={ink} filled={i < filled} animate={p.landingIndex === i} />
          ))}
        </div>

        <div className="mt-5 flex items-end justify-between gap-4 border-t border-dashed pt-4">
          <div className="min-w-0">
            <div className="type-display text-4xl" style={{ color: ink }}>
              {filled}
              <span className="ml-1.5 text-xl font-semibold text-muted-foreground">de {p.stampsRequired}</span>
            </div>
            <div className="mt-1.5 text-sm text-muted-foreground">
              Recompensa: <span className="font-medium text-foreground">{p.rewardDescription}</span>
            </div>
          </div>
          {p.rewardAvailable ? (
            <span
              className="type-title shrink-0 rounded-sm border-[3px] px-2.5 py-1 text-base"
              style={{ color: ink, borderColor: ink, transform: `rotate(${stampRotation(p.stampsRequired) - 3}deg)` }}
            >
              Recompensa lista
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
