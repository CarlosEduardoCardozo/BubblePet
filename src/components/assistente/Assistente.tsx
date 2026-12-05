"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { ArrowUp, CalendarCheck, CalendarX, Check, Loader2, Mic, Sparkles, Square, UserPlus, Repeat, X, ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { formatCentavos } from "@/lib/currency";
import { ROTULO_ETAPA, resumoProposta, type Fala, type Proposta } from "@/lib/assistente/tipos";
import { confirmarProposta, conversarAssistente, transcreverAssistente } from "@/app/(app)/assistente/actions";

const ZONE = "America/Sao_Paulo";
const quando = (iso: string) => DateTime.fromISO(iso).setZone(ZONE).setLocale("pt-BR").toFormat("cccc, dd/LL 'às' HH:mm");

type Item = {
  papel: "usuario" | "assistente";
  texto: string;
  proposta?: Proposta | null;
  /** pendente → confirmada/descartada */
  estado?: "pendente" | "confirmada" | "descartada";
  erro?: boolean;
};

const SUGESTOES = [
  "Agenda um banho para o Apolo do Carlos amanhã às 9h",
  "Quem vem hoje?",
  "Tem horário livre quinta de manhã para banho e tosa?",
  "A Jade está pronta",
];

/** Formato de áudio que o navegador grava (Safari não grava webm). */
function tipoAudio(): string {
  if (typeof MediaRecorder === "undefined") return "";
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

export function Assistente() {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [itens, setItens] = useState<Item[]>([]);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [transcrevendo, setTranscrevendo] = useState(false);
  const [isPending, startTransition] = useTransition();
  const gravador = useRef<MediaRecorder | null>(null);
  const pedacos = useRef<Blob[]>([]);
  const fim = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);

  // ⌘K / Ctrl+K abre o assistente de qualquer tela.
  useEffect(() => {
    function tecla(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAberto(true);
      }
    }
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);

  useEffect(() => {
    fim.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [itens, pensando]);

  useEffect(() => {
    if (aberto) setTimeout(() => campo.current?.focus(), 150);
  }, [aberto]);

  const enviar = useCallback(
    async (mensagem: string) => {
      const limpa = mensagem.trim();
      if (!limpa || pensando) return;
      // Propostas que ficaram sem resposta viram "descartadas" quando a conversa segue.
      const anteriores = itens.map((i) => (i.estado === "pendente" ? { ...i, estado: "descartada" as const } : i));
      const novos: Item[] = [...anteriores, { papel: "usuario", texto: limpa }];
      setItens(novos);
      setTexto("");
      setPensando(true);
      const falas: Fala[] = novos
        .filter((i) => !i.erro)
        .map((i) => ({
          papel: i.papel,
          texto: i.proposta
            ? `${i.texto}\n[Proposta mostrada: ${resumoProposta(i.proposta, quando)} — ${i.estado === "confirmada" ? "o usuário confirmou e foi gravado" : "o usuário não confirmou"}]`
            : i.texto,
        }));
      const r = await conversarAssistente(falas);
      setPensando(false);
      if ("error" in r) {
        setItens((a) => [...a, { papel: "assistente", texto: r.error, erro: true }]);
        return;
      }
      setItens((a) => [...a, { papel: "assistente", texto: r.texto, proposta: r.proposta, estado: r.proposta ? "pendente" : undefined }]);
    },
    [itens, pensando]
  );

  function confirmar(indice: number) {
    const item = itens[indice];
    if (!item?.proposta) return;
    startTransition(async () => {
      const r = await confirmarProposta(item.proposta!);
      if ("error" in r) {
        toast.error(r.error);
        setItens((a) => [...a, { papel: "assistente", texto: `Não deu certo: ${r.error}`, erro: true }]);
        return;
      }
      toast.success(r.mensagem);
      if (r.aviso) toast.warning(r.aviso);
      setItens((a) => [
        ...a.map((x, k) => (k === indice ? { ...x, estado: "confirmada" as const } : x)),
        { papel: "assistente", texto: `Pronto! ${r.mensagem}${r.aviso ? ` (${r.aviso})` : ""}` },
      ]);
      router.refresh();
    });
  }

  function descartar(indice: number) {
    setItens((a) => a.map((x, k) => (k === indice ? { ...x, estado: "descartada" as const } : x)));
    campo.current?.focus();
  }

  async function alternarGravacao() {
    if (gravando) {
      gravador.current?.stop();
      return;
    }
    const tipo = tipoAudio();
    if (!navigator.mediaDevices?.getUserMedia || !tipo) {
      toast.error("Este navegador não grava áudio. Digite o pedido.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream, { mimeType: tipo });
      pedacos.current = [];
      rec.ondataavailable = (e) => e.data.size && pedacos.current.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setGravando(false);
        const blob = new Blob(pedacos.current, { type: tipo.split(";")[0] });
        if (blob.size < 1500) return;
        setTranscrevendo(true);
        const form = new FormData();
        form.append("audio", new File([blob], `pedido.${tipo.includes("mp4") ? "mp4" : tipo.includes("ogg") ? "ogg" : "webm"}`, { type: blob.type }));
        const r = await transcreverAssistente(form);
        setTranscrevendo(false);
        if ("error" in r) toast.error(r.error);
        else enviar(r.texto);
      };
      rec.start();
      gravador.current = rec;
      setGravando(true);
      // Pedido longo demais: para sozinho em 60 s.
      setTimeout(() => rec.state === "recording" && rec.stop(), 60_000);
    } catch {
      toast.error("Não consegui usar o microfone. Libere o acesso no navegador.");
    }
  }

  const ocupado = pensando || transcrevendo;

  return (
    <>
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="flex h-10 min-w-0 items-center gap-2 rounded-full glass px-3.5 text-sm text-muted-foreground transition-colors hover:text-foreground md:w-80"
        aria-label="Abrir o assistente"
      >
        <Sparkles size={16} className="shrink-0 text-primary" />
        <span className="hidden truncate md:inline">Peça algo: “agenda o Apolo amanhã às 9h”</span>
        <kbd className="ml-auto hidden rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold md:inline">⌘K</kbd>
      </button>

      <Sheet open={aberto} onOpenChange={setAberto}>
        <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
          <SheetHeader className="border-b border-border">
            <SheetTitle className="flex items-center gap-2">
              <Sparkles size={18} className="text-primary" /> Assistente
            </SheetTitle>
            <SheetDescription>Escreva ou fale. Antes de gravar qualquer coisa, eu mostro e você confirma.</SheetDescription>
          </SheetHeader>

          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
            {itens.length === 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-muted-foreground">Experimente:</span>
                {SUGESTOES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => enviar(s)}
                    className="rounded-xl border border-border bg-white/60 px-3 py-2 text-left text-sm hover:border-primary dark:bg-white/5"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {itens.map((item, k) =>
              item.papel === "usuario" ? (
                <div key={k} className="self-end max-w-[85%] rounded-2xl rounded-br-md bg-brand px-3 py-2 text-sm whitespace-pre-wrap">
                  {item.texto}
                </div>
              ) : (
                <div key={k} className="flex max-w-[92%] flex-col gap-2 self-start">
                  <div
                    className={cn(
                      "rounded-2xl rounded-bl-md px-3 py-2 text-sm whitespace-pre-wrap",
                      item.erro ? "bg-destructive/10 text-destructive" : "glass"
                    )}
                  >
                    {item.texto}
                  </div>
                  {item.proposta && (
                    <CartaoProposta
                      proposta={item.proposta}
                      estado={item.estado ?? "pendente"}
                      pending={isPending}
                      onConfirmar={() => confirmar(k)}
                      onDescartar={() => descartar(k)}
                    />
                  )}
                </div>
              )
            )}

            {ocupado && (
              <div className="flex items-center gap-2 self-start text-sm text-muted-foreground">
                <Loader2 size={14} className="animate-spin" /> {transcrevendo ? "Ouvindo o áudio..." : "Pensando..."}
              </div>
            )}
            <div ref={fim} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              enviar(texto);
            }}
            className="flex items-end gap-2 border-t border-border p-3"
          >
            <Textarea
              ref={campo}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar(texto);
                }
              }}
              rows={1}
              maxLength={1000}
              placeholder={gravando ? "Gravando... toque no quadrado para parar" : "Ex.: remarca a Jade para sexta 10h"}
              className="max-h-32 min-h-10 flex-1 resize-none"
              disabled={gravando}
            />
            <Button
              type="button"
              size="icon"
              variant={gravando ? "destructive" : "outline"}
              onClick={alternarGravacao}
              disabled={ocupado}
              aria-label={gravando ? "Parar de gravar" : "Falar"}
              className={cn(gravando && "animate-pulse")}
            >
              {gravando ? <Square size={16} /> : <Mic size={16} />}
            </Button>
            <Button type="submit" size="icon" disabled={ocupado || !texto.trim()} aria-label="Enviar">
              <ArrowUp size={16} />
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}

function Linha({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted-foreground">{rotulo}</span>
      <span className="text-right font-medium">{valor}</span>
    </div>
  );
}

function CartaoProposta({
  proposta: p,
  estado,
  pending,
  onConfirmar,
  onDescartar,
}: {
  proposta: Proposta;
  estado: "pendente" | "confirmada" | "descartada";
  pending: boolean;
  onConfirmar: () => void;
  onDescartar: () => void;
}) {
  const icone =
    p.tipo === "agendar" ? CalendarCheck : p.tipo === "remarcar" ? Repeat : p.tipo === "cancelar" ? CalendarX : p.tipo === "cadastrar" ? UserPlus : ClipboardList;
  const Icone = icone;
  const titulo =
    p.tipo === "agendar" ? "Novo agendamento" : p.tipo === "remarcar" ? "Remarcar" : p.tipo === "cancelar" ? "Cancelar atendimento" : p.tipo === "cadastrar" ? "Cadastrar pet" : "Mudar etapa";

  return (
    <div className={cn("flex flex-col gap-2 rounded-2xl border bg-card p-3 text-sm", estado === "pendente" ? "border-primary/40" : "border-border opacity-70")}>
      <span className="flex items-center gap-1.5 font-semibold">
        <Icone size={15} className="text-primary" /> {titulo}
      </span>
      {p.tipo === "agendar" && (
        <>
          <Linha rotulo="Pet" valor={`${p.petNome} · ${p.tutorNome}`} />
          <Linha rotulo="Serviço" valor={p.servicoNome} />
          <Linha rotulo="Quando" valor={quando(p.inicioISO)} />
          <Linha rotulo="Valor" valor={p.usarPlano ? `Plano ${p.planoNome ?? ""}` : formatCentavos(p.valorCentavos)} />
          {p.observacoes && <Linha rotulo="Obs." valor={p.observacoes} />}
          <Linha rotulo="Avisar tutor" valor={p.avisarTutor ? "Sim, no WhatsApp" : "Não"} />
        </>
      )}
      {p.tipo === "remarcar" && (
        <>
          <Linha rotulo="Pet" valor={`${p.petNome} · ${p.servicoNome}`} />
          <Linha rotulo="De" valor={quando(p.deISO)} />
          <Linha rotulo="Para" valor={quando(p.paraISO)} />
        </>
      )}
      {p.tipo === "cancelar" && (
        <>
          <Linha rotulo="Pet" valor={`${p.petNome} · ${p.servicoNome}`} />
          <Linha rotulo="Quando" valor={quando(p.inicioISO)} />
        </>
      )}
      {p.tipo === "cadastrar" && (
        <>
          <Linha rotulo="Pet" valor={`${p.petNome} (${p.especie}${p.porte ? `, ${p.porte === "medio" ? "médio" : p.porte}` : ""})`} />
          <Linha rotulo="Cliente" valor={`${p.tutorNome}${p.tutorId ? "" : " · novo"}`} />
          {!p.tutorId && <Linha rotulo="WhatsApp" valor={p.tutorTelefone} />}
        </>
      )}
      {p.tipo === "etapa" && (
        <>
          <Linha rotulo="Pet" valor={p.petNome} />
          <Linha rotulo="Etapa" valor={ROTULO_ETAPA[p.etapa]} />
          {p.etapa === "pronto" && <Linha rotulo="Avisar tutor" valor={p.avisarTutor ? "Sim, no WhatsApp" : "Não"} />}
        </>
      )}

      {estado === "pendente" ? (
        <div className="flex gap-2 pt-1">
          <Button size="sm" className="flex-1" onClick={onConfirmar} disabled={pending}>
            {pending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Confirmar
          </Button>
          <Button size="sm" variant="outline" onClick={onDescartar} disabled={pending}>
            <X size={14} /> Não
          </Button>
        </div>
      ) : (
        <span className={cn("text-xs font-semibold", estado === "confirmada" ? "text-success" : "text-muted-foreground")}>
          {estado === "confirmada" ? "Confirmado ✓" : "Não confirmado"}
        </span>
      )}
    </div>
  );
}
