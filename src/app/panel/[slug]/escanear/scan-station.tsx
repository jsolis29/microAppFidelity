"use client";

import Link from "next/link";
import { useCallback, useState, useTransition } from "react";
import { CheckCircle2, Gift, Keyboard, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { addStampAction, lookupCardAction, redeemRewardAction, type StaffCardView } from "../actions";
import { QrScanner } from "./qr-scanner";

const newKey = () => crypto.randomUUID().replace(/-/g, "");

type Done = { kind: "stamp"; stampCount: number; required: number; unlocked: boolean } | { kind: "redeem"; reward: string };

/**
 * Flujo de caja en el mínimo de pasos: escanear → ver tarjeta → "Agregar sello".
 * Cada tarjeta mostrada lleva su clave de idempotencia: un doble toque o un reintento de red
 * no duplica el sello; la clave solo se renueva tras un resultado exitoso.
 */
export function ScanStation({ slug, canRedeem }: { slug: string; canRedeem: boolean }) {
  const [card, setCard] = useState<StaffCardView | null>(null);
  const [opKey, setOpKey] = useState(newKey);
  const [done, setDone] = useState<Done | null>(null);
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmRedeem, setConfirmRedeem] = useState(false);
  const [pending, start] = useTransition();

  const lookup = useCallback(
    (raw: string) => {
      setError(null);
      start(async () => {
        const r = await lookupCardAction(slug, raw);
        if (r.ok) {
          setCard(r.data);
          setOpKey(newKey());
          if (navigator.vibrate) navigator.vibrate(30);
        } else {
          setError(r.error.message);
        }
      });
    },
    [slug],
  );

  function reset() {
    setCard(null);
    setDone(null);
    setError(null);
    setCode("");
    setConfirmRedeem(false);
  }

  function stamp() {
    if (!card) return;
    start(async () => {
      const r = await addStampAction(slug, card.id, opKey);
      if (r.ok) {
        setDone({ kind: "stamp", stampCount: r.data.stampCount, required: r.data.stampsRequired, unlocked: r.data.rewardUnlocked });
        setOpKey(newKey());
      } else {
        setError(r.error.message);
        toast.error(r.error.message);
      }
    });
  }

  function redeem(rewardId: string, description: string) {
    start(async () => {
      const r = await redeemRewardAction(slug, rewardId, opKey);
      if (r.ok) {
        setDone({ kind: "redeem", reward: description });
        setOpKey(newKey());
      } else {
        setError(r.error.message);
        toast.error(r.error.message);
      }
      setConfirmRedeem(false);
    });
  }

  if (done) {
    return (
      <div className="rounded-2xl border bg-white p-6 text-center shadow-xs" role="status" aria-live="polite">
        <CheckCircle2 className="mx-auto size-14 text-success" />
        {done.kind === "stamp" ? (
          <>
            <p className="mt-3 text-xl font-semibold">Sello agregado</p>
            <p className="mt-1 text-4xl font-semibold tabular-nums">
              {done.stampCount} <span className="text-lg font-normal text-muted-foreground">de {done.required}</span>
            </p>
            {done.unlocked ? <Alert tone="success" className="mt-4">🎉 ¡Tarjeta completa! La recompensa ya está disponible.</Alert> : null}
          </>
        ) : (
          <>
            <p className="mt-3 text-xl font-semibold">Recompensa canjeada</p>
            <p className="mt-1 text-muted-foreground">{done.reward}</p>
          </>
        )}
        <Button size="xl" className="mt-6 w-full" onClick={reset}>
          <ScanLine /> Escanear otra tarjeta
        </Button>
      </div>
    );
  }

  if (card) {
    const reward = card.rewards[0];
    const blocked = card.status !== "ACTIVE";
    return (
      <div className="grid gap-4">
        <div className="rounded-2xl border bg-white p-5 shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">{card.program.name}</p>
              <p className="truncate text-xl font-semibold">{card.customerName}</p>
            </div>
            <Link href={`/panel/${slug}/clientes/${card.profileId}`} className="shrink-0 text-xs text-muted-foreground underline">
              Ver cliente
            </Link>
          </div>
          <div className="mt-4 flex flex-wrap gap-1.5" aria-label={`${card.stampCount} de ${card.program.stampsRequired} sellos`}>
            {Array.from({ length: card.program.stampsRequired }, (_, i) => (
              <span key={i} className={`grid size-9 place-items-center rounded-full text-lg ${i < card.stampCount ? "bg-accent" : "border-2 border-dashed border-zinc-300"}`}>
                {i < card.stampCount ? card.program.stampIcon : ""}
              </span>
            ))}
          </div>
          <p className="mt-3 text-sm">
            <strong className="tabular-nums">{card.stampCount}</strong> de {card.program.stampsRequired} · Recompensa: {card.program.rewardDescription}
          </p>
        </div>

        {error ? <Alert tone="danger">{error}</Alert> : null}
        {blocked ? <Alert tone="warning">Tarjeta {card.status === "EXPIRED" ? "vencida" : card.status === "COMPLETED" ? "completada" : "revocada"}: no admite operaciones.</Alert> : null}

        {reward && !blocked ? (
          canRedeem ? (
            confirmRedeem ? (
              <div className="grid gap-2 rounded-2xl border-2 border-accent bg-amber-50 p-4">
                <p className="font-medium">¿Entregar “{reward.description}” a {card.customerName}?</p>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" size="lg" onClick={() => setConfirmRedeem(false)} disabled={pending}>Cancelar</Button>
                  <Button variant="accent" size="lg" onClick={() => redeem(reward.id, reward.description)} disabled={pending}>
                    {pending ? "Canjeando…" : "Sí, canjear"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="accent" size="xl" className="w-full" onClick={() => setConfirmRedeem(true)}>
                <Gift /> Canjear recompensa
              </Button>
            )
          ) : (
            <Alert tone="info">Recompensa disponible. Pide a un administrador que la canjee.</Alert>
          )
        ) : null}

        {!reward && !blocked ? (
          <Button size="xl" className="w-full" onClick={stamp} disabled={pending} aria-busy={pending}>
            {pending ? "Registrando…" : `Agregar sello ${card.program.stampIcon}`}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={reset} disabled={pending}>Cancelar</Button>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {manual ? (
        <form
          className="grid gap-3 rounded-2xl border bg-white p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) lookup(code);
          }}
        >
          <label htmlFor="card-code" className="text-sm font-medium">Código de la tarjeta</label>
          <Input
            id="card-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="XXXXX XXXXX XXXXX XXXXX"
            autoComplete="off"
            autoCapitalize="characters"
            className="h-12 font-mono text-lg tracking-widest"
            autoFocus
          />
          <Button size="lg" disabled={pending}>{pending ? "Buscando…" : "Buscar tarjeta"}</Button>
        </form>
      ) : (
        <QrScanner onResult={lookup} paused={pending} />
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button variant="outline" onClick={() => setManual((m) => !m)}>
        {manual ? <><ScanLine /> Usar la cámara</> : <><Keyboard /> Escribir el código</>}
      </Button>
    </div>
  );
}
