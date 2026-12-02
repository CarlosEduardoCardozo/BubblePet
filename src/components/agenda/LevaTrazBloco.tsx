"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormSelect } from "@/components/shared/FormSelect";
import { atualizarLevaTraz, atualizarRotaAgendamento } from "@/app/(app)/agenda/actions";
import { rotasDoDia, type Rota } from "@/lib/rotas";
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
  rotas = [],
  rotaId = null,
  rotaCliente = null,
  diaSemana,
  emSerie = false,
}: {
  agendamentoId: string;
  levaTraz: LevaTraz | null;
  transporte: Transporte;
  totalFotos: number;
  onAtualizado: () => void;
  rotas?: Rota[];
  rotaId?: string | null;
  rotaCliente?: Rota | null;
  diaSemana?: number;
  emSerie?: boolean;
}) {
  const [salvandoRota, startRota] = useTransition();
  const [naSerie, setNaSerie] = useState(true);
  const rotasDia = diaSemana ? rotasDoDia(rotas, diaSemana) : rotas;
  const opcoesRota = rotaId && !rotasDia.some((r) => r.id === rotaId) ? [...rotasDia, ...rotas.filter((r) => r.id === rotaId)] : rotasDia;
  function trocarRota(v: string) {
    startRota(async () => {
      const r = await atualizarRotaAgendamento(agendamentoId, v === "auto" ? null : v, { serie: emSerie && naSerie });
      if ("error" in r) toast.error(r.error);
      else {
        toast.success(emSerie && naSerie ? "Rota atualizada neste e nos próximos atendimentos da série." : "Rota do atendimento atualizada.");
        onAtualizado();
      }
    });
  }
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
      {atual && !alterado && rotas.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Rota</span>
          <FormSelect
            value={rotaId ?? "auto"}
            onValueChange={trocarRota}
            disabled={salvandoRota}
            options={[
              { value: "auto", label: `Rota do cliente (${rotaCliente?.nome ?? "sem rota"})` },
              ...opcoesRota.map((r) => ({ value: r.id, label: r.nome })),
            ]}
          />
          {emSerie && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={naSerie} onChange={(e) => setNaSerie(e.target.checked)} className="size-3.5 accent-primary" />
              Aplicar também às próximas datas da série
            </label>
          )}
        </div>
      )}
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
