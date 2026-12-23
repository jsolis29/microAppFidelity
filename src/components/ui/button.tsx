import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        // Carbón: acción principal.
        default: "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-hover",
        // Latón oscuro (blanco encima: 5.7:1): la acción estrella de una pantalla (p. ej. Escanear).
        accent: "bg-accent text-accent-foreground hover:bg-brass-hover active:bg-brass-hover",
        outline: "border border-border bg-surface text-foreground hover:border-input hover:bg-muted",
        ghost: "text-foreground hover:bg-muted",
        danger: "bg-danger text-white hover:bg-danger/90",
        link: "text-foreground underline-offset-4 hover:underline px-0",
      },
      size: {
        default: "h-11 px-4",
        // Compacto para filas densas: 40px en pantallas táctiles y 32px con ratón; en ambos casos la zona
        // táctil llega a 44px con un pseudo-elemento.
        sm: "relative h-10 px-3 text-sm after:absolute after:inset-x-0 after:-inset-y-0.5 pointer-fine:h-8 pointer-fine:text-xs pointer-fine:after:-inset-y-1.5",
        lg: "h-12 px-6 text-base",
        xl: "h-16 px-8 text-lg",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
