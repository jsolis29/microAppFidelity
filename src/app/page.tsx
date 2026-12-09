import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

const features = [
  { title: "Tarjeta en menos de un minuto", body: "El cliente escanea tu QR, escribe su nombre y correo, y listo. Sin descargar apps ni crear contraseñas." },
  { title: "Apple Wallet y Google Wallet", body: "La tarjeta vive en el teléfono del cliente y se actualiza sola con cada sello." },
  { title: "Sellos seguros en segundos", body: "Tu equipo escanea, confirma y sella. Sin duplicados ni sellos que el cliente se dé a sí mismo." },
  { title: "Datos de tu negocio", body: "Clientes recurrentes, sellos por día, recompensas canjeadas y actividad de cada empleado." },
];

export default function Landing() {
  return (
    <div className="min-h-dvh bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <nav className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/mis-tarjetas">Mis tarjetas</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/entrar">Entrar</Link>
          </Button>
        </nav>
      </header>
      <main>
        <section className="mx-auto max-w-6xl px-6 pb-16 pt-12 text-center sm:pt-24">
          <p className="mx-auto mb-4 w-fit rounded-full border px-3 py-1 text-xs text-muted-foreground">Fidelización para negocios locales</p>
          <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">
            Tarjetas de sellos digitales que tus clientes sí usan
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg text-muted-foreground">
            “Compra 9 cafés y el décimo es gratis”, ahora en el teléfono de tus clientes. Para cafeterías, barberías, panaderías y más.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <Button asChild size="lg">
              <Link href="/entrar">Acceder al panel</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/mis-tarjetas">Ver mis tarjetas</Link>
            </Button>
          </div>
          <div aria-hidden className="mx-auto mt-14 w-full max-w-sm rounded-2xl bg-zinc-900 p-6 text-left text-white shadow-xl">
            <div className="text-xs uppercase tracking-widest text-zinc-400">Cafetería Central</div>
            <div className="mt-1 text-lg font-semibold">Café gratis</div>
            <div className="mt-5 grid grid-cols-5 gap-2 text-2xl">
              {Array.from({ length: 10 }, (_, i) => (
                <span key={i} className={`grid aspect-square place-items-center rounded-full ${i < 6 ? "bg-amber-400" : "border border-zinc-700"}`}>
                  {i < 6 ? "☕" : ""}
                </span>
              ))}
            </div>
            <div className="mt-4 text-sm text-zinc-300">6 de 10 · Recompensa: café gratis</div>
          </div>
        </section>
        <section className="border-t bg-muted/40">
          <div className="mx-auto grid max-w-6xl gap-6 px-6 py-16 sm:grid-cols-2 lg:grid-cols-4">
            {features.map((f) => (
              <div key={f.title}>
                <h2 className="font-semibold">{f.title}</h2>
                <p className="mt-2 text-sm text-muted-foreground">{f.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-6xl flex-wrap gap-4 px-6 py-8 text-sm text-muted-foreground">
        <span>© {new Date().getFullYear()} SelloClub</span>
        <Link href="/legal/terminos" className="hover:underline">Términos</Link>
        <Link href="/legal/privacidad" className="hover:underline">Privacidad</Link>
      </footer>
    </div>
  );
}
