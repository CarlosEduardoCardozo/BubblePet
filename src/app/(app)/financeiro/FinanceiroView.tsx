"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  Combine,
  ChevronLeft,
  ChevronRight,
  FileText,
  Landmark,
  Loader2,
  MessageCircle,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  X,
  Wallet,
} from "lucide-react";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { formatCentavos } from "@/lib/currency";
import { formatPhoneBR } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  enviarFechamentos,
  enviarRelatorioDono,
  gerarFechamentos,
  juntarExtratos,
  marcarPago,
  type PagamentoExtrato,
  type ResultadoEnvioLote,
} from "./actions";
import { PagamentoExtratoDialog, type ExtratoAPagar } from "./PagamentoExtratoDialog";
import { NotaServicoBloco } from "@/components/fiscal/NotaServicoBloco";
import type { NotaResumo } from "@/components/fiscal/NotaStatus";
import { emitirNotaExtrato } from "../fiscal/actions";
import type { MetodoPagamento } from "@/lib/pagamentos";
import { useAtualizarAoPagar } from "@/hooks/useAtualizarAoPagar";

const ZONE = "America/Sao_Paulo";
const LOTE = 25;

export type FechamentoRow = {
  id: string;
  tutorId: string;
  tutorNome: string;
  tutorTelefone: string;
  totalCentavos: number;
  /** Quanto foi pago (só quando pago). Diferente do total = pagou a mais/menos. */
  valorPagoCentavos: number | null;
  /** O que faltou já entrou num extrato seguinte. */
  saldoLevado: boolean;
  /** Parte do total que veio de extrato anterior pago a menos. */
  saldoAnteriorCentavos: number;
  petNomes: string[];
  status: "aberto" | "pago";
  servicos: number;
  mensalidades: number;
  enviadoEm: string | null;
  pagoEm: string | null;
  periodoInicio: string | null;
  periodoFim: string | null;
  /** Quantos extratos em aberto o cliente tem neste mês (2+ = dá pra juntar). */
  extratosAbertosDoCliente: number;
  /** Extrato já enviado e o cliente teve banho depois (ex.: do plano). */
  novidadesDepoisDoEnvio: boolean;
  /** NFS-e emitidas para este extrato. */
  notas: NotaResumo[];
};

type Resumo = {
  aFecharCentavos: number;
  clientesAFechar: number;
  aguardandoCentavos: number;
  extratosAguardando: number;
  recebidoCentavos: number;
  atendimentosNoMes: number;
  atendimentosCobertos: number;
  pendentes: number;
};

type Filtro = "todos" | "nao_enviado" | "aguardando" | "pago" | "parcial";

const FILTROS: { valor: Filtro; label: string }[] = [
  { valor: "todos", label: "Todos" },
  { valor: "nao_enviado", label: "Não enviados" },
  { valor: "aguardando", label: "Aguardando pagamento" },
  { valor: "pago", label: "Pagos" },
  { valor: "parcial", label: "Pagos a menos" },
];

function situacaoDe(f: FechamentoRow): Exclude<Filtro, "todos" | "parcial"> {
  if (f.status === "pago") return "pago";
  return f.enviadoEm ? "aguardando" : "nao_enviado";
}

function pagoAMenos(f: FechamentoRow): boolean {
  return f.status === "pago" && f.valorPagoCentavos != null && f.valorPagoCentavos < f.totalCentavos;
}

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function periodoLabel(inicio: string | null, fim: string | null): string {
  if (!inicio || !fim) return "—";
  const i = DateTime.fromISO(inicio).toFormat("dd/LL");
  const f = DateTime.fromISO(fim).toFormat("dd/LL");
  return i === f ? i : `${i} a ${f}`;
}

function MetricCard({
  icon: Icon,
  label,
  value,
  hint,
  destaque,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  hint?: string;
  destaque?: boolean;
}) {
  return (
    <Card size="sm">
      <CardHeader className="flex flex-row items-center justify-between pb-0">
        <CardTitle className="text-xs font-medium text-muted-foreground">{label}</CardTitle>
        <Icon size={16} className="text-primary" />
      </CardHeader>
      <CardContent>
        <div className={cn("text-xl font-semibold tracking-tight", destaque && "text-primary")}>{value}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </CardContent>
    </Card>
  );
}

export function FinanceiroView({
  competencia,
  fechamentos,
  resumo,
  petshop,
  metodos,
  fiscalServico = false,
}: {
  competencia: string;
  fechamentos: FechamentoRow[];
  resumo: Resumo;
  petshop: { temPix: boolean; temTelefone: boolean; whatsappConectado: boolean };
  /** Módulo fiscal com NFS-e pronta: botão de nota em cada extrato. */
  fiscalServico?: boolean;
  metodos: MetodoPagamento[];
}) {
  const router = useRouter();
  // Pagou pelo Asaas: a tela acompanha sem precisar de F5.
  useAtualizarAoPagar();
  const [isPending, startTransition] = useTransition();
  const [pagando, setPagando] = useState<ExtratoAPagar | null>(null);
  const [enviando, setEnviando] = useState<{ feitos: number; total: number } | null>(null);
  const [confirmEnvio, setConfirmEnvio] = useState(false);
  const [enviandoId, setEnviandoId] = useState<string | null>(null);
  const [confirmGerar, setConfirmGerar] = useState(false);
  const [juntando, setJuntando] = useState<FechamentoRow | null>(null);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");

  const mes = DateTime.fromISO(competencia, { zone: ZONE });
  const mesLabel = (() => {
    const t = mes.setLocale("pt-BR").toFormat("LLLL 'de' yyyy");
    return t.charAt(0).toUpperCase() + t.slice(1);
  })();
  const mesAtual = DateTime.now().setZone(ZONE).startOf("month");
  const ehMesAtual = mes.hasSame(mesAtual, "month");

  function irParaMes(delta: number) {
    const alvo = mes.plus({ months: delta });
    router.push(`/financeiro?mes=${alvo.toFormat("yyyy-LL")}`);
  }

  // Gerar antes do fim do mês fecha só o que já aconteceu: o resto do mês vai
  // num segundo extrato. Avisa antes.
  const hoje = DateTime.now().setZone(ZONE);
  const diasParaFimDoMes = Math.floor(hoje.endOf("month").diff(hoje, "days").days);
  const meioDoMes = ehMesAtual && diasParaFimDoMes >= 2;

  function pedirGerar() {
    if (meioDoMes && !confirmGerar) {
      setConfirmGerar(true);
      return;
    }
    gerar();
  }

  function juntar() {
    if (!juntando) return;
    const alvo = juntando;
    startTransition(async () => {
      const r = await juntarExtratos(alvo.tutorId, competencia);
      setJuntando(null);
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success(`Extratos de ${alvo.tutorNome} juntados num só. Confira e envie.`);
      router.refresh();
    });
  }

  function gerar() {
    setConfirmGerar(false);
    startTransition(async () => {
      const r = await gerarFechamentos(competencia);
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      const partes = [];
      if (r.gerados) partes.push(`${r.gerados} extrato${r.gerados === 1 ? "" : "s"} novo${r.gerados === 1 ? "" : "s"}`);
      if (r.atualizados) partes.push(`${r.atualizados} atualizado${r.atualizados === 1 ? "" : "s"}`);
      if (r.removidos) partes.push(`${r.removidos} removido${r.removidos === 1 ? "" : "s"} (nada mais a cobrar)`);
      toast.success(partes.length ? `Fechamento pronto: ${partes.join(", ")}. Revise e envie.` : "Nada a cobrar agora.");
      router.refresh();
    });
  }

  function resumirEnvio(r: ResultadoEnvioLote) {
    if (r.falhas.length === 0) {
      toast.success(`${r.enviados} extrato${r.enviados === 1 ? "" : "s"} enviado${r.enviados === 1 ? "" : "s"} pelo WhatsApp.`);
    } else {
      toast.error(
        `${r.enviados} enviado${r.enviados === 1 ? "" : "s"}, ${r.falhas.length} com falha: ${r.falhas
          .slice(0, 3)
          .map((f) => f.tutorNome)
          .join(", ")}${r.falhas.length > 3 ? "..." : ""}. ${r.falhas[0]?.erro ?? ""}`,
        { duration: 8000 }
      );
    }
    if (r.semAsaas?.length) {
      toast.warning(
        `${r.semAsaas.length} extrato${r.semAsaas.length === 1 ? "" : "s"} foi com a chave Pix, sem link do Asaas: ${r.semAsaas
          .slice(0, 3)
          .map((x) => x.tutorNome)
          .join(", ")}. ${r.semAsaas[0]?.motivo ?? ""}`,
        { duration: 10000 }
      );
    }
  }

  async function enviarLote(ids: string[]) {
    setEnviando({ feitos: 0, total: ids.length });
    const acumulado: ResultadoEnvioLote = { enviados: 0, falhas: [] };
    for (let i = 0; i < ids.length; i += LOTE) {
      const r = await enviarFechamentos(ids.slice(i, i + LOTE));
      acumulado.enviados += r.enviados;
      acumulado.falhas.push(...r.falhas);
      if (r.semAsaas?.length) (acumulado.semAsaas ??= []).push(...r.semAsaas);
      setEnviando({ feitos: Math.min(ids.length, i + LOTE), total: ids.length });
    }
    setEnviando(null);
    resumirEnvio(acumulado);
    router.refresh();
  }

  function enviarTodos() {
    setConfirmEnvio(false);
    const ids = rascunhos.map((f) => f.id);
    if (ids.length === 0) {
      toast.info("Nenhum extrato novo para enviar.");
      return;
    }
    void enviarLote(ids);
  }

  function enviarUm(id: string) {
    setEnviandoId(id);
    startTransition(async () => {
      const r = await enviarFechamentos([id]);
      setEnviandoId(null);
      resumirEnvio(r);
      router.refresh();
    });
  }

  function alternarPago(f: FechamentoRow) {
    if (f.status !== "pago") {
      setPagando({ id: f.id, tutorNome: f.tutorNome, totalCentavos: f.totalCentavos });

      return;
    }
    startTransition(async () => {
      const r = await marcarPago(f.id, false);
      if ("error" in r) toast.error(r.error);
      else toast.success("Extrato reaberto. A entrada saiu do Caixa.");
      router.refresh();
    });
  }

  async function confirmarPagamento(pagamento: PagamentoExtrato): Promise<string | null> {
    if (!pagando) return null;
    const r = await marcarPago(pagando.id, true, pagamento);
    if ("error" in r) return r.error;
    const falta = pagando.totalCentavos - (pagamento.valorCentavos ?? pagando.totalCentavos);
    toast.success(
      falta > 0
        ? `${pagando.tutorNome}: ${formatCentavos(pagamento.valorCentavos!)} lançado no Caixa. Os ${formatCentavos(falta)} que faltam entram no próximo extrato.`
        : `${pagando.tutorNome} marcado como pago e lançado no Caixa.`
    );
    router.refresh();
    return null;
  }

  function enviarRelatorio() {
    startTransition(async () => {
      const r = await enviarRelatorioDono(competencia);
      if ("error" in r) toast.error(r.error);
      else toast.success("Relatório enviado pro WhatsApp do petshop.");
    });
  }

  // Rascunho = gerado e ainda não enviado. "Enviar" em lote só manda estes;
  // reenviar um já enviado é pelo botão da linha.
  const rascunhos = fechamentos.filter((f) => f.status === "aberto" && !f.enviadoEm);
  const ocupado = isPending || !!enviando;

  const termo = semAcento(busca);
  const contagem: Record<Filtro, number> = {
    todos: fechamentos.length,
    nao_enviado: fechamentos.filter((f) => situacaoDe(f) === "nao_enviado").length,
    aguardando: fechamentos.filter((f) => situacaoDe(f) === "aguardando").length,
    pago: fechamentos.filter((f) => situacaoDe(f) === "pago").length,
    parcial: fechamentos.filter(pagoAMenos).length,
  };
  const visiveis = fechamentos.filter((f) => {
    if (filtro === "parcial" ? !pagoAMenos(f) : filtro !== "todos" && situacaoDe(f) !== filtro) return false;
    if (!termo) return true;
    const telefone = f.tutorTelefone.replace(/\D/g, "");
    const digitos = busca.replace(/\D/g, "");
    return (
      semAcento(`${f.tutorNome} ${f.petNomes.join(" ")}`).includes(termo) ||
      (digitos.length >= 4 && telefone.includes(digitos))
    );
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Financeiro"
        description="Junta os banhos que já passaram e ainda não foram cobrados, manda o extrato pelo WhatsApp e controla quem pagou."
        action={
          <div className="flex items-center gap-1 rounded-lg border border-border bg-white p-0.5">
            <Button variant="ghost" size="icon-sm" onClick={() => irParaMes(-1)} aria-label="Mês anterior">
              <ChevronLeft size={16} />
            </Button>
            <span className="min-w-40 text-center text-sm font-medium">{mesLabel}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => irParaMes(1)}
              aria-label="Próximo mês"
              disabled={ehMesAtual}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MetricCard
          icon={Receipt}
          label="A fechar"
          value={formatCentavos(resumo.aFecharCentavos)}
          hint={`${resumo.clientesAFechar} cliente${resumo.clientesAFechar === 1 ? "" : "s"} com algo a cobrar`}
        />
        <MetricCard
          icon={Send}
          label="Aguardando pagamento"
          value={formatCentavos(resumo.aguardandoCentavos)}
          hint={`${resumo.extratosAguardando} extrato${resumo.extratosAguardando === 1 ? "" : "s"} enviado${resumo.extratosAguardando === 1 ? "" : "s"}`}
        />
        <MetricCard
          icon={Wallet}
          label="Recebido"
          value={formatCentavos(resumo.recebidoCentavos)}
          hint={`extratos de ${mesLabel.toLowerCase()} pagos`}
          destaque
        />
        <MetricCard
          icon={Landmark}
          label="Atendimentos no mês"
          value={String(resumo.atendimentosNoMes)}
          hint={`${resumo.atendimentosCobertos} coberto${resumo.atendimentosCobertos === 1 ? "" : "s"} por plano`}
        />
      </div>

      {!petshop.temPix && (
        <p className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-foreground">
          <AlertTriangle size={16} className="shrink-0" />
          <span>
            Sem chave PIX cadastrada — o extrato sai sem instrução de pagamento.{" "}
            <Link href="/configuracoes" className="font-medium underline">
              Cadastrar em Configurações
            </Link>
          </span>
        </p>
      )}

      {resumo.pendentes > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="flex items-start gap-2 text-sm">
            <RefreshCw size={16} className="mt-0.5 shrink-0 text-primary" />
            <span>
              <span className="font-medium">
                {resumo.pendentes} cliente{resumo.pendentes === 1 ? "" : "s"} com banhos ainda não cobrados
              </span>
              <span className="text-muted-foreground">
                {" "}
                — entram todos os atendimentos que já passaram (menos cancelados e faltas) e as mensalidades de planos.
              </span>
            </span>
          </div>
          <Button onClick={pedirGerar} disabled={ocupado}>
            {isPending ? <Loader2 size={16} className="animate-spin" /> : <Receipt size={16} />}
            {rascunhos.length ? "Atualizar fechamento" : "Gerar fechamento"}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {resumo.pendentes === 0 && rascunhos.length > 0 && (
          <Button variant="outline" onClick={pedirGerar} disabled={ocupado}>
            <RefreshCw size={16} /> Recalcular
          </Button>
        )}
        <Button
          onClick={() => setConfirmEnvio(true)}
          disabled={ocupado || rascunhos.length === 0 || !petshop.whatsappConectado}
          title={!petshop.whatsappConectado ? "Conecte o WhatsApp em Configurações" : undefined}
        >
          {enviando ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Enviando {enviando.feitos}/{enviando.total}
            </>
          ) : (
            <>
              <Send size={16} /> Enviar {rascunhos.length > 0 ? `${rascunhos.length} extrato${rascunhos.length === 1 ? "" : "s"} novo${rascunhos.length === 1 ? "" : "s"}` : "extratos"} pelo WhatsApp
            </>
          )}
        </Button>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            variant="outline"
            nativeButton={false}
            render={<a href={`/api/relatorios/${competencia}/pdf`} target="_blank" rel="noreferrer" />}
          >
            <FileText size={16} /> Relatório do mês
          </Button>
          <Button
            variant="outline"
            onClick={enviarRelatorio}
            disabled={ocupado || !petshop.whatsappConectado || !petshop.temTelefone}
            title={
              !petshop.whatsappConectado
                ? "Conecte o WhatsApp em Configurações"
                : !petshop.temTelefone
                  ? "Cadastre o WhatsApp do petshop em Configurações"
                  : undefined
            }
          >
            <MessageCircle size={16} /> Enviar relatório pra mim
          </Button>
        </div>
      </div>

      {fechamentos.length === 0 ? (
        resumo.clientesAFechar > 0 ? (
          <EmptyState
            icon={Receipt}
            title="Nenhum extrato gerado neste mês"
            description={`${resumo.clientesAFechar} cliente${resumo.clientesAFechar === 1 ? " tem" : "s têm"} banhos que já passaram e ainda não foram cobrados. Gere o fechamento pra conferir os valores e enviar.`}
            action={
              <Button onClick={pedirGerar} disabled={ocupado}>
                <Receipt size={16} /> Gerar fechamento
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={Landmark}
            title="Nada a cobrar agora"
            description="Quando um banho marcado na agenda passar, ele aparece aqui pra entrar no próximo fechamento do cliente."
          />
        )
      ) : (
        <>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar tutor, pet ou telefone"
              aria-label="Buscar tutor, pet ou telefone"
              className="pl-9 pr-8"
            />
            {busca && (
              <button
                type="button"
                onClick={() => setBusca("")}
                aria-label="Limpar busca"
                className="absolute right-2 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FILTROS.filter((x) => x.valor !== "parcial" || contagem.parcial > 0).map((x) => (
              <button
                key={x.valor}
                type="button"
                aria-pressed={filtro === x.valor}
                onClick={() => setFiltro(x.valor)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  filtro === x.valor
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-white/70 text-muted-foreground hover:text-foreground dark:bg-white/5"
                )}
              >
                {x.label}
                <span className={cn("rounded-full px-1.5 text-[11px]", filtro === x.valor ? "bg-white/25" : "bg-muted")}>
                  {contagem[x.valor]}
                </span>
              </button>
            ))}
          </div>
        </div>
        {visiveis.length === 0 ? (
          <p className="glass rounded-card px-4 py-8 text-center text-sm text-muted-foreground">
            Nenhum extrato {termo ? "com essa busca" : "nesse filtro"}.{" "}
            <button
              type="button"
              className="text-primary underline"
              onClick={() => {
                setBusca("");
                setFiltro("todos");
              }}
            >
              Ver todos
            </button>
          </p>
        ) : (
        <div className="overflow-hidden rounded-card glass">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead className="hidden sm:table-cell">Período</TableHead>
                <TableHead className="hidden md:table-cell">Itens</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiveis.map((f) => (
                <TableRow key={f.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{f.tutorNome}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatPhoneBR(f.tutorTelefone)}
                        {f.petNomes.length > 0 && ` · ${f.petNomes.join(", ")}`}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm sm:table-cell">
                    {periodoLabel(f.periodoInicio, f.periodoFim)}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                    {[
                      f.mensalidades > 0 && `${f.mensalidades} mensalidade${f.mensalidades === 1 ? "" : "s"}`,
                      f.servicos > 0 && `${f.servicos} banho${f.servicos === 1 ? "" : "s"}`,
                      f.saldoAnteriorCentavos > 0 && "saldo anterior",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{formatCentavos(f.totalCentavos)}</span>
                      {f.saldoAnteriorCentavos > 0 && (
                        <span className="text-[11px] text-muted-foreground">
                          inclui {formatCentavos(f.saldoAnteriorCentavos)} de saldo
                        </span>
                      )}
                      {f.status === "pago" && f.valorPagoCentavos != null && f.valorPagoCentavos !== f.totalCentavos && (
                        <span
                          className={cn(
                            "text-[11px]",
                            f.valorPagoCentavos < f.totalCentavos ? "text-warning-foreground" : "text-success"
                          )}
                        >
                          pagou {formatCentavos(f.valorPagoCentavos)}
                          {f.valorPagoCentavos < f.totalCentavos
                            ? ` · falta ${formatCentavos(f.totalCentavos - f.valorPagoCentavos)} ${f.saldoLevado ? "(no próximo extrato)" : "(vai pro próximo)"}`
                            : ` (+${formatCentavos(f.valorPagoCentavos - f.totalCentavos)})`}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-0.5">
                      {pagoAMenos(f) ? (
                        <Badge variant="secondary" className="bg-warning/15 text-warning-foreground">
                          <Check size={12} /> Pago em parte
                        </Badge>
                      ) : f.status === "pago" ? (
                        <Badge variant="secondary" className="bg-success/10 text-success">
                          <Check size={12} /> Pago
                        </Badge>
                      ) : f.enviadoEm ? (
                        <Badge variant="secondary" className="bg-warning/15 text-warning-foreground">
                          Aguardando pagamento
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Não enviado</Badge>
                      )}
                      <span className="text-[11px] text-muted-foreground">
                        {f.status === "pago" && f.pagoEm
                          ? `pago ${DateTime.fromISO(f.pagoEm).setZone(ZONE).toFormat("dd/LL")}`
                          : f.enviadoEm
                            ? `enviado ${DateTime.fromISO(f.enviadoEm).setZone(ZONE).toFormat("dd/LL HH:mm")}`
                            : "confira e envie"}
                      </span>
                      {fiscalServico && f.totalCentavos > 0 && (
                        <NotaServicoBloco
                          compacto
                          rotulo="Emitir NFS-e"
                          notas={f.notas}
                          emitir={() => emitirNotaExtrato(f.id)}
                          onAtualizado={() => router.refresh()}
                        />
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Ver extrato (PDF)"
                        aria-label={`Ver extrato de ${f.tutorNome}`}
                        nativeButton={false}
                        render={<a href={`/api/fechamentos/${f.id}/pdf`} target="_blank" rel="noreferrer" />}
                      >
                        <FileText size={16} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title={
                          !petshop.whatsappConectado
                            ? "Conecte o WhatsApp em Configurações"
                            : f.enviadoEm
                              ? "Reenviar pelo WhatsApp"
                              : "Enviar pelo WhatsApp"
                        }
                        aria-label={`Enviar extrato de ${f.tutorNome}`}
                        disabled={ocupado || !petshop.whatsappConectado}
                        onClick={() => enviarUm(f.id)}
                      >
                        {enviandoId === f.id ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                      </Button>
                      {f.status === "aberto" && (f.extratosAbertosDoCliente > 1 || f.novidadesDepoisDoEnvio) && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={ocupado}
                          onClick={() => setJuntando(f)}
                          title={
                            f.extratosAbertosDoCliente > 1
                              ? "Esse cliente tem mais de um extrato em aberto"
                              : "Teve banho depois que esse extrato foi enviado"
                          }
                        >
                          <Combine size={14} />
                          {f.extratosAbertosDoCliente > 1 ? "Juntar" : "Incluir novos banhos"}
                        </Button>
                      )}
                      <Button
                        variant={f.status === "pago" ? "ghost" : "outline"}
                        size="sm"
                        disabled={ocupado}
                        onClick={() => alternarPago(f)}
                      >
                        {f.status === "pago" ? (
                          <>
                            <RotateCcw size={14} /> Reabrir
                          </>
                        ) : (
                          <>
                            <Check size={14} /> Marcar pago
                          </>
                        )}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        )}
        </>
      )}

      <ConfirmDialog
        open={confirmGerar}
        onOpenChange={setConfirmGerar}
        title="Fechar antes do fim do mês?"
        description={`Ainda faltam ${diasParaFimDoMes} dias pro mês acabar. O extrato leva só o que já aconteceu até agora; os banhos do resto do mês vão num segundo extrato. Pra mandar um só por cliente, gere no último dia do mês.`}
        confirmLabel="Gerar mesmo assim"
        pendingLabel="Gerando..."
        confirmVariant="default"
        onConfirm={gerar}
        pending={ocupado}
      />
      <ConfirmDialog
        open={!!juntando}
        onOpenChange={(o) => !o && setJuntando(null)}
        title={`Juntar os extratos de ${juntando?.tutorNome ?? "cliente"}?`}
        description="Tudo que está em aberto desse cliente vira um extrato só, com todas as datas e o plano explicado. Se algum já tinha sido enviado, ele volta pra 'Não enviado' — é só reenviar o extrato completo."
        confirmLabel="Juntar"
        pendingLabel="Juntando..."
        confirmVariant="default"
        onConfirm={juntar}
        pending={ocupado}
      />
      <ConfirmDialog
        open={confirmEnvio}
        onOpenChange={setConfirmEnvio}
        title={`Enviar ${rascunhos.length} extrato${rascunhos.length === 1 ? "" : "s"} pelo WhatsApp?`}
        description={`Cada cliente recebe uma mensagem com as datas dos banhos, o total${petshop.temPix ? " e a chave Pix" : ""}, e o PDF logo abaixo. Depois de enviado, o extrato não muda mais — banhos novos vão pro próximo.`}
        confirmLabel="Enviar agora"
        pendingLabel="Enviando..."
        confirmVariant="default"
        onConfirm={enviarTodos}
        pending={ocupado}
      />
      <PagamentoExtratoDialog
        key={pagando?.id ?? "fechado"}
        extrato={pagando}
        metodos={metodos}
        onOpenChange={(o) => !o && setPagando(null)}
        onConfirmar={confirmarPagamento}
      />
    </div>
  );
}
