import { Logo } from "@/components/brand/logo";

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-md items-center justify-between px-4 py-4">
        <Logo href="/mis-tarjetas" />
      </header>
      <main className="mx-auto max-w-md px-4 pb-12">{children}</main>
    </div>
  );
}
