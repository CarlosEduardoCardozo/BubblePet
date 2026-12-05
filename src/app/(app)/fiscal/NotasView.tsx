"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Ban, FileCode2, FileText, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { FormSelect } from "@/components/shared/FormSelect";
import { NotaStatus } from "@/components/fiscal/NotaStatus";
import { FiscalAbas } from "@/components/fiscal/FiscalAbas";
import { formatCentavos } from "@/lib/currency";
import { ROTULO_STATUS, STATUS_NOTA, type StatusNota } from "@/lib/fiscal/montar";
import type { TipoNota } from "@/lib/fiscal/focus-tipos";
import { cancelarNotaFiscal } from "./actions";

export type NotaLinha = {
  id: string;
  tipo: TipoNota;
  status: StatusNota;
  ambiente: "homologacao" | "producao";
  numero: string | null;
  serie: string | null;
  chave: string | null;
  tomador_nome: string | null;
  tomador_documento: string | null;
  valor_centavos: number;
  url_pdf: string | null;
  url_xml: string | null;
  url_consulta: string | null;
  mensagem: string | null;
  criado_em: string;
  cancelada_em: string | null;
  agendamento_id: string | null;
  fechamento_id: string | null;
  venda_id: string | null;
};

const ZONE = "America/Sao_Paulo";

function origem(n: NotaLinha): string {
  if (n.venda_id) return "Venda";
  if (n.fechamento_id) return "Extrato do mês";
  if (n.agendamento_id) return "Atendimento";
  return "";
}

/** Prazo de cancelamento: NFC-e 30 min, NF-e 24 h; NFS-e depende da prefeitura. */
function podeCancelar(n: NotaLinha): boolean {
  if (n.status !== "autorizado") return false;
  const horas = DateTime.now().diff(DateTime.fromISO(n.criado_em), "hours").hours;
  if (n.tipo === "nfce") return horas <= 0.5;
  if (n.tipo === "nfe") return horas <= 24;
  return true;
}

export function NotasView({
  notas,
  ambiente,
  cadastrado,
  filtro,
}: {
  notas: NotaLinha[];
  ambiente: "homologacao" | "producao";
  cadastrado: boolean;
  filtro: { tipo: string; status: string };
}) {
  const router = useRouter();
  const [cancelando, setCancelando] = useState<NotaLinha | null>(null);
  const [justificativa, setJustificativa] = useState("");
  const [isPending, startTransition] = useTransition();

  const autorizadas = notas.filter((n) => n.status === "autorizado");
  const totalAutorizado = autorizadas.reduce((s, n) => s + n.valor_centavos, 0);

  function filtrar(campo: "tipo" | "status", valor: string) {
    const p = new URLSearchParams({ ...filtro, [campo]: valor === "todos" ? "" : valor });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    router.push(`/fiscal${p.size ? `?${p}` : ""}`);
  }

  function confirmarCancelamento() {
    if (!cancelando) return;
    const nota = cancelando;
    startTransition(async () => {
      const r = await cancelarNotaFiscal(nota.id, justificativa);
      if ("error" in r) toast.error(r.error);
      else {
        toast.success("Nota cancelada.");
        setCancelando(null);
        setJustificativa("");
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Notas fiscais"
        description={`${autorizadas.length} autorizada${autorizadas.length === 1 ? "" : "s"} · ${formatCentavos(totalAutorizado)}${
          ambiente === "homologacao" ? " · ambiente de homologação (teste)" : ""
        }`}
        action={
          <Button variant="outline" nativeButton={false} render={<Link href="/configuracoes/fiscal" />}>
            <Settings size={16} /> Configuração fiscal
          </Button>
        }
      />

      <FiscalAbas atual="emitidas" />

      {!cadastrado && (
        <p className="rounded-xl bg-warning/15 px-4 py-3 text-sm font-medium text-warning-foreground">
          Falta cadastrar a empresa e o certificado.{" "}
          <Link href="/configuracoes/fiscal" className="underline">
            Abrir configuração fiscal
          </Link>
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <FormSelect
          value={filtro.tipo || "todos"}
          onValueChange={(v) => filtrar("tipo", v)}
          className="w-48"
          options={[
            { value: "todos", label: "Todos os tipos" },
            { value: "servico", label: "Nota de serviço" },
            { value: "nfce", label: "Cupom (NFC-e)" },
            { value: "nfe", label: "NF-e" },
          ]}
        />
        <FormSelect
          value={filtro.status || "todos"}
          onValueChange={(v) => filtrar("status", v)}
          className="w-52"
          options={[{ value: "todos", label: "Todas as situações" }, ...STATUS_NOTA.map((s) => ({ value: s, label: ROTULO_STATUS[s] }))]}
        />
      </div>

      {notas.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="Nenhuma nota por aqui"
          description="As notas aparecem aqui quando você emite pelo atendimento, pelo extrato do mês ou pela venda."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {notas.map((n) => (
            <div key={n.id} className="glass flex flex-col gap-2 rounded-card p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{formatCentavos(n.valor_centavos)}</span>
                  <span className="text-sm text-muted-foreground">
                    {n.tomador_nome ?? "Consumidor"}
                    {n.tomador_documento ? ` · ${n.tomador_documento}` : ""}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {DateTime.fromISO(n.criado_em).setZone(ZONE).setLocale("pt-BR").toFormat("dd/LL/yyyy HH:mm")} · {origem(n)}
                  {n.ambiente === "homologacao" ? " · homologação" : ""}
                </span>
                <NotaStatus
                  nota={{ id: n.id, tipo: n.tipo, status: n.status, numero: n.numero, url_pdf: n.url_pdf, mensagem: n.mensagem, criado_em: n.criado_em }}
                />
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {n.url_xml && (
                  <Button size="sm" variant="ghost" nativeButton={false} render={<a href={n.url_xml} target="_blank" rel="noreferrer" />}>
                    <FileCode2 size={14} /> XML
                  </Button>
                )}
                {podeCancelar(n) && (
                  <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setCancelando(n)}>
                    <Ban size={14} /> Cancelar nota
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!cancelando} onOpenChange={(v) => !v && setCancelando(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancelar nota fiscal</DialogTitle>
            <DialogDescription>
              O cancelamento vai para a {cancelando?.tipo === "nfse" || cancelando?.tipo === "nfsen" ? "prefeitura" : "SEFAZ"} e não dá
              para desfazer.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="justificativa">Motivo (mínimo 15 letras)</Label>
            <Textarea
              id="justificativa"
              value={justificativa}
              onChange={(e) => setJustificativa(e.target.value)}
              rows={3}
              maxLength={255}
              placeholder="Ex.: nota emitida com valor errado"
            />
            <span className="text-xs text-muted-foreground">{justificativa.trim().length}/15</span>
          </div>
          <Button variant="destructive" onClick={confirmarCancelamento} disabled={isPending || justificativa.trim().length < 15}>
            Cancelar nota
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
