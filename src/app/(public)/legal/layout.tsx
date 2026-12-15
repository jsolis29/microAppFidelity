import { Logo } from "@/components/brand/logo";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <Logo />
      <article className="mt-8 space-y-4 text-[0.95rem] leading-relaxed [&_h1]:type-display [&_h1]:text-[2.125rem] [&_h2]:type-title [&_h2]:mt-8 [&_h2]:text-xl">
        {children}
      </article>
    </div>
  );
}
