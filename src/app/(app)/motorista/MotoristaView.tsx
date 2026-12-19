"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Home,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  PawPrint,
  Phone,
  Search,
  ShoppingBag,
  Truck,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alternar } from "@/components/shared/Alternar";
import { EmptyState } from "@/components/shared/EmptyState";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { prepararArquivo } from "@/lib/midia-cliente";
import { BALDE_REGISTROS, LIMITE_MIDIA_BYTES } from "@/lib/chegada";
import { formatPhoneBR } from "@/lib/phone";
import { ETAPA_LABEL, type Etapa } from "@/lib/painel-dia";
import { PORTES } from "@/lib/servico-preco";
import {
  CHECKLIST_BUSCA,
  ROTULO_BUSCA,
  ROTULO_ENTREGA,
  enderecoParaMapa,
  estadoBusca,
  estadoEntrega,
  linkGoogleMaps,
  linkWaze,
  rotuloChecklist,
  temBusca,
  temEntrega,
  type AvisoLevaTraz,
  type EnderecoTutor,
  type LevaTraz,
  type Transporte,
} from "@/lib/leva-traz";
import { SEM_ROTA, agruparPorRota, type Rota } from "@/lib/rotas";
import { formatCentavos } from "@/lib/currency";
import type { Adicional } from "@/lib/adicionais";
import { passagemFeita, type ViagemTela } from "@/lib/rota-mapa";
import { CompartilharLocalizacao } from "./mapa/CompartilharLocalizacao";
import { PainelRota, type PontasRota } from "./mapa/PainelRota";
import { AdicionarParada, type PetParaParada } from "./AdicionarParada";
import { VendaDialog, VendaEditor, itensDaVenda, linhasDaVenda, vendaIgual, type LinhaVenda, type ServicoVenda } from "./VendaDialog";
import {
  desfazerPasso,
  passoBusca,
  passoEntrega,
  registrarMidiaMotorista,
  removerMidiaMotorista,
  salvarVendaMotorista,
  type ResultadoPasso,
} from "./actions";

const ZONE = "America/Sao_Paulo";

export type MidiaMotorista = { id: string; caminho: string; tipo: "foto" | "video"; momento: "busca" | "entrega" };

export type ParadaMotorista = {
  id: string;
  inicio: string;
  status: string;
  etapa: Etapa | null;
  levaTraz: LevaTraz;
  servicoNome: string;
  observacaoAgendamento: string | null;
  /** Vendido a mais no atendimento (inclusive pelo motorista). */
  adicionais: Adicional[];
  /** Motivo de não poder mais vender por aqui (já cobrado/recebido). */
  vendaBloqueada: string | null;
  pet: {
    nome: string;
    especie: string | null;
    raca: string | null;
    porte: string | null;
    observacoes: string | null;
    avisos: AvisoLevaTraz[];
  };
  tutor: { nome: string; telefone: string; observacoes: string | null; endereco: EnderecoTutor };
  transporte: Transporte;
  midias: MidiaMotorista[];
  rota: Rota;
};

type Lado = "busca" | "entrega";

/** Passo que abre a janela de confirmação. */
type Pedido =
  | { lado: "busca"; passo: "saiu" | "buscado" | "falhou"; parada: ParadaMotorista }
  | { lado: "entrega"; passo: "saiu" | "entregue" | "falhou"; parada: ParadaMotorista };

const AVISO_DO_PASSO: Record<string, AvisoLevaTraz | null> = {
  "busca:saiu": "a_caminho",
  "busca:buscado": "buscado",
  "entrega:saiu": "saiu_entrega",
  "entrega:entregue": "entregue",
};

function hora(iso: string | null): string {
  return iso ? DateTime.fromISO(iso).setZone(ZONE).toFormat("HH:mm") : "";
}

function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0] ?? nome;
}

function linkWhatsapp(telefone: string): string {
  return `https://wa.me/${telefone.replace(/\D/g, "")}`;
}

function mensagemDoAviso(r: Extract<ResultadoPasso, { success: true }>, pet: string): string | null {
  if (r.erroAviso) return `O aviso para o tutor do ${pet} não saiu: ${r.erroAviso}`;
  if (r.aviso === "enviado") return "Tutor avisado no WhatsApp.";
  if (r.aviso === "whatsapp_off") return "WhatsApp desconectado: o tutor não foi avisado.";
  return null;
}

export function MotoristaView({
  paradas,
  petshopId,
  dia,
  ehHoje,
  dataLonga,
  whatsappConectado,
  temRotas = false,
  podeConfigurarRotas = false,
  rotas = [],
  petsParaParada = [],
  servicos = [],
  viagens = [],
  usuarioId,
  pontasRota,
}: {
  viagens?: ViagemTela[];
  usuarioId: string;
  pontasRota: PontasRota;
  paradas: ParadaMotorista[];
  petshopId: string;
  dia: string;
  ehHoje: boolean;
  dataLonga: string;
  whatsappConectado: boolean;
  temRotas?: boolean;
  podeConfigurarRotas?: boolean;
  rotas?: Rota[];
  petsParaParada?: PetParaParada[];
  servicos?: ServicoVenda[];
}) {
  const router = useRouter();
  const [lado, setLado] = useState<Lado>("busca");
  const [busca, setBusca] = useState("");
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [rotaAberta, setRotaAberta] = useState<string | null>(null);
  const [vendendo, setVendendo] = useState<ParadaMotorista | null>(null);

  // A recepção muda as etapas (banho, pronto...): a lista se atualiza sozinha.
  useEffect(() => {
    const id = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(id);
  }, [router]);

  const buscas = paradas.filter((p) => temBusca(p.levaTraz));
  const entregas = paradas
    .filter((p) => temEntrega(p.levaTraz))
    // Quem já está pronto sobe para o topo.
    .sort((a, b) => Number(b.etapa === "pronto") - Number(a.etapa === "pronto") || a.inicio.localeCompare(b.inicio));

  const termo = busca
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  const bateBusca = (p: ParadaMotorista) =>
    !termo ||
    `${p.pet.nome} ${p.tutor.nome} ${p.tutor.endereco.bairro ?? ""} ${p.tutor.endereco.endereco ?? ""} ${p.rota.nome}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .includes(termo);
  const concluido = (p: ParadaMotorista) =>
    lado === "busca"
      ? ["no_petshop", "falhou"].includes(estadoBusca(p.transporte, p.etapa))
      : ["entregue", "falhou"].includes(estadoEntrega(p.transporte));
  const doLado = lado === "busca" ? buscas : entregas;

  // Com rotas: primeiro os cartões de rota (quantos faltam em cada); tocar
  // abre a lista daquela rota. Buscando, mostra tudo que bate, por rota.
  const slots = temRotas
    ? agruparPorRota(doLado, (p) => p.rota).map(({ rota, itens }) => ({
        rota,
        total: itens.length,
        faltam: itens.filter((p) => !concluido(p)).length,
      }))
    : [];
  const rotaAtual = !termo && rotaAberta ? (slots.find((x) => x.rota.id === rotaAberta)?.rota ?? paradas.find((p) => p.rota.id === rotaAberta)?.rota ?? null) : null;
  const mostrarSlots = temRotas && !termo && !rotaAberta;
  const lista = doLado.filter(bateBusca).filter((p) => !rotaAtual || p.rota.id === rotaAtual.id);

  // Rota no mapa: existe por rota aberta (ou uma só, para quem não usa rotas).
  const comMapa = !termo && (!temRotas || !!rotaAtual);
  const rotaIdMapa = rotaAtual && rotaAtual.id !== SEM_ROTA.id ? rotaAtual.id : null;
  const viagem = comMapa ? (viagens.find((v) => v.lado === lado && v.rota_id === rotaIdMapa) ?? null) : null;
  const viagemAberta = viagem && !viagem.finalizada_em ? viagem : null;
  const ordemNaRota = new Map(viagemAberta?.paradas.flatMap((p, i) => p.agendamento_ids.map((id) => [id, { i, previsao: p.previsao }] as const)));
  const posicaoNaLista = (p: ParadaMotorista) => ordemNaRota.get(p.id)?.i ?? Number.MAX_SAFE_INTEGER;
  const abertos = lista.filter((p) => !concluido(p)).sort((a, b) => posicaoNaLista(a) - posicaoNaLista(b));
  // A posição sai do celular de quem iniciou, mesmo olhando outra rota.
  const minhaViagem = ehHoje
    ? viagens.find((v) => v.motorista_id === usuarioId && v.iniciada_em && !v.finalizada_em && v.paradas.some((p) => !p.feita))
    : undefined;
  const feitos = lista.filter(concluido);

  const diaDt = DateTime.fromISO(dia, { zone: ZONE });
  const titulo = dataLonga.charAt(0).toUpperCase() + dataLonga.slice(1);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h1 className="text-3xl font-extrabold tracking-tight">Leva e traz</h1>
          <span className="rounded-full bg-sun px-2 py-0.5 text-xs font-bold">beta</span>
        </div>
        <div className="flex items-center gap-1 text-[15px] font-medium text-muted-foreground">
          <Link
            href={`/motorista?dia=${diaDt.minus({ days: 1 }).toISODate()}`}
            className="rounded-full p-1 hover:bg-muted"
            aria-label="Dia anterior"
          >
            <ChevronLeft size={18} />
          </Link>
          <span>{ehHoje ? `Hoje, ${titulo.split(",")[1]?.trim() ?? titulo}` : titulo}</span>
          <Link
            href={`/motorista?dia=${diaDt.plus({ days: 1 }).toISODate()}`}
            className="rounded-full p-1 hover:bg-muted"
            aria-label="Próximo dia"
          >
            <ChevronRight size={18} />
          </Link>
          {!ehHoje && (
            <Link href="/motorista" className="ml-1 text-sm text-primary underline">
              voltar para hoje
            </Link>
          )}
        </div>
      </div>

      {!whatsappConectado && (
        <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
          O WhatsApp do petshop está desconectado: os avisos para o tutor não saem.
        </p>
      )}

      {minhaViagem && <CompartilharLocalizacao key={minhaViagem.id} viagemId={minhaViagem.id} />}

      <div className="grid grid-cols-2 gap-2">
        {(["busca", "entrega"] as const).map((l) => {
          const total = l === "busca" ? buscas : entregas;
          const faltam = total.filter((p) =>
            l === "busca"
              ? !["no_petshop", "falhou"].includes(estadoBusca(p.transporte, p.etapa))
              : !["entregue", "falhou"].includes(estadoEntrega(p.transporte))
          ).length;
          return (
            <button
              key={l}
              type="button"
              onClick={() => setLado(l)}
              className={cn(
                "flex items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-semibold",
                lado === l ? "bg-brand" : "glass text-muted-foreground"
              )}
            >
              {l === "busca" ? <Truck size={16} /> : <Home size={16} />}
              {l === "busca" ? "Buscar" : "Entregar"}
              <span className={cn("rounded-full px-2 py-0.5 text-xs", lado === l ? "bg-white/25" : "bg-muted")}>
                {faltam}/{total.length}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar pet, tutor, bairro ou rota" className="pl-9" />
        </div>
        <AdicionarParada dia={dia} pets={petsParaParada} servicos={servicos} rotas={rotas} />
        {podeConfigurarRotas && (
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/motorista/rotas" />}>
            <MapPin size={14} /> Rotas
          </Button>
        )}
      </div>

      {mostrarSlots ? (
        slots.length === 0 ? (
          <EmptyState
            icon={Truck}
            title={lado === "busca" ? "Nenhum pet para buscar" : "Nenhum pet para entregar"}
            description="Aparecem aqui os agendamentos do dia marcados com leva e traz na agenda."
          />
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {slots.map(({ rota, total, faltam }) => (
              <button
                key={rota.id}
                type="button"
                onClick={() => setRotaAberta(rota.id)}
                className={cn(
                  "glass relative flex flex-col gap-2 overflow-hidden rounded-card p-4 text-left transition-transform active:scale-[0.98]",
                  faltam === 0 && "opacity-70"
                )}
              >
                <span className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: rota.cor }} />
                <span className="flex items-center gap-2 text-sm font-bold leading-tight">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: rota.cor }} />
                  <span className="line-clamp-2">{rota.nome}</span>
                </span>
                {faltam > 0 ? (
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-extrabold tracking-tight">{faltam}</span>
                    <span className="text-sm text-muted-foreground">
                      {lado === "busca" ? `falta${faltam === 1 ? "" : "m"} buscar` : `falta${faltam === 1 ? "" : "m"} entregar`}
                    </span>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 py-1.5 text-sm font-semibold text-primary">
                    <Check size={16} /> Tudo {lado === "busca" ? "buscado" : "entregue"}
                  </span>
                )}
                <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${total ? ((total - faltam) / total) * 100 : 0}%`, backgroundColor: rota.cor }}
                  />
                </span>
                <span className="text-xs text-muted-foreground">
                  {total - faltam} de {total} feito{total === 1 ? "" : "s"}
                </span>
              </button>
            ))}
          </div>
        )
      ) : (
      <>
      {rotaAtual && (
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setRotaAberta(null)}>
            <ChevronLeft size={16} /> Rotas
          </Button>
          <span className="flex min-w-0 items-center gap-2 text-sm font-bold">
            <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: rotaAtual.cor }} />
            <span className="truncate">{rotaAtual.nome}</span>
          </span>
          <span className="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
            faltam {lista.filter((p) => !concluido(p)).length}/{lista.length}
          </span>
        </div>
      )}
      {comMapa && (
        <PainelRota
          key={`${lado}-${rotaIdMapa}`}
          viagem={viagem}
          carro={
            viagem?.iniciada_em && viagem.posicao_lat != null && viagem.posicao_lng != null
              ? { lat: viagem.posicao_lat, lng: viagem.posicao_lng }
              : null
          }
          pendentes={abertos.map((p) => ({
            id: p.id,
            nome: p.pet.nome,
            tutor: p.tutor.nome,
            endereco: enderecoParaMapa(p.tutor.endereco, p.transporte.enderecoOutro),
            pronto: p.etapa === "pronto",
          }))}
          dia={dia}
          lado={lado}
          rotaId={rotaIdMapa}
          ehHoje={ehHoje}
          pontas={pontasRota}
          feitos={lista
            .filter((p) => passagemFeita(p.transporte, p.etapa, lado).feita)
            .map((p) => ({
              id: p.id,
              nome: p.pet.nome,
              falhou: (lado === "busca" ? estadoBusca(p.transporte, p.etapa) : estadoEntrega(p.transporte)) === "falhou",
            }))}
          baixaDoPet={(id) => {
            const p = abertos.find((x) => x.id === id);
            return p && <BaixaDaVez parada={p} lado={lado} onPedir={setPedido} />;
          }}
        />
      )}
      {lista.length === 0 && busca ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Nenhum pet com essa busca.</p>
      ) : lista.length === 0 ? (
        <EmptyState
          icon={Truck}
          title={lado === "busca" ? "Nenhum pet para buscar" : "Nenhum pet para entregar"}
          description={
            rotaAtual
              ? `Nenhum pet desta rota para ${lado === "busca" ? "buscar" : "entregar"} hoje.`
              : "Aparecem aqui os agendamentos do dia marcados com leva e traz na agenda."
          }
        />
      ) : (
        <>
          {temRotas && !rotaAtual
            ? agruparPorRota(abertos, (p) => p.rota).map(({ rota, itens }) => (
                <section key={rota.id} className="flex flex-col gap-3">
                  <h2 className="flex items-center gap-2 px-1 text-sm font-bold">
                    <span className="size-3 rounded-full" style={{ backgroundColor: rota.cor }} />
                    {rota.nome}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{itens.length}</span>
                  </h2>
                  {itens.map((p, i) => (
                    <ParadaCard
                      key={`${lado}-${p.id}`}
                      ordem={i + 1}
                      parada={p}
                      lado={lado}
                      onPedir={setPedido}
                      onVender={setVendendo}
                      onAtualizado={() => router.refresh()}
                    />
                  ))}
                </section>
              ))
            : abertos.map((p, i) => (
                <ParadaCard
                  key={`${lado}-${p.id}`}
                  previsao={ordemNaRota.get(p.id)?.previsao}
                  ordem={i + 1}
                  parada={p}
                  lado={lado}
                  onPedir={setPedido}
                  onVender={setVendendo}
                  onAtualizado={() => router.refresh()}
                />
              ))}
          {abertos.length === 0 && (
            <p className="glass rounded-card px-4 py-3 text-center text-sm font-medium">
              {rotaAtual
                ? lado === "busca"
                  ? "Todas as buscas desta rota feitas. 🐾"
                  : "Todas as entregas desta rota feitas. 🐾"
                : lado === "busca"
                  ? "Todas as buscas do dia feitas. 🐾"
                  : "Todas as entregas do dia feitas. 🐾"}
            </p>
          )}
          {feitos.length > 0 && (
            <div className="flex flex-col gap-3">
              <h2 className="px-1 text-sm font-bold text-muted-foreground">Feitos ({feitos.length})</h2>
              {feitos.map((p) => (
                <ParadaCard
                  key={`${lado}-${p.id}`}
                  parada={p}
                  lado={lado}
                  onPedir={setPedido}
                  onVender={setVendendo}
                  onAtualizado={() => router.refresh()}
                  compacto
                />
              ))}
            </div>
          )}
        </>
      )}
      </>
      )}

      {vendendo && (
        <VendaDialog
          key={vendendo.id}
          aberto
          onOpenChange={(a) => !a && setVendendo(null)}
          agendamentoId={vendendo.id}
          petNome={vendendo.pet.nome}
          petPorte={vendendo.pet.porte}
          tutorNome={vendendo.tutor.nome}
          adicionais={vendendo.adicionais}
          servicos={servicos}
          servicoPrincipal={vendendo.servicoNome}
          onSalvo={() => router.refresh()}
        />
      )}

      <PassoDialog
        pedido={pedido}
        petshopId={petshopId}
        whatsappConectado={whatsappConectado}
        servicos={servicos}
        onClose={() => setPedido(null)}
        onFeito={() => {
          setPedido(null);
          router.refresh();
        }}
      />
    </div>
  );
}

/** Baixa do pet da vez, junto do botão de navegar: sem procurar na lista. */
function BaixaDaVez({ parada, lado, onPedir }: { parada: ParadaMotorista; lado: Lado; onPedir: (pedido: Pedido) => void }) {
  const estado = lado === "busca" ? estadoBusca(parada.transporte, parada.etapa) : estadoEntrega(parada.transporte);
  if (!["pendente", "a_caminho", "saiu"].includes(estado)) return null;
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="lg"
        variant="outline"
        className="h-auto min-h-11 whitespace-normal py-2"
        onClick={() => onPedir(lado === "busca" ? { lado, passo: "buscado", parada } : { lado, passo: "entregue", parada })}
      >
        <Check size={16} className="shrink-0" />
        <span>
          {lado === "busca" ? "Já peguei" : "Já entreguei"}: {parada.pet.nome}
          <span className="font-normal text-muted-foreground"> · {primeiroNome(parada.tutor.nome)}</span>
        </span>
      </Button>
      <div className="flex flex-wrap justify-center gap-1">
        {estado === "pendente" && (
          <Button variant="ghost" size="sm" onClick={() => onPedir({ lado, passo: "saiu", parada })}>
            <MessageCircle size={14} /> Avisar que estou indo
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => onPedir({ lado, passo: "falhou", parada })}>
          <X size={14} /> Não consegui
        </Button>
      </div>
    </div>
  );
}

function ParadaCard({
  ordem,
  parada: p,
  lado,
  onPedir,
  onVender,
  onAtualizado,
  compacto = false,
  previsao,
}: {
  /** Hora prevista de chegada, quando a rota está organizada. */
  previsao?: string | null;
  ordem?: number;
  parada: ParadaMotorista;
  lado: Lado;
  onPedir: (pedido: Pedido) => void;
  onVender: (parada: ParadaMotorista) => void;
  onAtualizado: () => void;
  compacto?: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const t = p.transporte;
  const endereco = enderecoParaMapa(p.tutor.endereco, t.enderecoOutro);
  const estado = lado === "busca" ? estadoBusca(t, p.etapa) : estadoEntrega(t);
  const rotulo = lado === "busca" ? ROTULO_BUSCA[estadoBusca(t, p.etapa)] : ROTULO_ENTREGA[estadoEntrega(t)];
  const midias = p.midias.filter((m) => m.momento === lado);
  const porte = PORTES.find((x) => x.valor === p.pet.porte)?.label.toLowerCase() ?? null;
  const detalhesPet = [p.pet.raca, porte].filter(Boolean).join(" · ");

  function chegueiNoPetshop() {
    startTransition(async () => {
      const r = await passoBusca(p.id, "no_petshop", { avisar: false });
      if ("error" in r) toast.error(r.error);
      else toast.success(`${p.pet.nome} entregue no petshop. Já aparece em Hoje como "Chegou".`);
      onAtualizado();
    });
  }

  function desfazer() {
    startTransition(async () => {
      const r = await desfazerPasso(p.id, lado);
      if ("error" in r) toast.error(r.error);
      else toast.success("Passo desfeito.");
      onAtualizado();
    });
  }

  const linhaTempo =
    lado === "busca"
      ? [
          t.buscaSaiuEm && `Saiu ${hora(t.buscaSaiuEm)}`,
          t.buscadoEm && `Buscado ${hora(t.buscadoEm)}`,
          t.noPetshopEm && `No petshop ${hora(t.noPetshopEm)}`,
          t.buscaFalhouEm && `Não buscado ${hora(t.buscaFalhouEm)}`,
        ]
      : [
          t.entregaSaiuEm && `Saiu ${hora(t.entregaSaiuEm)}`,
          t.entregueEm && `Entregue ${hora(t.entregueEm)}`,
          t.entregaFalhouEm && `Não entregue ${hora(t.entregaFalhouEm)}`,
        ];

  return (
    <div className={cn("glass flex flex-col gap-3 rounded-card p-4", compacto && "opacity-80")}>
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-lg font-bold text-primary">
          {ordem ?? <Check size={18} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="text-lg font-bold">{p.pet.nome}</span>
            {detalhesPet && <span className="text-sm text-muted-foreground">{detalhesPet}</span>}
          </div>
          <span className="text-sm text-muted-foreground">
            {hora(p.inicio)} · {p.servicoNome} · {p.tutor.nome}
          </span>
          {previsao && <span className="text-sm font-semibold text-primary">Chegada prevista {hora(previsao)}</span>}
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
            estado === "falhou"
              ? "bg-destructive/10 text-destructive"
              : estado === "pendente"
                ? "bg-muted text-muted-foreground"
                : "bg-primary/10 text-primary"
          )}
        >
          {rotulo}
        </span>
      </div>

      {!compacto && (
        <>
          <div className="flex flex-col gap-1 rounded-xl bg-white/60 px-3 py-2 text-sm dark:bg-white/5">
            {endereco ? (
              <>
                <span className="flex items-start gap-1.5 font-medium">
                  <MapPin size={15} className="mt-0.5 shrink-0 text-primary" />
                  {endereco}
                </span>
                {!t.enderecoOutro && p.tutor.endereco.complemento && (
                  <span className="pl-5 text-muted-foreground">{p.tutor.endereco.complemento}</span>
                )}
                {!t.enderecoOutro && p.tutor.endereco.referencia && (
                  <span className="pl-5 text-muted-foreground">Ref.: {p.tutor.endereco.referencia}</span>
                )}
                {t.enderecoOutro && <span className="pl-5 text-xs text-amber-700">Endereço diferente só neste dia</span>}
              </>
            ) : (
              <span className="flex items-center gap-1.5 text-amber-700">
                <MapPin size={15} /> Sem endereço no cadastro. Ligue para o tutor.
              </span>
            )}
          </div>

          <div className={cn("grid gap-2", endereco ? "grid-cols-4" : "grid-cols-2")}>
            {endereco && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<a href={linkGoogleMaps(endereco)} target="_blank" rel="noreferrer" />}
                >
                  <MapPin size={14} /> Maps
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<a href={linkWaze(endereco)} target="_blank" rel="noreferrer" />}
                >
                  <Navigation size={14} /> Waze
                </Button>
              </>
            )}
            <Button variant="outline" size="sm" disabled={!p.tutor.telefone} nativeButton={false} render={<a href={`tel:${p.tutor.telefone}`} />}>
              <Phone size={14} /> Ligar
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!p.tutor.telefone}
              nativeButton={false}
              render={<a href={linkWhatsapp(p.tutor.telefone)} target="_blank" rel="noreferrer" />}
            >
              <MessageCircle size={14} /> Zap
            </Button>
          </div>

          {(p.pet.observacoes || p.observacaoAgendamento || p.tutor.observacoes) && (
            <div className="flex flex-col gap-0.5 text-sm">
              {p.pet.observacoes && (
                <span>
                  <PawPrint size={13} className="mr-1 inline text-primary" />
                  {p.pet.observacoes}
                </span>
              )}
              {p.observacaoAgendamento && <span>📝 {p.observacaoAgendamento}</span>}
              {p.tutor.observacoes && <span className="text-muted-foreground">Cliente: {p.tutor.observacoes}</span>}
            </div>
          )}

          {lado === "entrega" && t.buscaChecklist.length > 0 && (
            <p className="text-sm">
              <span className="font-medium">Devolver junto:</span> {t.buscaChecklist.map(rotuloChecklist).join(", ")}
            </p>
          )}
          {lado === "entrega" && estado === "pendente" && p.etapa !== "pronto" && p.etapa !== "entregue" && (
            <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
              Ainda no petshop: {p.etapa ? ETAPA_LABEL[p.etapa] : "aguardando atendimento"}. Espere ficar pronto.
            </p>
          )}
          {lado === "entrega" && p.etapa === "pronto" && estado === "pendente" && (
            <p className="rounded-xl bg-primary/10 px-3 py-2 text-sm font-medium text-primary">Pronto para sair! ✨</p>
          )}
        </>
      )}

      {(linhaTempo.some(Boolean) || (lado === "busca" ? t.buscaObservacao : t.entregaObservacao) || t.recebidoPor) && (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          <span>{linhaTempo.filter(Boolean).join(" · ")}</span>
          {lado === "busca" && t.buscaChecklist.length > 0 && <span>Veio com: {t.buscaChecklist.map(rotuloChecklist).join(", ")}</span>}
          {lado === "entrega" && t.recebidoPor && <span>Recebido por: {t.recebidoPor}</span>}
          {(lado === "busca" ? t.buscaObservacao : t.entregaObservacao) && (
            <span>Obs.: {lado === "busca" ? t.buscaObservacao : t.entregaObservacao}</span>
          )}
        </div>
      )}

      {midias.length > 0 && <Miniaturas midias={midias} onAtualizado={onAtualizado} podeApagar={!compacto} />}

      {p.adicionais.length > 0 && (
        <p className="flex items-start gap-1.5 rounded-xl bg-primary/5 px-3 py-2 text-sm">
          <ShoppingBag size={15} className="mt-0.5 shrink-0 text-primary" />
          <span>
            <span className="font-medium">Vendido: </span>
            {p.adicionais.map((a) => `${a.descricao} ${formatCentavos(a.valorCentavos)}`).join(" · ")}
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {lado === "busca" && estado === "pendente" && (
          <>
            <Button size="lg" className="flex-1" onClick={() => onPedir({ lado, passo: "saiu", parada: p })}>
              <Truck size={16} /> Estou indo buscar
            </Button>
            <Button size="lg" variant="outline" className="flex-1" onClick={() => onPedir({ lado, passo: "buscado", parada: p })}>
              <Check size={16} /> Já peguei
            </Button>
          </>
        )}
        {lado === "busca" && estado === "a_caminho" && (
          <Button size="lg" className="flex-1" onClick={() => onPedir({ lado, passo: "buscado", parada: p })}>
            <Check size={16} /> Peguei o {p.pet.nome}
          </Button>
        )}
        {lado === "busca" && estado === "buscado" && (
          <Button size="lg" className="flex-1" onClick={chegueiNoPetshop} disabled={isPending}>
            {isPending ? <Loader2 size={16} className="animate-spin" /> : <Home size={16} />} Cheguei no petshop
          </Button>
        )}
        {lado === "entrega" && estado === "pendente" && (
          <>
            <Button size="lg" className="flex-1" onClick={() => onPedir({ lado, passo: "saiu", parada: p })}>
              <Truck size={16} /> Saí para entregar
            </Button>
            <Button size="lg" variant="outline" className="flex-1" onClick={() => onPedir({ lado, passo: "entregue", parada: p })}>
              <Check size={16} /> Já entreguei
            </Button>
          </>
        )}
        {lado === "entrega" && estado === "saiu" && (
          <Button size="lg" className="flex-1" onClick={() => onPedir({ lado, passo: "entregue", parada: p })}>
            <Check size={16} /> Entreguei o {p.pet.nome}
          </Button>
        )}

        {(estado === "pendente" || estado === "a_caminho" || estado === "saiu") && (
          <Button variant="ghost" size="sm" onClick={() => onPedir({ lado, passo: "falhou", parada: p } as Pedido)}>
            <X size={14} /> Não consegui
          </Button>
        )}
        {!p.vendaBloqueada && (
          <Button variant="ghost" size="sm" onClick={() => onVender(p)} className="text-primary">
            <ShoppingBag size={14} /> {p.adicionais.length > 0 ? "Editar venda" : "Vender"}
          </Button>
        )}
        {estado !== "pendente" && (
          <Button variant="ghost" size="sm" onClick={desfazer} disabled={isPending} className="ml-auto text-muted-foreground">
            <Undo2 size={14} /> Desfazer
          </Button>
        )}
      </div>
    </div>
  );
}

function Miniaturas({
  midias,
  onAtualizado,
  podeApagar,
}: {
  midias: MidiaMotorista[];
  onAtualizado: () => void;
  podeApagar: boolean;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();
  const chave = midias.map((m) => m.caminho).join("|");

  useEffect(() => {
    let cancelado = false;
    createClient()
      .storage.from(BALDE_REGISTROS)
      .createSignedUrls(chave.split("|"), 3600)
      .then(({ data }) => {
        if (cancelado) return;
        const novo: Record<string, string> = {};
        for (const d of data ?? []) if (d.path && d.signedUrl) novo[d.path] = d.signedUrl;
        setUrls(novo);
      });
    return () => {
      cancelado = true;
    };
  }, [chave]);

  function apagar(id: string) {
    startTransition(async () => {
      const r = await removerMidiaMotorista(id);
      if ("error" in r) toast.error(r.error);
      onAtualizado();
    });
  }

  return (
    <div className="flex flex-wrap gap-2">
      {midias.map((m) => (
        <div key={m.id} className="relative size-16 overflow-hidden rounded-lg bg-muted">
          {urls[m.caminho] ? (
            m.tipo === "foto" ? (
              <a href={urls[m.caminho]} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- endereço assinado temporário */}
                <img src={urls[m.caminho]} alt="Foto do pet" className="size-full object-cover" />
              </a>
            ) : (
              <video src={urls[m.caminho]} className="size-full object-cover" muted />
            )
          ) : (
            <Loader2 size={16} className="m-auto mt-6 animate-spin text-muted-foreground" />
          )}
          {podeApagar && (
            <button
              type="button"
              onClick={() => apagar(m.id)}
              disabled={isPending}
              className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"
              aria-label="Apagar foto"
            >
              <X size={12} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

const TITULOS: Record<string, string> = {
  "busca:saiu": "Indo buscar",
  "busca:buscado": "Pet buscado",
  "busca:falhou": "Não consegui buscar",
  "entrega:saiu": "Saindo para entregar",
  "entrega:entregue": "Pet entregue",
  "entrega:falhou": "Não consegui entregar",
};

function PassoDialog({
  pedido,
  petshopId,
  whatsappConectado,
  servicos,
  onClose,
  onFeito,
}: {
  pedido: Pedido | null;
  petshopId: string;
  whatsappConectado: boolean;
  servicos: ServicoVenda[];
  onClose: () => void;
  onFeito: () => void;
}) {
  return (
    <Dialog open={!!pedido} onOpenChange={(aberto) => !aberto && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        {pedido && (
          <PassoForm
            key={`${pedido.lado}:${pedido.passo}:${pedido.parada.id}`}
            pedido={pedido}
            petshopId={petshopId}
            whatsappConectado={whatsappConectado}
            servicos={servicos}
            onFeito={onFeito}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PassoForm({
  pedido,
  petshopId,
  whatsappConectado,
  servicos,
  onFeito,
}: {
  pedido: Pedido;
  petshopId: string;
  whatsappConectado: boolean;
  servicos: ServicoVenda[];
  onFeito: () => void;
}) {
  const { lado, passo, parada: p } = pedido;
  const chave = `${lado}:${passo}`;
  const aviso = AVISO_DO_PASSO[chave] ?? null;
  const avisoLigadoNoPet = !!aviso && p.pet.avisos.includes(aviso);
  const jaAvisado = !!aviso && !!p.transporte.avisosEnviados[aviso];
  const comFoto = chave === "busca:buscado" || chave === "entrega:entregue";
  const falhou = passo === "falhou";
  // Venda na porta junto com a busca/entrega: tudo numa tela só.
  const comVenda = comFoto && !p.vendaBloqueada;
  const [linhasVenda, setLinhasVenda] = useState<LinhaVenda[]>(() => linhasDaVenda(p.adicionais));
  const [vendaAberta, setVendaAberta] = useState(p.adicionais.length > 0);

  const [avisar, setAvisar] = useState(avisoLigadoNoPet && whatsappConectado && !jaAvisado);
  const [checklist, setChecklist] = useState<string[]>(p.transporte.buscaChecklist);
  const [observacao, setObservacao] = useState("");
  const [recebidoPor, setRecebidoPor] = useState("");
  const [midias, setMidias] = useState<MidiaMotorista[]>(p.midias.filter((m) => m.momento === lado));
  const [enviando, setEnviando] = useState(0);
  const [isPending, startTransition] = useTransition();
  const camera = useRef<HTMLInputElement>(null);

  async function enviarFotos(arquivos: FileList | null) {
    if (!arquivos) return;
    const supabase = createClient();
    for (const arquivo of Array.from(arquivos)) {
      setEnviando((n) => n + 1);
      try {
        const pronto = await prepararArquivo(arquivo);
        if (!pronto) {
          toast.error("Envie uma foto ou um vídeo.");
          continue;
        }
        if (pronto.blob.size > LIMITE_MIDIA_BYTES) {
          toast.error("O vídeo passa de 50 MB. Grave um trecho mais curto.");
          continue;
        }
        const caminho = `${petshopId}/${p.id}/${crypto.randomUUID()}.${pronto.extensao}`;
        const { error } = await supabase.storage.from(BALDE_REGISTROS).upload(caminho, pronto.blob, { contentType: pronto.tipo });
        if (error) {
          toast.error("A foto não subiu. Confira a internet e tente de novo.");
          continue;
        }
        const r = await registrarMidiaMotorista(p.id, {
          caminho,
          tipo: pronto.midia,
          tamanhoBytes: pronto.blob.size,
          momento: lado,
        });
        if ("error" in r) {
          await supabase.storage.from(BALDE_REGISTROS).remove([caminho]);
          toast.error(r.error);
        } else {
          setMidias((atual) => [...atual, { id: r.id, caminho, tipo: pronto.midia, momento: lado }]);
        }
      } finally {
        setEnviando((n) => n - 1);
      }
    }
    if (camera.current) camera.current.value = "";
  }

  function confirmar() {
    if (falhou && !observacao.trim()) {
      toast.error("Conte o que aconteceu (ex.: ninguém em casa).");
      return;
    }
    const venda = comVenda ? itensDaVenda(linhasVenda) : null;
    if (venda && !venda.ok) {
      toast.error(venda.erro);
      return;
    }
    startTransition(async () => {
      if (venda?.ok && !vendaIgual(venda.itens, p.adicionais)) {
        const v = await salvarVendaMotorista(p.id, venda.itens);
        if ("error" in v) {
          toast.error(v.error);
          return;
        }
      }
      const r =
        lado === "busca"
          ? await passoBusca(p.id, passo as "saiu" | "buscado" | "falhou", { checklist, observacao, avisar })
          : await passoEntrega(p.id, passo as "saiu" | "entregue" | "falhou", { recebidoPor, observacao, avisar });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      const extra = mensagemDoAviso(r, p.pet.nome);
      if (r.erroAviso) toast.error(extra);
      else toast.success([TITULOS[chave], extra].filter(Boolean).join(". "));
      onFeito();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {TITULOS[chave]}: {p.pet.nome}
        </DialogTitle>
        <DialogDescription>
          {p.tutor.nome} · {formatPhoneBR(p.tutor.telefone)}
        </DialogDescription>
      </DialogHeader>

      {chave === "busca:buscado" && (
        <div className="flex flex-col gap-2">
          <Label>O que veio junto com o pet?</Label>
          <div className="flex flex-wrap gap-2">
            {CHECKLIST_BUSCA.map((c) => {
              const marcado = checklist.includes(c.valor);
              return (
                <button
                  key={c.valor}
                  type="button"
                  aria-pressed={marcado}
                  onClick={() => setChecklist((l) => (marcado ? l.filter((x) => x !== c.valor) : [...l, c.valor]))}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-sm font-medium",
                    marcado ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white/60 dark:bg-white/5"
                  )}
                >
                  {marcado && <Check size={12} className="mr-1 inline" />}
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {lado === "entrega" && passo === "entregue" && p.transporte.buscaChecklist.length > 0 && (
        <p className="rounded-xl bg-muted px-3 py-2 text-sm">
          Conferir se voltou: <span className="font-medium">{p.transporte.buscaChecklist.map(rotuloChecklist).join(", ")}</span>
        </p>
      )}

      {chave === "entrega:entregue" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="recebido-por">
            Quem recebeu <span className="font-normal text-muted-foreground">(opcional)</span>
          </Label>
          <Input
            id="recebido-por"
            value={recebidoPor}
            onChange={(e) => setRecebidoPor(e.target.value)}
            maxLength={80}
            placeholder={primeiroNome(p.tutor.nome)}
          />
        </div>
      )}

      {passo !== "saiu" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="obs-motorista">
            {falhou ? "O que aconteceu?" : "Observação"}{" "}
            {!falhou && <span className="font-normal text-muted-foreground">(opcional)</span>}
          </Label>
          <Textarea
            id="obs-motorista"
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder={falhou ? "Ninguém em casa, tutor pediu para remarcar..." : "Ex.: estava agitado, veio com a coleira azul"}
          />
        </div>
      )}

      {comFoto && (
        <div className="flex flex-col gap-2">
          <Label>Fotos</Label>
          <div className="flex flex-wrap items-center gap-2">
            {midias.length > 0 && <Miniaturas midias={midias} onAtualizado={() => {}} podeApagar={false} />}
            <Button type="button" variant="outline" onClick={() => camera.current?.click()} disabled={enviando > 0}>
              {enviando > 0 ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
              {enviando > 0 ? "Enviando..." : "Tirar foto"}
            </Button>
          </div>
          <input
            ref={camera}
            type="file"
            accept="image/*,video/*"
            capture="environment"
            className="hidden"
            onChange={(e) => enviarFotos(e.target.files)}
          />
        </div>
      )}

      {comVenda && (
        <div className="flex flex-col gap-2">
          {vendaAberta ? (
            <>
              <Label>
                Vendeu algo a mais? <span className="font-normal text-muted-foreground">(entra no extrato)</span>
              </Label>
              <VendaEditor
                linhas={linhasVenda}
                onChange={setLinhasVenda}
                servicos={servicos}
                petPorte={p.pet.porte}
                servicoPrincipal={p.servicoNome}
              />
            </>
          ) : (
            <Button type="button" variant="outline" className="justify-start" onClick={() => setVendaAberta(true)}>
              <ShoppingBag size={16} className="text-primary" /> Vender algo a mais (tosa, hidratação...)
            </Button>
          )}
        </div>
      )}

      {aviso && (
        <label className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
          <span className="flex flex-col">
            <span className="font-medium">Avisar o tutor no WhatsApp</span>
            <span className="text-xs text-muted-foreground">
              {jaAvisado
                ? "Esse aviso já foi enviado."
                : !whatsappConectado
                  ? "WhatsApp do petshop desconectado."
                  : avisoLigadoNoPet
                    ? comFoto
                      ? "Vai com a última foto tirada aqui."
                      : "Ligado no cadastro deste pet."
                    : "Desligado no cadastro deste pet."}
            </span>
          </span>
          <Alternar
            ligado={avisar}
            onChange={setAvisar}
            rotulo="Avisar o tutor no WhatsApp"
            disabled={!whatsappConectado || !avisoLigadoNoPet || jaAvisado}
          />
        </label>
      )}

      <Button size="lg" onClick={confirmar} disabled={isPending || enviando > 0} variant={falhou ? "destructive" : "default"}>
        {isPending && <Loader2 size={16} className="animate-spin" />}
        {falhou ? "Registrar" : "Confirmar"}
      </Button>
    </div>
  );
}
