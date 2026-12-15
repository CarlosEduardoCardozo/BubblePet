"use client";

import { PanelLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useMenuPreferencias } from "@/components/layout/MenuPreferencias";
import type { MenuPreferencias } from "@/components/layout/menu-preferencias";

const OPCOES: { chave: keyof MenuPreferencias; titulo: string; descricao: string }[] = [
  {
    chave: "fixo",
    titulo: "Menu sempre aberto",
    descricao: "No computador, mostra os nomes o tempo todo em vez de só os ícones.",
  },
  {
    chave: "gruposAbertos",
    titulo: "Áreas sempre abertas",
    descricao: "Clientes, Financeiro e Catálogo mostram todas as telas, sem abrir e fechar.",
  },
];

/** Jeito do menu lateral: vale só para este navegador. */
export function MenuLateralCard() {
  const { preferencias, mudar } = useMenuPreferencias();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PanelLeft size={18} className="text-primary" />
          Menu lateral
        </CardTitle>
        <CardDescription>Vale só para este navegador.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {OPCOES.map(({ chave, titulo, descricao }) => {
          const ligado = preferencias[chave];
          return (
            <label key={chave} className="flex cursor-pointer items-start gap-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-medium">{titulo}</span>
                <span className="text-xs text-muted-foreground">{descricao}</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={ligado}
                aria-label={titulo}
                onClick={() => mudar({ [chave]: !ligado })}
                className={cn(
                  "relative mt-0.5 h-6 w-10 shrink-0 rounded-full transition-colors duration-200",
                  ligado ? "bg-primary" : "bg-muted-foreground/25"
                )}
              >
                <span
                  className={cn(
                    "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform duration-200",
                    ligado && "translate-x-4"
                  )}
                />
              </button>
            </label>
          );
        })}
      </CardContent>
    </Card>
  );
}

