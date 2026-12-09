import { cn } from "@/lib/utils";

/**
 * Un sello como impresión de tinta: doble aro y el icono del programa entintados en un
 * solo color, con borde irregular y poros (filtro SVG), y un giro distinto en cada casilla,
 * como los sellos de goma de una tarjeta de papel.
 */

/** Giro pseudoaleatorio pero estable por casilla (−7° … +7°). */
export function stampRotation(index: number): number {
  return ((index * 37 + 11) % 15) - 7;
}

export function InkStamp({
  icon,
  ink,
  index,
  filled,
  animate = false,
  className,
}: {
  icon: string;
  ink: string;
  index: number;
  filled: boolean;
  animate?: boolean;
  className?: string;
}) {
  if (!filled) {
    return (
      <svg viewBox="0 0 100 100" aria-hidden className={cn("block w-full", className)}>
        <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="5 6" opacity="0.4" />
        <text x="50" y="52" textAnchor="middle" dominantBaseline="middle" fontSize="24" fontWeight="600" fill="currentColor" opacity="0.45">
          {index + 1}
        </text>
      </svg>
    );
  }
  const id = `ink-${ink.replace("#", "")}-${index}`;
  const rot = stampRotation(index);
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden
      className={cn("block w-full overflow-visible", animate && "animate-stamp-land", className)}
      style={{ transform: `rotate(${rot}deg)`, ["--stamp-rot" as string]: `${rot}deg` }}
    >
      <defs>
        <filter id={id} x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
          {/* Borde irregular: desplazamiento suave a baja frecuencia. */}
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed={index + 3} result="warp" />
          <feDisplacementMap in="SourceGraphic" in2="warp" scale="3.2" xChannelSelector="R" yChannelSelector="G" result="rough" />
          <feFlood floodColor={ink} result="ink" />
          <feComposite in="ink" in2="rough" operator="in" result="inked" />
          {/* Poros escasos y nítidos: solo donde el ruido supera un umbral la tinta no carga. */}
          <feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="1" seed={index + 7} result="grain" />
          <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -12 0 0 0 8.4" result="pores" />
          <feComposite in="inked" in2="pores" operator="in" />
        </filter>
      </defs>
      <g filter={`url(#${id})`} opacity="0.92">
        <circle cx="50" cy="50" r="44" fill="none" stroke="#000" strokeWidth="5" />
        <circle cx="50" cy="50" r="36.5" fill="none" stroke="#000" strokeWidth="1.6" />
        <text x="50" y="53" textAnchor="middle" dominantBaseline="middle" fontSize="34">
          {icon}
        </text>
      </g>
    </svg>
  );
}
