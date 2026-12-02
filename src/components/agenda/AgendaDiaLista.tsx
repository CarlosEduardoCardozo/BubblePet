"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { DateTime } from "luxon";
import { MapPin, PawPrint, Search, Settings2, Truck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { STATUS_COLORS, STATUS_LABELS } from "@/lib/agendamento";
import {
  ROTULO_BUSCA,
  ROTULO_ENTREGA,
  estadoBusca,
  estadoEntrega,
  temBusca,
  temEntrega,
} from "@/lib/leva-traz";
import { agruparPorRota, rotaDoAgendamento, rotaDoCliente, rotasDoDia, type MapaBairros, type Rota } from "@/lib/rotas";
import { toast } from "sonner";
import { atualizarRotaAgendamento } from "@/app/(app)/agenda/actions";
import type { AgendamentoEvent } from "./AgendaView";

const ZONE = "America/Sao_Paulo";
const hora = (iso: string) => DateTime.fromISO(iso).setZone(ZONE).toFormat("HH:mm");

function normalizar(t: string) {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Cartão de um atendimento: nome inteiro, status pela cor da borda. */
function Cartao({
  e,
  mostrarHora,
  mostrarBairro,
  onAbrir,
  seletorRota,
}: {
  e: AgendamentoEvent;
  mostrarHora?: boolean;
  mostrarBairro?: boolean;
  onAbrir: () => void;
  seletorRota?: React.ReactNode;
}) {
  const t = e.transporte;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onAbrir}
      onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && onAbrir()}
      className="flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl border border-l-4 bg-white/70 px-3 py-2 text-left text-sm transition-colors hover:border-primary/50 dark:bg-white/5"
      style={{ borderLeftColor: STATUS_COLORS[e.status] }}
      title={STATUS_LABELS[e.status]}
    >
      <span className="flex items-center gap-1.5">
        {mostrarHora && <span className="text-xs font-semibold text-muted-foreground">{hora(e.inicio)}</span>}
        <span className="truncate font-semibold">{e.petNome}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-primary">
          {e.levaTraz && <Truck size={13} aria-label="Leva e traz" />}
          {e.origemPlano && <PawPrint size={13} aria-label="Plano" />}
        </span>
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {e.tutorNome} · {e.servicoNome}
      </span>
      {mostrarBairro && (e.tutorBairro || e.transporte.enderecoOutro) && (
        <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
          <MapPin size={11} className="shrink-0" /> {e.transporte.enderecoOutro ?? e.tutorBairro}
        </span>
      )}
      {e.levaTraz && (
        <span className="flex flex-wrap gap-1 text-[11px] font-medium">
          {temBusca(e.levaTraz) && (
            <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-primary">Busca: {ROTULO_BUSCA[estadoBusca(t)]}</span>
          )}
          {temEntrega(e.levaTraz) && (
            <span className="rounded-full bg-secondary px-1.5 py-0.5 text-primary">Entrega: {ROTULO_ENTREGA[estadoEntrega(t)]}</span>
          )}
        </span>
      )}
      {seletorRota && (
        <div onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()} className="pt-1">
          {seletorRota}
        </div>
      )}
    </div>
  );
}

/** Troca a rota de um atendimento ali mesmo (rotas do dia + "rota do cliente"). */
function SeletorRota({
  e,
  rotasDia,
  rotaCliente,
  onAtualizado,
}: {
  e: AgendamentoEvent;
  rotasDia: Rota[];
  rotaCliente: Rota;
  onAtualizado: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const atual = e.rotaId ?? "auto";
  return (
    <select
      value={atual}
      disabled={isPending}
      aria-label={`Rota do ${e.petNome}`}
      onChange={(ev) => {
        const v = ev.target.value;
        startTransition(async () => {
          const r = await atualizarRotaAgendamento(e.id, v === "auto" ? null : v);
          if ("error" in r) toast.error(r.error);
          else onAtualizado();
        });
      }}
      className="h-7 w-full rounded-lg border border-border bg-white px-2 text-xs dark:bg-white/5"
    >
      <option value="auto">Rota do cliente ({rotaCliente.nome})</option>
      {rotasDia.map((r) => (
        <option key={r.id} value={r.id}>
          {r.nome}
        </option>
      ))}
    </select>
  );
}

/**
 * Dia da agenda em lista: por horário (cartões em grade, nome inteiro) ou
 * por rota do leva e traz. Para dias cheios, onde o calendário vira colunas
 * fininhas.
 */
export function AgendaDiaLista({
  modo,
  eventos,
  rotas,
  mapa,
  podeConfigurarRotas,
  onAbrir,
  onAtualizado,
}: {
  modo: "lista" | "rotas";
  eventos: AgendamentoEvent[];
  rotas: Rota[];
  mapa: MapaBairros;
  podeConfigurarRotas: boolean;
  onAbrir: (id: string) => void;
  onAtualizado: () => void;
}) {
  const [busca, setBusca] = useState("");

  const filtrados = useMemo(() => {
    const termo = normalizar(busca.trim());
    const lista = [...eventos].sort((a, b) => a.inicio.localeCompare(b.inicio) || a.petNome.localeCompare(b.petNome));
    if (!termo) return lista;
    return lista.filter((e) => normalizar(`${e.petNome} ${e.tutorNome} ${e.tutorBairro ?? ""} ${e.servicoNome}`).includes(termo));
  }, [eventos, busca]);

  const porHora = useMemo(() => {
    const grupos = new Map<string, AgendamentoEvent[]>();
    for (const e of filtrados) {
      const h = hora(e.inicio);
      grupos.set(h, [...(grupos.get(h) ?? []), e]);
    }
    return [...grupos.entries()];
  }, [filtrados]);

  const comLevaTraz = filtrados.filter((e) => e.levaTraz);
  const semLevaTraz = filtrados.filter((e) => !e.levaTraz);
  const clienteDe = (e: AgendamentoEvent) => ({ bairro: e.tutorBairro, cidade: e.tutorCidade, rota_id: e.tutorRotaId });
  const porRota = agruparPorRota(comLevaTraz, (e) => rotaDoAgendamento(e.rotaId, clienteDe(e), rotas, mapa));
  // Rotas que saem nesse dia da semana (as outras não aparecem no seletor).
  const diaSemana = eventos[0] ? DateTime.fromISO(eventos[0].inicio).setZone(ZONE).weekday : DateTime.now().setZone(ZONE).weekday;
  const rotasDia = rotasDoDia(rotas, diaSemana);
  const opcoesDe = (e: AgendamentoEvent) =>
    e.rotaId && !rotasDia.some((r) => r.id === e.rotaId) ? [...rotasDia, ...rotas.filter((r) => r.id === e.rotaId)] : rotasDia;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-sm">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pet, tutor ou bairro" className="pl-9" />
        </div>
        <span className="text-sm text-muted-foreground">
          {filtrados.length} atendimento{filtrados.length === 1 ? "" : "s"}
          {modo === "rotas" ? ` · ${comLevaTraz.length} no leva e traz` : ""}
        </span>
        {modo === "rotas" && podeConfigurarRotas && (
          <Link href="/motorista/rotas" className="ml-auto flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            <Settings2 size={14} /> Configurar rotas
          </Link>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {filtrados.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{busca ? "Nada encontrado com essa busca." : "Nenhum atendimento neste dia."}</p>
        ) : modo === "lista" ? (
          <div className="flex flex-col gap-4">
            {porHora.map(([h, itens]) => (
              <section key={h} className="flex flex-col gap-2">
                <h3 className="sticky top-0 z-10 flex items-center gap-2 bg-background/80 py-1 text-sm font-bold backdrop-blur">
                  {h}
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{itens.length}</span>
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                  {itens.map((e) => (
                    <Cartao key={e.id} e={e} onAbrir={() => onAbrir(e.id)} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {rotas.length === 0 && comLevaTraz.length > 0 && (
              <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning-foreground">
                Ainda não há rotas. {podeConfigurarRotas ? "Crie as rotas e ligue os bairros em Configurar rotas." : "Peça ao dono para criar as rotas."}
              </p>
            )}
            {porRota.map(({ rota, itens }) => {
              const buscas = itens.filter((e) => temBusca(e.levaTraz)).length;
              const entregas = itens.filter((e) => temEntrega(e.levaTraz)).length;
              return (
                <section key={rota.id} className="flex flex-col gap-2">
                  <h3 className="sticky top-0 z-10 flex items-center gap-2 bg-background/80 py-1 text-sm font-bold backdrop-blur">
                    <span className="size-3 rounded-full" style={{ backgroundColor: rota.cor }} />
                    {rota.nome}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{itens.length}</span>
                    <span className="text-xs font-medium text-muted-foreground">
                      {buscas} busca{buscas === 1 ? "" : "s"} · {entregas} entrega{entregas === 1 ? "" : "s"}
                    </span>
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                    {itens.map((e) => (
                      <Cartao
                        key={e.id}
                        e={e}
                        mostrarHora
                        mostrarBairro
                        onAbrir={() => onAbrir(e.id)}
                        seletorRota={
                          rotas.length > 0 ? (
                            <SeletorRota
                              e={e}
                              rotasDia={opcoesDe(e)}
                              rotaCliente={rotaDoCliente(clienteDe(e), rotas, mapa)}
                              onAtualizado={onAtualizado}
                            />
                          ) : null
                        }
                      />
                    ))}
                  </div>
                </section>
              );
            })}
            {semLevaTraz.length > 0 && (
              <details className="rounded-xl border border-border px-3 py-2">
                <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">
                  Sem leva e traz ({semLevaTraz.length})
                </summary>
                <div className={cn("mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4")}>
                  {semLevaTraz.map((e) => (
                    <Cartao key={e.id} e={e} mostrarHora onAbrir={() => onAbrir(e.id)} />
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
