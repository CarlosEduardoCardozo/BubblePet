"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormSelect } from "@/components/shared/FormSelect";
import { atualizarLevaTraz } from "@/app/(app)/agenda/actions";
import {
  OPCOES_LEVA_TRAZ,
  ROTULO_BUSCA,
  ROTULO_ENTREGA,
  estadoBusca,
  estadoEntrega,
  rotuloChecklist,
  temBusca,
  temEntrega,
  type LevaTraz,
  type Transporte,
} from "@/lib/leva-traz";

const ZONE = "America/Sao_Paulo";
const hora = (iso: string | null) => (iso ? DateTime.fromISO(iso).setZone(ZONE).toFormat("HH:mm") : "");

/** Leva e traz no detalhe do agendamento: o que o motorista faz e por onde ele já passou. */
export function LevaTrazBloco({
  agendamentoId,
  levaTraz,
  transporte: t,
  totalFotos,
  onAtualizado,
}: {
  agendamentoId: string;
  levaTraz: LevaTraz | null;
  transporte: Transporte;
  totalFotos: number;
  onAtualizado: () => void;
}) {
  const [modo, setModo] = useState(levaTraz ?? "nao");
  const [enderecoOutro, setEnderecoOutro] = useState(t.enderecoOutro ?? "");
  const [mostrarEndereco, setMostrarEndereco] = useState(!!t.enderecoOutro);
  const [isPending, startTransition] = useTransition();
  const alterado = modo !== (levaTraz ?? "nao") || enderecoOutro.trim() !== (t.enderecoOutro ?? "");
  const atual = modo === "nao" ? null : (modo as LevaTraz);

  function salvar() {
    startTransition(async () => {
      const r = await atualizarLevaTraz(agendamentoId, modo, enderecoOutro);
      if ("error" in r) toast.error(r.error);
      else {
        toast.success("Leva e traz atualizado.");
        onAtualizado();
      }
    });
  }

  const passosBusca = [
    t.buscaSaiuEm && `saiu ${hora(t.buscaSaiuEm)}`,
    t.buscadoEm && `buscado ${hora(t.buscadoEm)}`,
    t.noPetshopEm && `no petshop ${hora(t.noPetshopEm)}`,
    t.buscaFalhouEm && `não buscado ${hora(t.buscaFalhouEm)}`,
  ].filter(Boolean);
  const passosEntrega = [
    t.entregaSaiuEm && `saiu ${hora(t.entregaSaiuEm)}`,
    t.entregueEm && `entregue ${hora(t.entregueEm)}`,
    t.entregaFalhouEm && `não entregue ${hora(t.entregaFalhouEm)}`,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium">
          <Truck size={15} className="text-primary" /> Leva e traz
        </span>
        {atual && (
          <Link href="/motorista" className="text-xs font-medium text-primary hover:underline">
            Tela do motorista
          </Link>
        )}
      </div>
      <FormSelect
        value={modo}
        onValueChange={setModo}
        options={OPCOES_LEVA_TRAZ.map((o) => ({ value: o.valor || "nao", label: o.label }))}
      />
      {atual &&
        (mostrarEndereco ? (
          <Input
            value={enderecoOutro}
            onChange={(e) => setEnderecoOutro(e.target.value)}
            maxLength={300}
            placeholder="Outro endereço só neste dia (rua, número, bairro)"
          />
        ) : (
          <button
            type="button"
            onClick={() => setMostrarEndereco(true)}
            className="self-start text-xs font-medium text-primary hover:underline"
          >
            Buscar ou entregar em outro endereço neste dia
          </button>
        ))}
      {alterado && (
        <Button size="sm" onClick={salvar} disabled={isPending} className="self-end">
          {isPending ? "Salvando..." : "Salvar"}
        </Button>
      )}

      {atual && !alterado && (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {temBusca(atual) && (
            <span>
              <span className="font-medium text-foreground">Busca:</span> {ROTULO_BUSCA[estadoBusca(t)]}
              {passosBusca.length > 0 && ` (${passosBusca.join(", ")})`}
            </span>
          )}
          {temBusca(atual) && t.buscaChecklist.length > 0 && (
            <span>Veio com: {t.buscaChecklist.map(rotuloChecklist).join(", ")}</span>
          )}
          {t.buscaObservacao && <span>Obs. da busca: {t.buscaObservacao}</span>}
          {temEntrega(atual) && (
            <span>
              <span className="font-medium text-foreground">Entrega:</span> {ROTULO_ENTREGA[estadoEntrega(t)]}
              {passosEntrega.length > 0 && ` (${passosEntrega.join(", ")})`}
            </span>
          )}
          {t.recebidoPor && <span>Recebido por: {t.recebidoPor}</span>}
          {t.entregaObservacao && <span>Obs. da entrega: {t.entregaObservacao}</span>}
          {totalFotos > 0 && <span>{totalFotos} foto(s) do motorista na tela do leva e traz.</span>}
        </div>
      )}
    </div>
  );
}
