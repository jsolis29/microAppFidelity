"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { THEME } from "@/lib/theme";

/**
 * Gráfico de barras de UNA serie (sin leyenda: una sola serie no la necesita).
 * Colores del tema (src/lib/theme.ts): barras en latón (5.6:1 sobre marfil), ejes y rejilla en tonos del papel.
 * Barras finas con extremo redondeado de 4px anclado a la base, rejilla discreta,
 * tooltip por barra y vista de tabla accesible.
 */
const SERIES = THEME.chartSeries;

export function BarSeries({
  data,
  label,
  formatX,
  height = 220,
}: {
  data: { x: string; y: number }[];
  label: string;
  formatX?: (x: string) => string;
  height?: number;
}) {
  const fmt = formatX ?? ((x: string) => x);
  const total = data.reduce((a, d) => a + d.y, 0);
  return (
    <figure className="w-full">
      <div style={{ height }} aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -20 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke={THEME.divider} />
            <XAxis dataKey="x" tickFormatter={fmt} tickLine={false} axisLine={{ stroke: THEME.border }} tick={{ fontSize: 11, fill: THEME.mutedForeground }} minTickGap={16} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: THEME.mutedForeground }} width={44} />
            <Tooltip
              cursor={{ fill: "rgba(31,42,55,0.05)" }}
              formatter={(v) => [v as number, label]}
              labelFormatter={(x) => fmt(String(x))}
              contentStyle={{ borderRadius: 10, border: `1px solid ${THEME.border}`, background: THEME.surface, fontSize: 12, color: THEME.foreground }}
            />
            <Bar dataKey="y" name={label} fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer items-center pointer-fine:min-h-0">Ver como tabla ({label}: {total} en total)</summary>
        <table className="mt-2 w-full text-left">
          <thead>
            <tr>
              <th className="py-1 font-medium">Período</th>
              <th className="py-1 text-right font-medium">{label}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.x} className="border-t border-divider">
                <td className="py-1">{fmt(d.x)}</td>
                <td className="py-1 text-right tabular-nums text-foreground">{d.y}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export const shortDay = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${Number(d)}/${Number(m)}`;
};
export const shortMonth = (iso: string) =>
  new Intl.DateTimeFormat("es", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 7)}-01T00:00:00Z`));
