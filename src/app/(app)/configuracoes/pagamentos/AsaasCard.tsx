"use client";

import { useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, Link2Off, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import {
  atualizarVencimentoAsaas,
  conectarAsaas,
  desconectarAsaas,
  type StatusAsaas,
} from "@/app/(app)/asaas-actions";

/**
 * Conta Asaas do petshop: cola a chave de API e o BubblePet passa a gerar
 * Pix, boleto, link de pagamento e mensalidade recorrente. O webhook avisa
 * quando o cliente paga e o valor entra no Caixa sozinho.
 */
export function AsaasCard({ status }: { status: StatusAsaas }) {
  const [isPending, startTransition] = useTransition();
  const [chave, setChave] = useState("");
  const [dias, setDias] = useState(String(status.conectado ? status.diasVencimento : 3));
  const [trocando, setTrocando] = useState(false);
  const [confirmarSaida, setConfirmarSaida] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function conectar(event: React.FormEvent) {
    event.preventDefault();
    setErro(null);
    startTransition(async () => {
      const r = await conectarAsaas(chave, Number(dias));
      if ("error" in r) {
        setErro(r.error);
        return;
      }
      setChave("");
      setTrocando(false);
      toast.success("Conta Asaas conectada.", r.aviso ? { description: r.aviso, duration: 10_000 } : undefined);
    });
  }

  function salvarDias() {
    startTransition(async () => {
      const r = await atualizarVencimentoAsaas(Number(dias));
      if ("error" in r) toast.error(r.error);
      else toast.success("Vencimento salvo.");
    });
  }

  function desconectar() {
    startTransition(async () => {
      const r = await desconectarAsaas();
      setConfirmarSaida(false);
      if ("error" in r) toast.error(r.error);
      else toast.success("Conta Asaas desconectada.");
    });
  }

  const formulario = (
    <form onSubmit={conectar} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="asaas-chave">Chave de API do Asaas</Label>
        <Input
          id="asaas-chave"
          type="password"
          autoComplete="off"
          placeholder="$aact_prod_..."
          value={chave}
          onChange={(e) => setChave(e.target.value)}
          required
        />
        <p className="text-xs text-muted-foreground">
          No Asaas: Integrações › Chaves de API › Gerar chave. Chave de teste (sandbox) começa com $aact_hmlg_.
        </p>
      </div>
      <div className="flex w-40 flex-col gap-1.5">
        <Label htmlFor="asaas-dias">Vencimento (dias)</Label>
        <Input
          id="asaas-dias"
          type="number"
          min={0}
          max={30}
          value={dias}
          onChange={(e) => setDias(e.target.value)}
        />
      </div>
      {erro && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {status.conectado && (
          <Button type="button" variant="ghost" onClick={() => setTrocando(false)} disabled={isPending}>
            Voltar
          </Button>
        )}
        <Button type="submit" disabled={isPending || !chave.trim()}>
          <PlugZap size={16} /> {isPending ? "Conectando..." : "Conectar conta"}
        </Button>
      </div>
    </form>
  );

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">Cobrança online (Asaas)</h2>
          <p className="text-sm text-muted-foreground">
            Pix, boleto, cartão, link de pagamento e mensalidade recorrente. Quando o cliente paga, o extrato ou o
            agendamento vira pago e o valor entra no Caixa sozinho.
          </p>
        </div>
        <a
          href="https://www.asaas.com"
          target="_blank"
          rel="noreferrer"
          className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Criar conta <ExternalLink size={12} />
        </a>
      </div>

      {!status.conectado || trocando ? (
        formulario
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-3 rounded-xl bg-status-concluido/10 px-3 py-2.5 text-sm">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-status-concluido" />
            <div className="flex flex-col gap-0.5">
              <span className="font-medium">
                Conectado{status.contaNome ? ` a ${status.contaNome}` : ""}
                {status.ambiente === "sandbox" ? " (sandbox, teste)" : ""}
              </span>
              <span className="text-xs text-muted-foreground">
                {status.contaEmail ? `${status.contaEmail} · ` : ""}desde{" "}
                {DateTime.fromISO(status.conectadoEm).setZone("America/Sao_Paulo").toFormat("dd/LL/yyyy")}
              </span>
              {!status.webhookAtivo && (
                <span className="text-xs text-[#8a5a00]">
                  Aviso de pagamento (webhook) não registrado. Conecte de novo pelo app publicado.
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex w-40 flex-col gap-1.5">
              <Label htmlFor="asaas-dias-2">Vencimento (dias)</Label>
              <Input
                id="asaas-dias-2"
                type="number"
                min={0}
                max={30}
                value={dias}
                onChange={(e) => setDias(e.target.value)}
              />
            </div>
            <Button variant="outline" onClick={salvarDias} disabled={isPending}>
              Salvar
            </Button>
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" onClick={() => setTrocando(true)} disabled={isPending}>
                Trocar chave
              </Button>
              <Button
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setConfirmarSaida(true)}
                disabled={isPending}
              >
                <Link2Off size={16} /> Desconectar
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            O cliente precisa ter CPF cadastrado: o Asaas exige pra gerar qualquer cobrança.
          </p>
        </div>
      )}

      <ConfirmDialog
        open={confirmarSaida}
        onOpenChange={setConfirmarSaida}
        title="Desconectar o Asaas?"
        description="O BubblePet para de gerar cobranças e de receber os avisos de pagamento. As cobranças e assinaturas que já existem no Asaas continuam lá."
        confirmLabel="Desconectar"
        pendingLabel="Desconectando..."
        onConfirm={desconectar}
        pending={isPending}
      />
    </section>
  );
}
