import Link from "next/link";
import { cn } from "@/lib/utils";

/** Abas da área fiscal: notas que o petshop emite e notas que recebe. */
export function FiscalAbas({ atual }: { atual: "emitidas" | "entradas" }) {
  const abas = [
    { id: "emitidas", href: "/fiscal", rotulo: "Emitidas" },
    { id: "entradas", href: "/fiscal/entradas", rotulo: "Entrada (fornecedores)" },
  ] as const;
  return (
    <nav className="flex gap-1 rounded-xl bg-muted/60 p-1 text-sm font-medium sm:w-fit">
      {abas.map((a) => (
        <Link
          key={a.id}
          href={a.href}
          className={cn(
            "flex-1 rounded-lg px-4 py-1.5 text-center transition-colors sm:flex-none",
            atual === a.id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {a.rotulo}
        </Link>
      ))}
    </nav>
  );
}
