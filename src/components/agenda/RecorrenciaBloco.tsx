"use client";

import { useEffect, useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Loader2, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormSelect } from "@/components/shared/FormSelect";
import { cn } from "@/lib/utils";
import { repetirAgendamento, serieDoAgendamento, type InfoSerie } from "@/app/(app)/agenda/actions";

const ZONE = "America/Sao_Paulo";
type Regra = "semanal" | "quinzenal" | "mensal";
const SEMANAS: Record<Regra, number> = { semanal: 1, quinzenal: 2, mensal: 4 };
const ROTULO: Record<Regra, string> = { semanal: "toda semana", quinzenal: "a cada 2 semanas", mensal: "a cada 4 semanas" };

/**
 * Recorrência no detalhe do atendimento: mostra a série (se houver) e deixa
 * transformar um atendimento normal em série ou acrescentar mais datas.
 */
export function RecorrenciaBloco({
  agendamentoId,
  inicioISO,
  onAtualizado,
}: {
  agendamentoId: string;
  inicioISO: string;
  onAtualizado: () => void;
}) {
  const [serie, setSerie] = useState<InfoSerie | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [regra, setRegra] = useState<Regra>("semanal");
  const [vezes, setVezes] = useState("4");
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelado = false;
    serieDoAgendamento(agendamentoId).then((r) => {
      if (cancelado || "error" in r) return;
      setSerie(r);
      if (r.regraDetectada) setRegra(r.regraDetectada);
    });
    return () => {
      cancelado = true;
    };
  }, [agendamentoId]);

  const ativas = (serie?.datas ?? []).filter((d) => d.status !== "cancelado");
  const temSerie = !!serie?.recorrenciaId && ativas.length > 0;
  const ultima = ativas.length ? ativas[ativas.length - 1].inicio : inicioISO;

  // Prévia das datas novas (o servidor recalcula; aqui é só para conferir).
  const baseDaPrevia = DateTime.fromISO(ultima > inicioISO ? ultima : inicioISO).setZone(ZONE);
  const previa = Array.from({ length: Number(vezes) || 0 }, (_, i) => baseDaPrevia.plus({ weeks: SEMANAS[regra] * (i + 1) }));

  function confirmar() {
    startTransition(async () => {
      const r = await repetirAgendamento(agendamentoId, { regra, vezes: Number(vezes) });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success(`${r.criados} data${r.criados === 1 ? "" : "s"} ${temSerie ? "acrescentada" : "criada"}${r.criados === 1 ? "" : "s"} na série.`);
      for (const aviso of r.avisos) toast.warning(aviso);
      // Fecha o formulário só com a série nova já carregada (sem piscar "avulso").
      const novo = await serieDoAgendamento(agendamentoId);
      if (!("error" in novo)) setSerie(novo);
      setAbrindo(false);
      onAtualizado();
    });
  }

  if (!serie) return null;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium">
          <Repeat size={15} className="text-primary" /> Recorrência
        </span>
        {!abrindo && (
          <Button size="sm" variant="outline" onClick={() => setAbrindo(true)}>
            {temSerie ? "Adicionar mais datas" : "Repetir este atendimento"}
          </Button>
        )}
      </div>

      {temSerie ? (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            Faz parte de uma série com {ativas.length} data{ativas.length === 1 ? "" : "s"}
            {serie.regraDetectada ? `, ${ROTULO[serie.regraDetectada]}` : ""}. Última:{" "}
            {DateTime.fromISO(ultima).setZone(ZONE).setLocale("pt-BR").toFormat("dd/LL")}.
          </span>
          <div className="flex flex-wrap gap-1">
            {ativas.map((d) => {
              const passou = DateTime.fromISO(d.inicio) < DateTime.now();
              const esta = d.id === agendamentoId;
              return (
                <span
                  key={d.id}
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                    esta ? "bg-primary text-primary-foreground" : passou ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"
                  )}
                >
                  {DateTime.fromISO(d.inicio).setZone(ZONE).toFormat("dd/LL")}
                </span>
              );
            })}
          </div>
        </div>
      ) : (
        !abrindo && <span className="text-xs text-muted-foreground">Atendimento avulso. Dá para repetir no mesmo horário.</span>
      )}

      {abrindo && (
        <div className="flex flex-col gap-2 border-t border-border pt-2">
          <div className="grid grid-cols-2 gap-2">
            <FormSelect
              value={regra}
              onValueChange={(v) => setRegra(v as Regra)}
              options={[
                { value: "semanal", label: "Toda semana" },
                { value: "quinzenal", label: "A cada 2 semanas" },
                { value: "mensal", label: "A cada 4 semanas" },
              ]}
            />
            <FormSelect
              value={vezes}
              onValueChange={setVezes}
              options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} data${i ? "s" : ""} a mais` }))}
            />
          </div>
          <span className="text-xs text-muted-foreground">
            Mesmo horário, serviço, extras, valor, leva e traz e lembretes. Com plano, usa o crédito de cada mês (sem
            crédito, entra como avulso). Datas lotadas são puladas e avisadas.
          </span>
          <div className="flex flex-wrap gap-1">
            {previa.map((d) => (
              <span key={d.toISO()} className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-primary">
                {d.setLocale("pt-BR").toFormat("ccc dd/LL HH:mm")}
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={confirmar} disabled={isPending}>
              {isPending && <Loader2 size={14} className="animate-spin" />} Criar {previa.length} data{previa.length === 1 ? "" : "s"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAbrindo(false)} disabled={isPending}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
