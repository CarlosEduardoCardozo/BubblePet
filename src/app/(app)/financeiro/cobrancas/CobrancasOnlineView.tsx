"use client";

import { useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Copy, ExternalLink, Plus, RefreshCw, Send, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/shared/PageHeader";
import { CurrencyInput } from "@/components/shared/CurrencyInput";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { formatCentavos, parseCentavos } from "@/lib/currency";
import { cn } from "@/lib/utils";
import {
  cancelarCobrancaAsaas,
  criarLinkPagamento,
  desativarLinkPagamento,
  enviarCobrancaWhatsapp,
  sincronizarCobrancasAsaas,
  type SaudeAsaas,
} from "@/app/(app)/asaas-actions";
import { AvisoSaudeAsaas } from "@/components/asaas/AvisoSaudeAsaas";
import { useAtualizarAoPagar } from "@/hooks/useAtualizarAoPagar";

export type LinkLinha = {
  id: string;
  nome: string;
  valor_centavos: number | null;
  recorrente: boolean;
  url: string;
  ativo: boolean;
  criado_em: string;
};

export type CobrancaLinha = {
  id: string;
  origem: "extrato" | "agendamento" | "assinatura" | "link";
  descricao: string | null;
  valorCentavos: number;
  liquidoCentavos: number | null;
  estornadoCentavos: number;
  status: "pendente" | "pago" | "vencido" | "cancelado" | "estornado";
  vencimento: string | null;
  pagoEm: string | null;
  invoiceUrl: string | null;
  forma: string | null;
  criadoEm: string;
  tutorNome: string | null;
  tutorTemWhatsapp: boolean;
};

const ORIGEM: Record<CobrancaLinha["origem"], string> = {
  extrato: "Extrato",
  agendamento: "Agendamento",
  assinatura: "Mensalidade",
  link: "Link",
};

const STATUS: Record<CobrancaLinha["status"], { rotulo: string; classe: string }> = {
  pendente: { rotulo: "Aguardando", classe: "bg-status-agendado/10 text-status-agendado" },
  pago: { rotulo: "Pago", classe: "bg-status-concluido/10 text-status-concluido" },
  vencido: { rotulo: "Vencido", classe: "bg-status-faltou/10 text-status-faltou" },
  cancelado: { rotulo: "Cancelado", classe: "bg-status-cancelado/10 text-status-cancelado" },
  estornado: { rotulo: "Estornado", classe: "bg-status-cancelado/10 text-status-cancelado" },
};

const FORMA: Record<string, string> = { PIX: "Pix", BOLETO: "Boleto", CREDIT_CARD: "Cartão" };

async function copiar(texto: string) {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success("Link copiado.");
  } catch {
    toast.error("Não foi possível copiar.");
  }
}

function data(iso: string | null, formato = "dd/LL"): string {
  return iso ? DateTime.fromISO(iso).setZone("America/Sao_Paulo").toFormat(formato) : "—";
}

export function CobrancasOnlineView({
  sandbox,
  saude = null,
  links,
  cobrancas,
}: {
  sandbox: boolean;
  saude?: SaudeAsaas;
  links: LinkLinha[];
  cobrancas: CobrancaLinha[];
}) {
  const [isPending, startTransition] = useTransition();
  // Pagou pelo Asaas: a tela acompanha sem precisar de F5.
  useAtualizarAoPagar();
  const [criando, setCriando] = useState(false);
  const [nome, setNome] = useState("");
  const [valor, setValor] = useState("");
  const [recorrente, setRecorrente] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [desativando, setDesativando] = useState<LinkLinha | null>(null);
  const [cancelando, setCancelando] = useState<CobrancaLinha | null>(null);

  function reenviar(c: CobrancaLinha) {
    startTransition(async () => {
      const r = await enviarCobrancaWhatsapp(c.id);
      if ("error" in r) toast.error(r.error);
      else toast.success(`Cobrança enviada pro WhatsApp${c.tutorNome ? ` de ${c.tutorNome}` : ""}.`);
    });
  }

  function cancelar() {
    if (!cancelando) return;
    const id = cancelando.id;
    startTransition(async () => {
      const r = await cancelarCobrancaAsaas(id);
      setCancelando(null);
      if ("error" in r) toast.error(r.error);
      else toast.success("Cobrança cancelada no Asaas.");
    });
  }

  function criar(event: React.FormEvent) {
    event.preventDefault();
    setErro(null);
    const valorCentavos = valor.trim() ? parseCentavos(valor) : null;
    if (valor.trim() && valorCentavos == null) {
      setErro("Valor inválido.");
      return;
    }
    startTransition(async () => {
      const r = await criarLinkPagamento({ nome, valorCentavos, recorrente });
      if ("error" in r) {
        setErro(r.error);
        return;
      }
      toast.success("Link criado.");
      setNome("");
      setValor("");
      setRecorrente(false);
      setCriando(false);
    });
  }

  function desativar() {
    if (!desativando) return;
    const id = desativando.id;
    startTransition(async () => {
      const r = await desativarLinkPagamento(id);
      setDesativando(null);
      if ("error" in r) toast.error(r.error);
      else toast.success("Link desativado.");
    });
  }

  function sincronizar() {
    startTransition(async () => {
      const r = await sincronizarCobrancasAsaas();
      if ("error" in r) toast.error(r.error);
      else if (r.atualizadas > 0)
        toast.success(`${r.atualizadas} cobrança${r.atualizadas === 1 ? "" : "s"} atualizada${r.atualizadas === 1 ? "" : "s"} pelo Asaas.`);
      else toast.success(r.verificadas > 0 ? "Tudo em dia: nenhuma mudança no Asaas." : "Nenhuma cobrança em aberto.");
    });
  }

  const ativos = links.filter((l) => l.ativo);
  const aReceber = cobrancas
    .filter((c) => c.status === "pendente" || c.status === "vencido")
    .reduce((s, c) => s + c.valorCentavos, 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cobranças online"
        description={`Pix, boleto, cartão e links de pagamento pelo Asaas${sandbox ? " (sandbox, teste)" : ""}. Pagou, entra no Caixa sozinho.`}
      />
      <AvisoSaudeAsaas saude={saude} />

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col">
            <h2 className="text-base font-semibold">Links de pagamento</h2>
            <span className="text-sm text-muted-foreground">
              Um link pra mandar pra qualquer cliente: avulso (com ou sem valor) ou mensal recorrente.
            </span>
          </div>
          {!criando && (
            <Button size="sm" onClick={() => setCriando(true)}>
              <Plus size={14} /> Novo link
            </Button>
          )}
        </div>

        {criando && (
          <form onSubmit={criar} className="flex flex-col gap-3 rounded-xl border border-border p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="link-nome">Nome</Label>
                <Input
                  id="link-nome"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex.: Pacote 4 banhos, Sinal de tosa"
                  maxLength={80}
                  required
                  autoFocus
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="link-valor">Valor</Label>
                <CurrencyInput
                  id="link-valor"
                  value={valor}
                  onChange={(e) => setValor(e.target.value)}
                  placeholder={recorrente ? "0,00" : "cliente digita"}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={recorrente}
                onChange={(e) => setRecorrente(e.target.checked)}
                className="size-4 accent-primary"
              />
              Cobrança mensal recorrente (o cliente assina pelo link)
            </label>
            {erro && (
              <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {erro}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setCriando(false)} disabled={isPending}>
                Voltar
              </Button>
              <Button type="submit" disabled={isPending || nome.trim().length < 2}>
                {isPending ? "Criando..." : "Criar link"}
              </Button>
            </div>
          </form>
        )}

        {ativos.length === 0 && !criando ? (
          <p className="text-sm text-muted-foreground">Nenhum link ativo.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {ativos.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="flex flex-col">
                  <span className="font-medium">{l.nome}</span>
                  <span className="text-xs text-muted-foreground">
                    {l.valor_centavos != null ? formatCentavos(l.valor_centavos) : "Valor livre"}
                    {l.recorrente ? " · todo mês" : ""} · criado em {data(l.criado_em, "dd/LL/yyyy")}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <Button size="sm" variant="outline" onClick={() => copiar(l.url)}>
                    <Copy size={14} /> Copiar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    nativeButton={false}
                    render={<a href={l.url} target="_blank" rel="noreferrer" aria-label={`Abrir ${l.nome}`} />}
                  >
                    <ExternalLink size={14} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() => setDesativando(l)}
                    disabled={isPending}
                  >
                    Desativar
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col">
            <h2 className="text-base font-semibold">Últimas cobranças</h2>
            <span className="text-sm text-muted-foreground">
              {aReceber > 0 ? `${formatCentavos(aReceber)} aguardando pagamento.` : "Nada aguardando pagamento."}
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={sincronizar} disabled={isPending}>
            <RefreshCw size={14} className={cn(isPending && "animate-spin")} /> Atualizar status
          </Button>
        </div>
        {cobrancas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma cobrança ainda. Elas aparecem aqui quando você envia um extrato, cobra um agendamento, ativa uma
            mensalidade ou alguém paga um link.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-muted-foreground">
                  <th className="py-2 font-medium">Cobrança</th>
                  <th className="py-2 font-medium">Origem</th>
                  <th className="py-2 font-medium">Vencimento</th>
                  <th className="py-2 text-right font-medium">Valor</th>
                  <th className="py-2 pl-4 font-medium">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cobrancas.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5">
                      <span className="flex flex-col">
                        <span>{c.descricao ?? "—"}</span>
                        {c.tutorNome && <span className="text-xs text-muted-foreground">{c.tutorNome}</span>}
                      </span>
                    </td>
                    <td className="py-2.5 text-muted-foreground">{ORIGEM[c.origem]}</td>
                    <td className="py-2.5 text-muted-foreground">{data(c.vencimento)}</td>
                    <td className="py-2.5 text-right">
                      {formatCentavos(c.valorCentavos)}
                      {c.status === "pago" && c.liquidoCentavos != null && c.liquidoCentavos !== c.valorCentavos && (
                        <span className="block text-xs text-muted-foreground">
                          líquido {formatCentavos(c.liquidoCentavos)}
                        </span>
                      )}
                      {c.status === "pago" && c.estornadoCentavos > 0 && (
                        <span className="block text-xs text-status-faltou">
                          estornado {formatCentavos(c.estornadoCentavos)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pl-4">
                      <span className="flex items-center gap-2">
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS[c.status].classe)}>
                          {STATUS[c.status].rotulo}
                        </span>
                        {c.status === "pago" && (
                          <span className="text-xs text-muted-foreground">
                            {data(c.pagoEm)}
                            {c.forma && FORMA[c.forma] ? ` · ${FORMA[c.forma]}` : ""}
                          </span>
                        )}
                      </span>
                      {(c.status === "pendente" || c.status === "vencido") && (
                        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                          {c.invoiceUrl && (
                            <button
                              type="button"
                              onClick={() => copiar(c.invoiceUrl!)}
                              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                            >
                              <Copy size={12} /> Copiar link
                            </button>
                          )}
                          {c.tutorTemWhatsapp && (
                            <button
                              type="button"
                              onClick={() => reenviar(c)}
                              disabled={isPending}
                              className="flex items-center gap-1 text-xs font-medium text-primary hover:underline disabled:opacity-50"
                            >
                              <Send size={12} /> Reenviar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setCancelando(c)}
                            disabled={isPending}
                            className="flex items-center gap-1 text-xs font-medium text-destructive hover:underline disabled:opacity-50"
                          >
                            <XCircle size={12} /> Cancelar
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={!!cancelando}
        onOpenChange={(o) => !o && setCancelando(null)}
        title="Cancelar a cobrança?"
        description={`${cancelando?.descricao ?? "A cobrança"} sai do Asaas e o link para de aceitar pagamento. Se o cliente já tiver pagado, o status é atualizado em vez de cancelar.`}
        confirmLabel="Cancelar cobrança"
        pendingLabel="Cancelando..."
        onConfirm={cancelar}
        pending={isPending}
      />
      <ConfirmDialog
        open={!!desativando}
        onOpenChange={(o) => !o && setDesativando(null)}
        title={`Desativar “${desativando?.nome ?? ""}”?`}
        description="O link para de aceitar pagamentos. O que já foi pago continua no Caixa."
        confirmLabel="Desativar"
        pendingLabel="Desativando..."
        onConfirm={desativar}
        pending={isPending}
      />
    </div>
  );
}
