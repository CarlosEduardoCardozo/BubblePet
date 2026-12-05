"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { FileText, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROTULO_STATUS, ROTULO_TIPO, type StatusNota } from "@/lib/fiscal/montar";
import type { TipoNota } from "@/lib/fiscal/focus-tipos";
import { atualizarNota } from "@/app/(app)/fiscal/actions";

export type NotaResumo = {
  id: string;
  tipo: TipoNota;
  status: StatusNota;
  numero: string | null;
  url_pdf: string | null;
  mensagem: string | null;
  criado_em: string;
};

export const COR_STATUS: Record<StatusNota, string> = {
  enviando: "bg-muted text-muted-foreground",
  processando_autorizacao: "bg-warning/15 text-warning-foreground",
  autorizado: "bg-success/10 text-success",
  erro_autorizacao: "bg-destructive/10 text-destructive",
  negado: "bg-destructive/10 text-destructive",
  denegado: "bg-destructive/10 text-destructive",
  cancelado: "bg-muted text-muted-foreground line-through",
  erro_cancelamento: "bg-destructive/10 text-destructive",
  falha_envio: "bg-destructive/10 text-destructive",
};

export function mensagemEmissao(status: StatusNota, mensagem: string | null): { tipo: "ok" | "aviso" | "erro"; texto: string } {
  if (status === "autorizado") return { tipo: "ok", texto: "Nota autorizada." };
  if (status === "processando_autorizacao" || status === "enviando")
    return { tipo: "aviso", texto: "Nota enviada. A autorização chega em instantes." };
  return { tipo: "erro", texto: `A nota não foi autorizada: ${mensagem ?? ROTULO_STATUS[status]}` };
}

/** Selo da nota com número, PDF e botão de atualizar (quando ainda processa). */
export function NotaStatus({ nota, compacto = false }: { nota: NotaResumo; compacto?: boolean }) {
  const [isPending, startTransition] = useTransition();
  const podeAtualizar = nota.status !== "autorizado" && nota.status !== "cancelado";

  function atualizar() {
    startTransition(async () => {
      const r = await atualizarNota(nota.id);
      if ("error" in r) toast.error(r.error);
      else {
        const m = mensagemEmissao(r.status, r.mensagem);
        if (m.tipo === "ok") toast.success(m.texto);
        else if (m.tipo === "aviso") toast.info("Ainda processando na prefeitura/SEFAZ.");
        else toast.error(m.texto);
      }
    });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
      <span className={cn("rounded-full px-2 py-0.5 font-semibold", COR_STATUS[nota.status])} title={nota.mensagem ?? undefined}>
        {ROTULO_TIPO[nota.tipo]}
        {nota.numero ? ` nº ${nota.numero}` : ""} · {ROTULO_STATUS[nota.status]}
      </span>
      {nota.url_pdf && nota.status !== "cancelado" && (
        <a href={nota.url_pdf} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
          <FileText size={12} /> {compacto ? "PDF" : "Ver nota"}
        </a>
      )}
      {podeAtualizar && (
        <button
          type="button"
          onClick={atualizar}
          disabled={isPending}
          className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline disabled:opacity-50"
        >
          {isPending ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Atualizar
        </button>
      )}
      {!compacto && nota.mensagem && (nota.status === "erro_autorizacao" || nota.status === "falha_envio" || nota.status === "negado") && (
        <span className="basis-full text-destructive">{nota.mensagem}</span>
      )}
    </span>
  );
}
