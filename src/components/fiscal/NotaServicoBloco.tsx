"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Loader2, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotaStatus, mensagemEmissao, type NotaResumo } from "./NotaStatus";

const VIVA = ["autorizado", "processando_autorizacao", "enviando"];

/** Nota de serviço de um atendimento ou extrato: botão de emitir e as notas já feitas. */
export function NotaServicoBloco({
  notas,
  emitir,
  onAtualizado,
  rotulo = "Emitir nota de serviço",
  compacto = false,
}: {
  notas: NotaResumo[];
  emitir: () => Promise<{ error: string } | { success: true; status: NotaResumo["status"]; mensagem: string | null }>;
  onAtualizado: () => void;
  rotulo?: string;
  compacto?: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const temViva = notas.some((n) => VIVA.includes(n.status));

  function clicar() {
    startTransition(async () => {
      const r = await emitir();
      if ("error" in r) toast.error(r.error);
      else {
        const m = mensagemEmissao(r.status, r.mensagem);
        if (m.tipo === "ok") toast.success(m.texto);
        else if (m.tipo === "aviso") toast.info(m.texto);
        else toast.error(m.texto);
      }
      onAtualizado();
    });
  }

  return (
    <div className={compacto ? "flex flex-col gap-1" : "flex flex-col gap-2 rounded-xl border border-border p-3 text-sm"}>
      {!compacto && (
        <span className="flex items-center gap-1.5 font-medium">
          <Receipt size={15} className="text-primary" /> Nota fiscal
        </span>
      )}
      {notas.map((n) => (
        <NotaStatus key={n.id} nota={n} compacto={compacto} />
      ))}
      {!temViva && (
        <Button size="sm" variant="outline" onClick={clicar} disabled={isPending} className="self-start">
          {isPending ? <Loader2 size={14} className="animate-spin" /> : <Receipt size={14} />} {rotulo}
        </Button>
      )}
    </div>
  );
}
