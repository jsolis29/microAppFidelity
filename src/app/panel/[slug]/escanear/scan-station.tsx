"use client";

import Link from "next/link";
import { useCallback, useState, useTransition } from "react";
import { CheckCircle2, Gift, Keyboard, ScanLine, Search, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { InkStamp } from "@/components/cards/ink-stamp";
import { Alert } from "@/components/ui/misc";
import { t } from "@/i18n";
import { THEME } from "@/lib/theme";
import { addStampAction, lookupByCedulaAction, lookupCardAction, redeemRewardAction, registerByCedulaAction, type StaffCardView } from "../actions";
import { QrScanner } from "./qr-scanner";

const newKey = () => crypto.randomUUID().replace(/-/g, "");

type Done = { kind: "stamp"; stampCount: number; required: number; unlocked: boolean; icon: string } | { kind: "redeem"; reward: string };
type Program = { id: string; name: string };
/** Cliente por cédula no encontrado: se guarda la cédula y el programa para darlo de alta al vuelo. */
type Register = { programId: string; cedula: string };

/** Tinta del panel (latón del tema MiClubCR, ver src/lib/theme.ts): el empleado ve siempre el mismo color. */
const PANEL_INK = THEME.brass;

function StampRow({ count, required, icon, landing }: { count: number; required: number; icon: string; landing?: number }) {
  return (
    <div className="grid grid-cols-5 gap-2 text-muted-foreground sm:grid-cols-10" aria-hidden>
      {Array.from({ length: required }, (_, i) => (
        <InkStamp key={i} index={i} icon={icon} ink={PANEL_INK} filled={i < count} animate={landing === i} />
      ))}
    </div>
  );
}

/**
 * Flujo de caja en el mínimo de pasos: escanear (o buscar por cédula) → ver tarjeta → "Agregar sello".
 * Cada tarjeta mostrada lleva su clave de idempotencia: un doble toque o un reintento de red
 * no duplica el sello; la clave solo se renueva tras un resultado exitoso.
 * Por cédula: si el cliente no existe, se registra al vuelo (cédula + correo + términos) y se emite su tarjeta.
 */
export function ScanStation({ slug, canRedeem, programs }: { slug: string; canRedeem: boolean; programs: Program[] }) {
  const [card, setCard] = useState<StaffCardView | null>(null);
  const [opKey, setOpKey] = useState(newKey);
  const [done, setDone] = useState<Done | null>(null);
  const [method, setMethod] = useState<"scan" | "cedula">("scan");
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState("");
  const [programId, setProgramId] = useState(programs[0]?.id ?? "");
  const [cedula, setCedula] = useState("");
  const [register, setRegister] = useState<Register | null>(null);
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

  function lookupCedula() {
    const ced = cedula.trim();
    if (!programId || !ced) return;
    setError(null);
    start(async () => {
      const r = await lookupByCedulaAction(slug, programId, ced);
      if (!r.ok) {
        setError(r.error.message);
        return;
      }
      if (r.data.status === "found") {
        setCard(r.data.card);
        setOpKey(newKey());
        if (navigator.vibrate) navigator.vibrate(30);
      } else {
        // No hay cliente con esa cédula: pasa al alta al vuelo.
        setRegister({ programId, cedula: ced });
      }
    });
  }

  function reset() {
    setCard(null);
    setDone(null);
    setError(null);
    setCode("");
    setCedula("");
    setRegister(null);
    setConfirmRedeem(false);
  }

  function stamp() {
    if (!card) return;
    start(async () => {
      const r = await addStampAction(slug, card.id, opKey);
      if (r.ok) {
        setDone({ kind: "stamp", stampCount: r.data.stampCount, required: r.data.stampsRequired, unlocked: r.data.rewardUnlocked, icon: card.program.stampIcon });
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
      <div className="rounded-lg border border-border bg-surface p-6 text-center" role="status" aria-live="polite">
        {done.kind === "stamp" ? (
          <>
            {/* El sello nuevo "cae" en su casilla: confirma qué cambió. */}
            <StampRow count={done.stampCount} required={done.required} icon={done.icon} landing={done.stampCount - 1} />
            <p className="type-display mt-6 text-3xl">Sello agregado</p>
            <p className="type-display mt-1 text-6xl text-brass">
              {done.stampCount} <span className="text-2xl text-muted-foreground">de {done.required}</span>
            </p>
            {done.unlocked ? <Alert tone="success" className="mt-4">🎉 ¡Tarjeta completa! La recompensa ya está disponible.</Alert> : null}
          </>
        ) : (
          <>
            <CheckCircle2 className="mx-auto size-14 text-success" />
            <p className="type-display mt-3 text-3xl">Recompensa canjeada</p>
            <p className="mt-1 text-muted-foreground">{done.reward}</p>
          </>
        )}
        <Button size="xl" className="mt-6 w-full" onClick={reset}>
          <ScanLine /> Atender a otro cliente
        </Button>
      </div>
    );
  }

  if (register) {
    return (
      <RegisterForm
        slug={slug}
        register={register}
        pending={pending}
        error={error}
        onCancel={reset}
        onDone={(c) => {
          setCard(c);
          setOpKey(newKey());
          setRegister(null);
          setError(null);
        }}
        onError={setError}
        start={start}
      />
    );
  }

  if (card) {
    const reward = card.rewards[0];
    const blocked = card.status !== "ACTIVE";
    return (
      <div className="grid gap-4">
        <div className="rounded-lg border border-border bg-surface p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="type-eyebrow">{card.program.name}</p>
              <p className="type-display mt-1 truncate text-3xl">{card.customerName}</p>
            </div>
            <Link href={`/panel/${slug}/clientes/${card.profileId}`} className="inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-foreground underline underline-offset-4">
              Ver cliente
            </Link>
          </div>
          <div className="mt-4">
            <StampRow count={card.stampCount} required={card.program.stampsRequired} icon={card.program.stampIcon} />
          </div>
          <p className="mt-4 text-sm">
            <strong>{card.stampCount} de {card.program.stampsRequired} sellos.</strong> Recompensa: {card.program.rewardDescription}
          </p>
        </div>

        {error ? <Alert tone="danger">{error}</Alert> : null}
        {card.appointmentStampedToday && !blocked ? <Alert tone="info">{t.agenda.scanAppointmentStamped}</Alert> : null}
        {blocked ? <Alert tone="warning">Tarjeta {card.status === "EXPIRED" ? "vencida" : card.status === "COMPLETED" ? "completada" : "revocada"}: no admite operaciones.</Alert> : null}

        {reward && !blocked ? (
          canRedeem ? (
            confirmRedeem ? (
              <div className="grid gap-2 rounded-lg border-2 border-brass bg-brass-soft p-4">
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
      <div className="flex gap-2" role="group" aria-label="Cómo identificar al cliente">
        <Button variant={method === "scan" ? "default" : "outline"} className="flex-1" onClick={() => { setMethod("scan"); setError(null); }} aria-pressed={method === "scan"}>
          <ScanLine /> Escanear QR
        </Button>
        <Button variant={method === "cedula" ? "default" : "outline"} className="flex-1" onClick={() => { setMethod("cedula"); setError(null); }} aria-pressed={method === "cedula"}>
          <Search /> Por cédula
        </Button>
      </div>

      {method === "scan" ? (
        <>
          {manual ? (
            <form
              className="grid gap-3 rounded-lg border border-border bg-surface p-5"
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
                className="h-12 font-mono text-lg tracking-widest pointer-fine:text-lg"
                autoFocus
              />
              <Button size="lg" disabled={pending}>{pending ? "Buscando…" : "Buscar tarjeta"}</Button>
            </form>
          ) : (
            <QrScanner onResult={lookup} paused={pending} />
          )}
          <Button variant="outline" onClick={() => setManual((m) => !m)}>
            {manual ? <><ScanLine /> Usar la cámara</> : <><Keyboard /> Escribir el código</>}
          </Button>
        </>
      ) : programs.length === 0 ? (
        <Alert tone="warning">Para buscar o registrar clientes por cédula, crea primero un programa de sellos activo.</Alert>
      ) : (
        <form
          className="grid gap-3 rounded-lg border border-border bg-surface p-5"
          onSubmit={(e) => {
            e.preventDefault();
            lookupCedula();
          }}
        >
          {programs.length > 1 ? (
            <div className="grid gap-1.5">
              <Label htmlFor="cedula-program">Programa</Label>
              <Select id="cedula-program" value={programId} onChange={(e) => setProgramId(e.target.value)} className="w-full">
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Select>
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="cedula">Cédula del cliente</Label>
            <Input
              id="cedula"
              value={cedula}
              onChange={(e) => setCedula(e.target.value)}
              placeholder="Cédula física o DIMEX"
              inputMode="numeric"
              autoComplete="off"
              className="h-12 text-lg tracking-wide"
              autoFocus
            />
          </div>
          <Button size="lg" disabled={pending || !cedula.trim()}>{pending ? "Buscando…" : "Buscar cliente"}</Button>
        </form>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

/** Alta al vuelo en caja: el cliente de esta cédula no existe; se registra con correo y términos aceptados en persona. */
function RegisterForm({
  slug,
  register,
  pending,
  error,
  onCancel,
  onDone,
  onError,
  start,
}: {
  slug: string;
  register: Register;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onDone: (card: StaffCardView) => void;
  onError: (message: string) => void;
  start: (fn: () => Promise<void>) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [terms, setTerms] = useState(false);

  function submit() {
    start(async () => {
      const r = await registerByCedulaAction(slug, {
        programId: register.programId,
        cedula: register.cedula,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        acceptTerms: terms,
      });
      if (r.ok) onDone(r.data);
      else onError(r.error.message);
    });
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="rounded-lg border border-border bg-surface p-5">
        <p className="type-eyebrow flex items-center gap-2"><UserPlus className="size-4" /> Cliente nuevo</p>
        <p className="mt-1 text-sm text-muted-foreground">No hay ningún cliente con la cédula <strong>{register.cedula}</strong>. Regístralo para darle su tarjeta y su primer sello.</p>
        <div className="mt-4 grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="r-name">Nombre</Label>
            <Input id="r-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" autoFocus required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="r-email">Correo</Label>
            <Input id="r-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" required />
            <p className="text-xs text-muted-foreground">Con su correo el cliente entra a Mis tarjetas.</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="r-phone">Teléfono (opcional)</Label>
            <Input id="r-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} autoComplete="off" />
          </div>
          <label className="flex min-h-11 items-start gap-2 pt-1 text-sm">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>
              El cliente aceptó los{" "}
              <a href="/legal/terminos" target="_blank" className="underline underline-offset-2">términos</a> y la{" "}
              <a href="/legal/privacidad" target="_blank" className="underline underline-offset-2">política de privacidad</a>.
            </span>
          </label>
        </div>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button size="xl" className="w-full" disabled={pending || !name.trim() || !email.trim() || !terms} aria-busy={pending}>
        {pending ? "Registrando…" : "Registrar y abrir tarjeta"}
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>Cancelar</Button>
    </form>
  );
}
