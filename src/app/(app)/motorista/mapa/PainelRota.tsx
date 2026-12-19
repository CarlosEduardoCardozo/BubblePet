"use client";

import { Fragment, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Flag, GripVertical, Loader2, Navigation, Play, Route, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MapaRota, type PinoMapa } from "@/components/mapa/MapaRota";
import { cn } from "@/lib/utils";
import { linkNavegar, rotuloDistancia, rotuloDuracao, type Lado, type ParadaComPrevisao, type Ponto, type ViagemTela } from "@/lib/rota-mapa";
import { finalizarRota, iniciarRota, organizarRota, reordenarRota } from "./actions";

export type PetDaRota = { id: string; nome: string; tutor: string; endereco: string; pronto: boolean };
export type PontasRota = { partida: string; chegada: string };

const ZONE = "America/Sao_Paulo";
const hora = (iso: string) => DateTime.fromISO(iso).setZone(ZONE).toFormat("HH:mm");

/** Rota do dia no mapa: organizar, iniciar, navegar, ajustar a ordem e finalizar. */
export function PainelRota({
  viagem,
  carro,
  pendentes,
  dia,
  lado,
  rotaId,
  ehHoje,
  pontas,
  baixaDoPet,
  feitos,
}: {
  viagem: ViagemTela | null;
  carro: Ponto | null;
  /** Pets desta rota que ainda faltam buscar/entregar. */
  pendentes: PetDaRota[];
  dia: string;
  lado: Lado;
  rotaId: string | null;
  ehHoje: boolean;
  pontas: PontasRota;
  /** Botões de baixa (já peguei, não consegui...) de um pet da parada da vez. */
  baixaDoPet: (agendamentoId: string) => ReactNode;
  /** Pets com baixa dada, para marcar no mapa. */
  feitos: { id: string; nome: string; falhou: boolean }[];
}) {
  const router = useRouter();
  const [organizando, setOrganizando] = useState(false);
  const [ajustando, setAjustando] = useState(false);
  const [isPending, startTransition] = useTransition();

  const aberta = viagem && !viagem.finalizada_em ? viagem : null;
  const nomes = new Map(pendentes.map((p) => [p.id, p.nome]));
  const nomesDa = (p: ParadaComPrevisao) => p.agendamento_ids.flatMap((id) => nomes.get(id) ?? []).join(" e ");

  function rodar(acao: () => Promise<{ error: string } | { success: true }>, ok: string) {
    startTransition(async () => {
      const r = await acao();
      if ("error" in r) toast.error(r.error);
      else toast.success(ok);
      router.refresh();
    });
  }

  const dialogoOrganizar = organizando && (
    <OrganizarDialog
      dia={dia}
      lado={lado}
      rotaId={rotaId}
      pendentes={pendentes}
      pontas={aberta ? { partida: aberta.partida, chegada: aberta.chegada } : pontas}
      onClose={() => setOrganizando(false)}
      onFeito={() => {
        setOrganizando(false);
        router.refresh();
      }}
    />
  );

  if (!aberta) {
    if (!pendentes.length) return null;
    return (
      <>
        <Button size="lg" onClick={() => setOrganizando(true)}>
          <Sparkles size={16} /> Organizar melhor caminho
        </Button>
        {dialogoOrganizar}
      </>
    );
  }

  const faltam = aberta.paradas.filter((p) => !p.feita);
  const proxima = faltam[0];
  const baixas = new Map(feitos.map((f) => [f.id, f]));
  const paradasFeitas = aberta.paradas
    .filter((p) => p.feita)
    .map((p) => {
      const pets = p.agendamento_ids.flatMap((id) => baixas.get(id) ?? []);
      const falhou = pets.length > 0 && pets.every((f) => f.falhou);
      const situacao = lado === "busca" ? (falhou ? "Não buscado" : "Já buscado") : falhou ? "Não entregue" : "Já entregue";
      return { ponto: p, falhou, titulo: `${situacao}: ${pets.map((f) => f.nome).join(" e ") || p.endereco}` };
    });
  const naRota = new Set(aberta.paradas.flatMap((p) => p.agendamento_ids));
  const fora = pendentes.filter((p) => !naRota.has(p.id));
  const metros = faltam.reduce((s, p) => s + p.distancia_m, aberta.volta_distancia_m);
  const segundos = faltam.reduce((s, p) => s + p.duracao_s, aberta.volta_duracao_s);

  const mesmaPonta = aberta.partida_lat === aberta.chegada_lat && aberta.partida_lng === aberta.chegada_lng;
  const pinos: PinoMapa[] = [
    { lat: aberta.partida_lat, lng: aberta.partida_lng, texto: "P", titulo: mesmaPonta ? "Partida e volta" : "Partida", cor: "#0f172a" },
    ...(mesmaPonta ? [] : [{ lat: aberta.chegada_lat, lng: aberta.chegada_lng, texto: "V", titulo: "Volta", cor: "#0f172a" }]),
    ...paradasFeitas.map((f) => ({
      lat: f.ponto.lat,
      lng: f.ponto.lng,
      texto: f.falhou ? "✕" : "✓",
      titulo: f.titulo,
      cor: f.falhou ? "#64748b" : "#15803d",
    })),
    ...faltam.map((p, i) => ({ lat: p.lat, lng: p.lng, texto: String(i + 1), titulo: nomesDa(p) || p.endereco, cor: "#6b3ae4" })),
  ];

  return (
    <section className="glass flex flex-col gap-3 rounded-card p-3" aria-label="Rota no mapa">
      <MapaRota pinos={pinos} trajeto={aberta.trajeto} carro={carro} />

      <p className="px-1 text-sm">
        <span className="font-bold">
          {paradasFeitas.length > 0 && (faltam.length === 1 ? "Falta " : "Faltam ")}
          {faltam.length} parada{faltam.length === 1 ? "" : "s"} · {rotuloDistancia(metros)} · {rotuloDuracao(segundos)} dirigindo
        </span>
        <span className="block text-muted-foreground">
          {aberta.iniciada_em ? "Volta prevista" : "Saindo agora, volta"} às {hora(aberta.voltaPrevista)}
          {paradasFeitas.length > 0 && ` · ${paradasFeitas.length} de ${aberta.paradas.length} já feita${paradasFeitas.length === 1 ? "" : "s"}`}
        </span>
      </p>

      {fora.length > 0 && (
        <p className="rounded-xl bg-sun/50 px-3 py-2 text-sm text-[#5c3d00]">
          Fora da rota: {fora.map((p) => p.nome).join(", ")}. Confira o endereço e toque em Reorganizar.
        </p>
      )}

      {aberta.iniciada_em ? (
        proxima ? (
          <div className="flex flex-col gap-2 rounded-xl bg-primary/10 p-3">
            <span className="text-sm">
              <span className="font-bold">Próxima: {nomesDa(proxima) || proxima.endereco}</span>
              {proxima.previsao && <span className="text-muted-foreground"> · por volta das {hora(proxima.previsao)}</span>}
            </span>
            <Button size="lg" nativeButton={false} render={<a href={linkNavegar(proxima)} target="_blank" rel="noreferrer" />}>
              <Navigation size={16} /> Navegar até lá
            </Button>
            {proxima.agendamento_ids.map((id) => (
              <Fragment key={id}>{baixaDoPet(id)}</Fragment>
            ))}
          </div>
        ) : (
          <Button
            size="lg"
            variant="outline"
            nativeButton={false}
            render={<a href={linkNavegar({ lat: aberta.chegada_lat, lng: aberta.chegada_lng })} target="_blank" rel="noreferrer" />}
          >
            <Navigation size={16} /> Navegar até a volta
          </Button>
        )
      ) : (
        ehHoje &&
        proxima && (
          <Button size="lg" disabled={isPending} onClick={() => rodar(() => iniciarRota(aberta.id), "Rota iniciada. Boa viagem!")}>
            {isPending ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />} Iniciar rota
          </Button>
        )
      )}

      <div className="flex flex-wrap gap-2">
        {pendentes.length > 0 && (
          <Button variant="outline" size="sm" disabled={isPending} onClick={() => setOrganizando(true)}>
            <Sparkles size={14} /> Reorganizar
          </Button>
        )}
        {faltam.length > 1 && (
          <Button variant="outline" size="sm" disabled={isPending} onClick={() => setAjustando(true)}>
            <Route size={14} /> Ajustar ordem
          </Button>
        )}
        {aberta.iniciada_em && (
          <Button
            variant={proxima ? "ghost" : "default"}
            size="sm"
            className="ml-auto"
            disabled={isPending}
            onClick={() => rodar(() => finalizarRota(aberta.id), "Rota finalizada.")}
          >
            <Flag size={14} /> Finalizar rota
          </Button>
        )}
      </div>

      {dialogoOrganizar}
      {ajustando && (
        <AjustarOrdem
          viagemId={aberta.id}
          paradas={faltam.map((p) => ({ chave: p.chave, nome: nomesDa(p), endereco: p.endereco }))}
          onClose={() => setAjustando(false)}
          onFeito={() => {
            setAjustando(false);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

function OrganizarDialog({
  dia,
  lado,
  rotaId,
  pendentes,
  pontas,
  onClose,
  onFeito,
}: {
  dia: string;
  lado: Lado;
  rotaId: string | null;
  pendentes: PetDaRota[];
  pontas: PontasRota;
  onClose: () => void;
  onFeito: () => void;
}) {
  const [partida, setPartida] = useState(pontas.partida);
  const [chegada, setChegada] = useState(pontas.chegada);
  const [mesmo, setMesmo] = useState(pontas.partida === pontas.chegada);
  const comEndereco = pendentes.filter((p) => p.endereco);
  const semEndereco = pendentes.filter((p) => !p.endereco);
  const [fora, setFora] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();
  const escolhidos = comEndereco.filter((p) => !fora.has(p.id));

  function organizar() {
    startTransition(async () => {
      const r = await organizarRota({
        dia,
        lado,
        rotaId,
        partida,
        chegada: mesmo ? partida : chegada,
        agendamentoIds: escolhidos.map((p) => p.id),
      });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success("Rota organizada pelo menor caminho.");
      if (r.foraDaRota.length) toast.warning(`Endereço não encontrado: ${r.foraDaRota.join(", ")}. Corrija no cadastro.`, { duration: 10_000 });
      if (r.aproximados.length) toast.warning(`Confira no mapa, o ponto é aproximado: ${r.aproximados.join(", ")}.`, { duration: 10_000 });
      onFeito();
    });
  }

  return (
    <Dialog open onOpenChange={(a) => !a && !isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Organizar melhor caminho</DialogTitle>
          <DialogDescription>As paradas ficam na ordem do menor trajeto entre a partida e a volta.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rota-partida">Sair de</Label>
          <Input id="rota-partida" value={partida} onChange={(e) => setPartida(e.target.value)} maxLength={300} placeholder="Rua, número, cidade" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={mesmo} onCheckedChange={(v) => setMesmo(v === true)} /> Voltar para o mesmo lugar
        </label>
        {!mesmo && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rota-chegada">Voltar para</Label>
            <Input id="rota-chegada" value={chegada} onChange={(e) => setChegada(e.target.value)} maxLength={300} placeholder="Rua, número, cidade" />
          </div>
        )}

        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">
            Pets nesta rota ({escolhidos.length} de {pendentes.length})
          </span>
          <div className="flex max-h-64 flex-col overflow-y-auto rounded-xl border border-border">
            {comEndereco.map((p) => (
              <label key={p.id} className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-b-0">
                <Checkbox
                  checked={!fora.has(p.id)}
                  onCheckedChange={(v) =>
                    setFora((atual) => {
                      const novo = new Set(atual);
                      if (v === true) novo.delete(p.id);
                      else novo.add(p.id);
                      return novo;
                    })
                  }
                />
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">
                    {p.nome} <span className="font-normal text-muted-foreground">· {p.tutor}</span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {lado === "entrega" && !p.pronto && "Ainda não está pronto · "}
                    {p.endereco}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {semEndereco.length > 0 && (
            <p className="text-xs text-amber-700">Sem endereço no cadastro: {semEndereco.map((p) => p.nome).join(", ")}.</p>
          )}
        </div>

        <Button size="lg" onClick={organizar} disabled={isPending || !escolhidos.length || !partida.trim()}>
          {isPending ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
          {isPending ? "Calculando..." : "Organizar"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

type ItemOrdem = { chave: string; nome: string; endereco: string };

/** Arrastar pela alça (dedo ou mouse) ou usar as setas. */
function AjustarOrdem({
  viagemId,
  paradas,
  onClose,
  onFeito,
}: {
  viagemId: string;
  paradas: ItemOrdem[];
  onClose: () => void;
  onFeito: () => void;
}) {
  const [itens, setItens] = useState(paradas);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const lista = useRef<HTMLOListElement>(null);
  const [isPending, startTransition] = useTransition();

  function mover(chave: string, para: number) {
    setItens((atual) => {
      const de = atual.findIndex((i) => i.chave === chave);
      if (de < 0 || para < 0 || para >= atual.length || de === para) return atual;
      const novo = [...atual];
      novo.splice(para, 0, ...novo.splice(de, 1));
      return novo;
    });
  }

  // Na janela, não na alça: ao trocar de lugar a linha sai e volta para a
  // página, e a alça deixaria de receber o movimento no meio do arraste.
  useEffect(() => {
    if (!arrastando) return;
    const aoMover = (e: PointerEvent) => {
      if (!lista.current) return;
      const linhas = Array.from(lista.current.children).map((el) => el.getBoundingClientRect());
      const alvo = linhas.findIndex((l) => e.clientY < l.bottom);
      mover(arrastando, alvo < 0 ? linhas.length - 1 : alvo);
    };
    const soltar = () => setArrastando(null);
    window.addEventListener("pointermove", aoMover);
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", soltar);
    return () => {
      window.removeEventListener("pointermove", aoMover);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", soltar);
    };
  }, [arrastando]);

  function salvar() {
    startTransition(async () => {
      const r = await reordenarRota(viagemId, itens.map((i) => i.chave));
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success("Ordem salva e previsões recalculadas.");
      onFeito();
    });
  }

  return (
    <Dialog open onOpenChange={(a) => !a && !isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Ajustar ordem</DialogTitle>
          <DialogDescription>Arraste pela alça ou use as setas.</DialogDescription>
        </DialogHeader>
        <ol ref={lista} className="flex flex-col gap-2">
          {itens.map((item, i) => (
            <li
              key={item.chave}
              className={cn(
                "flex items-center gap-2 rounded-xl border border-border bg-background px-2 py-2",
                arrastando === item.chave && "border-primary shadow-md"
              )}
            >
              <span
                className="cursor-grab touch-none p-1 text-muted-foreground active:cursor-grabbing"
                aria-hidden
                onPointerDown={(e) => {
                  e.preventDefault();
                  setArrastando(item.chave);
                }}
              >
                <GripVertical size={18} />
              </span>
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                {i + 1}
              </span>
              <span className="flex min-w-0 flex-1 flex-col text-sm">
                <span className="truncate font-medium">{item.nome || item.endereco}</span>
                <span className="truncate text-xs text-muted-foreground">{item.endereco}</span>
              </span>
              <Button variant="ghost" size="icon" disabled={i === 0} onClick={() => mover(item.chave, i - 1)} aria-label={`Subir ${item.nome}`}>
                <ArrowUp size={16} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={i === itens.length - 1}
                onClick={() => mover(item.chave, i + 1)}
                aria-label={`Descer ${item.nome}`}
              >
                <ArrowDown size={16} />
              </Button>
            </li>
          ))}
        </ol>
        <Button size="lg" onClick={salvar} disabled={isPending}>
          {isPending && <Loader2 size={16} className="animate-spin" />} Salvar ordem
        </Button>
      </DialogContent>
    </Dialog>
  );
}
