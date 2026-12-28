import { t } from "@/i18n";

const sk = "animate-pulse rounded-lg bg-muted motion-reduce:animate-none";

/** Esqueleto mientras carga la agenda (cabecera, filtros y lista). */
export default function Loading() {
  return (
    <div className="grid gap-6" aria-busy="true" aria-label={t.agenda.loading}>
      <div className="grid gap-2">
        <div className={`h-7 w-40 ${sk}`} />
        <div className={`h-4 w-64 max-w-full ${sk}`} />
      </div>
      <div className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <div className={`h-9 w-32 ${sk}`} />
          <div className={`h-9 w-36 ${sk}`} />
          <div className={`h-9 flex-1 ${sk}`} />
        </div>
      </div>
      <div className="grid gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={`h-24 ${sk}`} />
        ))}
      </div>
    </div>
  );
}
