"use client";

import { useEffect, useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { createClient } from "@/lib/supabase/client";
import { ativarMensalidadeAsaas, pararMensalidadeAsaas, statusAsaas } from "@/app/(app)/asaas-actions";

async function buscarEstado(assinaturaId: string) {
  const [status, { data }] = await Promise.all([
    statusAsaas(),
    createClient().from("assinaturas").select("asaas_subscription_id").eq("id", assinaturaId).maybeSingle(),
  ]);
  return { conectado: status.conectado, subscriptionId: (data?.asaas_subscription_id as string | null) ?? null };
}

/**
 * Mensalidade do plano cobrada todo mês pelo Asaas (assinatura recorrente).
 * Enquanto ativa, a mensalidade sai do extrato do tutor — quem cobra é o
 * Asaas, e cada pagamento entra no Caixa pelo webhook.
 */
export function MensalidadeAsaas({ assinaturaId }: { assinaturaId: string }) {
  const [isPending, startTransition] = useTransition();
  const [estado, setEstado] = useState<{ conectado: boolean; subscriptionId: string | null } | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [vencimento, setVencimento] = useState(
    DateTime.now().setZone("America/Sao_Paulo").plus({ days: 3 }).toISODate()!
  );
  const [pedirCpf, setPedirCpf] = useState(false);
  const [cpf, setCpf] = useState("");
  const [confirmarParar, setConfirmarParar] = useState(false);

  async function carregar() {
    setEstado(await buscarEstado(assinaturaId));
  }

  useEffect(() => {
    let cancelado = false;
    (async () => {
      const novo = await buscarEstado(assinaturaId);
      if (!cancelado) setEstado(novo);
    })();
    return () => {
      cancelado = true;
    };
  }, [assinaturaId]);

  if (!estado?.conectado) return null;

  function ativar() {
    startTransition(async () => {
      const r = await ativarMensalidadeAsaas(assinaturaId, vencimento, pedirCpf ? cpf : undefined);
      if ("error" in r) {
        toast.error(r.error);
        if ("precisaCpf" in r && r.precisaCpf) setPedirCpf(true);
        return;
      }
      toast.success("Mensalidade recorrente ativada no Asaas. Ela sai do extrato do mês.");
      setAbrindo(false);
      setPedirCpf(false);
      await carregar();
    });
  }

  function parar() {
    startTransition(async () => {
      const r = await pararMensalidadeAsaas(assinaturaId);
      setConfirmarParar(false);
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success("Cobrança recorrente parada. A mensalidade volta pro extrato.");
      await carregar();
    });
  }

  if (estado.subscriptionId) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border px-2.5 py-1.5 text-xs">
        <span className="flex items-center gap-1.5">
          <Repeat size={12} className="text-primary" />
          Mensalidade cobrada todo mês pelo Asaas
        </span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => setConfirmarParar(true)}
          disabled={isPending}
        >
          Parar
        </Button>
        <ConfirmDialog
          open={confirmarParar}
          onOpenChange={setConfirmarParar}
          title="Parar a cobrança recorrente?"
          description="As cobranças em aberto dessa assinatura somem do Asaas (as pagas ficam). A mensalidade volta a entrar no extrato do tutor."
          confirmLabel="Parar"
          pendingLabel="Parando..."
          onConfirm={parar}
          pending={isPending}
        />
      </div>
    );
  }

  if (!abrindo) {
    return (
      <button
        type="button"
        onClick={() => setAbrindo(true)}
        className="flex items-center gap-1 self-start text-xs font-medium text-primary hover:underline"
      >
        <Repeat size={12} /> Cobrar a mensalidade todo mês pelo Asaas
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-2.5 text-xs">
      <span className="font-medium">Cobrança recorrente no Asaas</span>
      <span className="text-muted-foreground">
        O tutor recebe a cobrança todo mês (Pix, boleto ou cartão). Pagou, entra no Caixa sozinho.
      </span>
      <label className="flex items-center gap-2">
        Primeiro vencimento
        <Input
          type="date"
          value={vencimento}
          onChange={(e) => setVencimento(e.target.value)}
          className="h-7 w-40 text-xs"
        />
      </label>
      {pedirCpf && (
        <label className="flex items-center gap-2">
          CPF do tutor
          <Input
            inputMode="numeric"
            value={cpf}
            onChange={(e) => setCpf(e.target.value)}
            placeholder="000.000.000-00"
            className="h-7 w-40 text-xs"
            autoFocus
          />
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="xs" variant="ghost" onClick={() => setAbrindo(false)} disabled={isPending}>
          Voltar
        </Button>
        <Button type="button" size="xs" onClick={ativar} disabled={isPending || (pedirCpf && !cpf.trim())}>
          {isPending ? "Ativando..." : "Ativar"}
        </Button>
      </div>
    </div>
  );
}
