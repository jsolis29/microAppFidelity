import Link from "next/link";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="type-title flex min-h-11 items-center gap-2 text-xl text-foreground">
      {/* Marca: un sello de tinta con la S, girado como en la tarjeta. */}
      <span aria-hidden className="grid size-8 -rotate-6 place-items-center rounded-full border-[2.5px] border-brass text-base text-brass">
        <span className="grid size-[22px] place-items-center rounded-full border border-brass">S</span>
      </span>
      SelloClub
    </Link>
  );
}
