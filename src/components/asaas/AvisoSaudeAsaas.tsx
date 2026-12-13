"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { consertarWebhookAsaas, reprocessarEventosAsaas, type SaudeAsaas } from "@/app/(app)/asaas-actions";

const WEBHOOK: Record<string, string> = {
  pausado:
    "O Asaas pausou os avisos de pagamento depois de falhas seguidas. Enquanto isso, o que for pago não muda de status sozinho.",
  desligado: "Os avisos de pagamento (webhook) estão desligados no Asaas. O que for pago não muda de status sozinho.",
  ausente: "O aviso de pagamento (webhook) não está cadastrado no Asaas. O que for pago não muda de status sozinho.",
};

/**
 * Problemas da integração que o petshop resolve com um clique: fila do
 * webhook pausada/desligada/sumida e avisos de pagamento que deram erro.
 * Não mostra nada quando está tudo certo.
 */
export function AvisoSaudeAsaas({ saude }: { saude: SaudeAsaas }) {
  const [isPending, startTransition] = useTransition();
  if (!saude) return null;
  const problemaWebhook = WEBHOOK[saude.webhook];
  if (!problemaWebhook && saude.eventosComErro === 0) return null;

  function consertar() {
    startTransition(async () => {
      const r = await consertarWebhookAsaas();
      if ("error" in r) toast.error(r.error);
      else if (r.aviso) toast.warning(r.aviso, { duration: 10000 });
      else toast.success("Avisos de pagamento reativados.");
    });
  }

  function reprocessar() {
    startTransition(async () => {
      const r = await reprocessarEventosAsaas();
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      if (r.comErro > 0) {
        toast.warning(
          `${r.reprocessados} resolvido${r.reprocessados === 1 ? "" : "s"}, ${r.comErro} ainda com erro: ${r.ultimoErro ?? ""}`,
          { duration: 12000 }
        );
      } else {
        toast.success(`${r.reprocessados} aviso${r.reprocessados === 1 ? "" : "s"} de pagamento processado${r.reprocessados === 1 ? "" : "s"}.`);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-sun/40 bg-sun/15 px-4 py-3 text-sm text-[#5c3d00]">
      {problemaWebhook && (
        <div className="flex flex-wrap items-center gap-3">
          <AlertTriangle size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">{problemaWebhook}</span>
          <Button size="sm" variant="outline" onClick={consertar} disabled={isPending}>
            Reativar avisos
          </Button>
        </div>
      )}
      {saude.eventosComErro > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <AlertTriangle size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">
            {saude.eventosComErro} aviso{saude.eventosComErro === 1 ? "" : "s"} de pagamento do Asaas não{" "}
            {saude.eventosComErro === 1 ? "foi processado" : "foram processados"} (por exemplo, faltava um caixa).
          </span>
          <Button size="sm" variant="outline" onClick={reprocessar} disabled={isPending}>
            <RefreshCw size={14} className={isPending ? "animate-spin" : undefined} /> Processar de novo
          </Button>
        </div>
      )}
    </div>
  );
}
