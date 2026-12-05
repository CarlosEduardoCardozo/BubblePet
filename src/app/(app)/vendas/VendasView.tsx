"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Ban, Loader2, Minus, Plus, Receipt, ShoppingBag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Combobox } from "@/components/shared/Combobox";
import { FormSelect } from "@/components/shared/FormSelect";
import { CurrencyInput } from "@/components/shared/CurrencyInput";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Alternar } from "@/components/shared/Alternar";
import { NotaStatus, mensagemEmissao, type NotaResumo } from "@/components/fiscal/NotaStatus";
import { DestinatarioNfeDialog } from "@/components/fiscal/DestinatarioNfeDialog";
import { formatCentavos, parseCentavos } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { cancelarVenda, registrarVenda } from "./actions";
import { emitirNotaVenda } from "../fiscal/actions";
import type { Destinatario } from "@/lib/fiscal/montar";

export type { NotaResumo };

export type ProdutoVenda = {
  id: string;
  nome: string;
  estoque: number;
  unidade: string;
  precoCentavos: number | null;
  temNcm: boolean;
};
type TutorVenda = { id: string; nome: string; cpf: string | null; telefone: string | null };
type MetodoVenda = { id: string; descricao: string; tipo: string; maxParcelas: number };
type FiscalVenda = { ativo: boolean; liberado: boolean; nfce: boolean; nfe: boolean };

export type VendaLista = {
  id: string;
  criadoEm: string;
  status: "concluida" | "cancelada";
  totalCentavos: number;
  descontoCentavos: number;
  cliente: string | null;
  documento: string | null;
  metodo: string | null;
  parcelas: number;
  itens: { descricao: string; quantidade: number; totalCentavos: number }[];
  notas: NotaResumo[];
};

type Linha = { produtoId: string; quantidade: number; preco: string };

const ZONE = "America/Sao_Paulo";
const fmtQtd = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ","));

function avisarResultado(r: Awaited<ReturnType<typeof emitirNotaVenda>>) {
  if ("error" in r) {
    toast.error(r.error);
    return;
  }
  const m = mensagemEmissao(r.status, r.mensagem);
  if (m.tipo === "ok") toast.success(m.texto);
  else if (m.tipo === "aviso") toast.info(m.texto);
  else toast.error(m.texto);
}

export function VendasView({
  produtos,
  tutores,
  metodos,
  vendas,
  fiscal,
}: {
  produtos: ProdutoVenda[];
  tutores: TutorVenda[];
  metodos: MetodoVenda[];
  vendas: VendaLista[];
  fiscal: FiscalVenda;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [cancelando, setCancelando] = useState<VendaLista | null>(null);
  const [nfePara, setNfePara] = useState<VendaLista | null>(null);
  const [emitindo, setEmitindo] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const hoje = DateTime.now().setZone(ZONE).startOf("day");
  const deHoje = vendas.filter((v) => v.status === "concluida" && DateTime.fromISO(v.criadoEm) >= hoje);
  const totalHoje = deHoje.reduce((s, v) => s + v.totalCentavos, 0);

  function emitir(venda: VendaLista, tipo: "nfce" | "nfe", destinatario?: Destinatario) {
    setEmitindo(venda.id);
    startTransition(async () => {
      const r = await emitirNotaVenda(venda.id, tipo, destinatario ?? null);
      setEmitindo(null);
      avisarResultado(r);
      if (!("error" in r)) setNfePara(null);
      router.refresh();
    });
  }

  function confirmarCancelamento() {
    if (!cancelando) return;
    const venda = cancelando;
    startTransition(async () => {
      const r = await cancelarVenda(venda.id);
      if ("error" in r) toast.error(r.error);
      else toast.success("Venda cancelada. Os produtos voltaram ao estoque.");
      setCancelando(null);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Vendas"
        description={`Hoje: ${deHoje.length} venda${deHoje.length === 1 ? "" : "s"} · ${formatCentavos(totalHoje)}`}
        action={
          <Button onClick={() => setAberto(true)} disabled={produtos.length === 0}>
            <Plus size={16} /> Nova venda
          </Button>
        }
      />

      {fiscal.liberado && !fiscal.ativo && (
        <p className="rounded-xl bg-warning/15 px-4 py-3 text-sm font-medium text-warning-foreground">
          Para emitir cupom fiscal, complete os dados em{" "}
          <Link href="/configuracoes/fiscal" className="underline">
            Configurações › Notas fiscais
          </Link>
          .
        </p>
      )}

      {produtos.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="Cadastre produtos no estoque"
          description="A venda usa os produtos do estoque e dá baixa sozinha."
          action={
            <Button nativeButton={false} render={<Link href="/estoque" />}>
              Abrir o estoque
            </Button>
          }
        />
      ) : vendas.length === 0 ? (
        <EmptyState icon={ShoppingBag} title="Nenhuma venda ainda" description="Toque em Nova venda para registrar a primeira." />
      ) : (
        <div className="flex flex-col gap-3">
          {vendas.map((v) => {
            const notaViva = v.notas.find((n) => ["autorizado", "processando_autorizacao", "enviando"].includes(n.status));
            return (
              <div key={v.id} className={cn("glass flex flex-col gap-2 rounded-card p-4", v.status === "cancelada" && "opacity-60")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="font-semibold">
                      {formatCentavos(v.totalCentavos)}
                      {v.status === "cancelada" && <span className="ml-2 text-sm font-medium text-destructive">cancelada</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {DateTime.fromISO(v.criadoEm).setZone(ZONE).setLocale("pt-BR").toFormat("dd/LL HH:mm")}
                      {v.metodo ? ` · ${v.metodo}${v.parcelas > 1 ? ` ${v.parcelas}x` : ""}` : ""}
                      {v.cliente ? ` · ${v.cliente}` : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {v.status === "concluida" && fiscal.ativo && !notaViva && (
                      <>
                        {fiscal.nfce && (
                          <Button size="sm" variant="outline" onClick={() => emitir(v, "nfce")} disabled={isPending}>
                            {emitindo === v.id ? <Loader2 size={14} className="animate-spin" /> : <Receipt size={14} />} Cupom fiscal
                          </Button>
                        )}
                        {fiscal.nfe && (
                          <Button size="sm" variant="outline" onClick={() => setNfePara(v)} disabled={isPending}>
                            <Receipt size={14} /> NF-e
                          </Button>
                        )}
                      </>
                    )}
                    {v.status === "concluida" && (
                      <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setCancelando(v)} disabled={isPending}>
                        <Ban size={14} /> Cancelar venda
                      </Button>
                    )}
                  </div>
                </div>
                <ul className="text-sm text-muted-foreground">
                  {v.itens.map((i, k) => (
                    <li key={k}>
                      {fmtQtd(i.quantidade)}× {i.descricao} · {formatCentavos(i.totalCentavos)}
                    </li>
                  ))}
                  {v.descontoCentavos > 0 && <li>Desconto: −{formatCentavos(v.descontoCentavos)}</li>}
                </ul>
                {v.notas.length > 0 && (
                  <div className="flex flex-col gap-1">
                    {v.notas.map((n) => (
                      <NotaStatus key={n.id} nota={n} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <NovaVendaSheet
        aberto={aberto}
        onClose={() => setAberto(false)}
        produtos={produtos}
        tutores={tutores}
        metodos={metodos}
        fiscal={fiscal}
        onVendida={() => router.refresh()}
      />

      <ConfirmDialog
        open={!!cancelando}
        onOpenChange={(v) => !v && setCancelando(null)}
        title="Cancelar esta venda?"
        description="Os produtos voltam ao estoque e a entrada sai do caixa."
        confirmLabel="Cancelar venda"
        onConfirm={confirmarCancelamento}
        pending={isPending}
      />

      {nfePara && (
        <DestinatarioNfeDialog
          key={nfePara.id}
          aberto
          inicial={{ nome: nfePara.cliente ?? "", documento: nfePara.documento ?? "" }}
          enviando={isPending}
          onClose={() => setNfePara(null)}
          onConfirmar={(d) => emitir(nfePara, "nfe", d)}
        />
      )}
    </div>
  );
}

function NovaVendaSheet({
  aberto,
  onClose,
  produtos,
  tutores,
  metodos,
  fiscal,
  onVendida,
}: {
  aberto: boolean;
  onClose: () => void;
  produtos: ProdutoVenda[];
  tutores: TutorVenda[];
  metodos: MetodoVenda[];
  fiscal: FiscalVenda;
  onVendida: () => void;
}) {
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [busca, setBusca] = useState("");
  const [tutorId, setTutorId] = useState("");
  const [clienteNome, setClienteNome] = useState("");
  const [documento, setDocumento] = useState("");
  const [desconto, setDesconto] = useState("");
  const [metodoId, setMetodoId] = useState(metodos[0]?.id ?? "");
  const [parcelas, setParcelas] = useState("1");
  const [emitirCupom, setEmitirCupom] = useState(fiscal.ativo && fiscal.nfce);
  const [isPending, startTransition] = useTransition();

  const porId = useMemo(() => new Map(produtos.map((p) => [p.id, p])), [produtos]);
  const metodo = metodos.find((m) => m.id === metodoId);
  const subtotal = linhas.reduce((s, l) => s + Math.round((parseCentavos(l.preco) ?? 0) * l.quantidade), 0);
  const descontoCentavos = parseCentavos(desconto) ?? 0;
  const total = Math.max(0, subtotal - descontoCentavos);
  const semNcm = linhas.filter((l) => !porId.get(l.produtoId)?.temNcm).map((l) => porId.get(l.produtoId)?.nome ?? "");

  function limpar() {
    setLinhas([]);
    setBusca("");
    setTutorId("");
    setClienteNome("");
    setDocumento("");
    setDesconto("");
    setParcelas("1");
    setEmitirCupom(fiscal.ativo && fiscal.nfce);
  }

  function adicionar(produtoId: string) {
    if (!produtoId) return;
    const p = porId.get(produtoId);
    if (!p) return;
    setLinhas((atual) => {
      const ja = atual.find((l) => l.produtoId === produtoId);
      if (ja) return atual.map((l) => (l.produtoId === produtoId ? { ...l, quantidade: l.quantidade + 1 } : l));
      return [...atual, { produtoId, quantidade: 1, preco: p.precoCentavos ? (p.precoCentavos / 100).toFixed(2).replace(".", ",") : "" }];
    });
    setBusca("");
  }

  function escolherTutor(id: string) {
    setTutorId(id);
    const t = tutores.find((x) => x.id === id);
    if (t) {
      setClienteNome("");
      setDocumento(t.cpf ?? "");
    }
  }

  function vender() {
    if (linhas.length === 0) return toast.error("Adicione pelo menos um produto.");
    if (linhas.some((l) => parseCentavos(l.preco) == null)) return toast.error("Informe o preço de todos os produtos.");
    if (!metodoId) return toast.error("Escolha a forma de pagamento.");
    if (descontoCentavos > subtotal) return toast.error("O desconto passa do valor da venda.");
    startTransition(async () => {
      const r = await registrarVenda({
        itens: linhas.map((l) => ({ produtoId: l.produtoId, quantidade: l.quantidade, precoUnitarioCentavos: parseCentavos(l.preco) ?? 0 })),
        tutorId: tutorId || null,
        clienteNome: tutorId ? "" : clienteNome,
        clienteDocumento: documento,
        descontoCentavos,
        metodoId,
        parcelas: Number(parcelas) || 1,
        observacao: "",
      });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success(`Venda de ${formatCentavos(total)} registrada.`);
      if (r.avisoCaixa) toast.warning(r.avisoCaixa);
      if (emitirCupom && semNcm.length === 0) {
        avisarResultado(await emitirNotaVenda(r.vendaId, "nfce"));
      } else if (emitirCupom) {
        toast.warning("Cupom não emitido: há produtos sem NCM. Cadastre no estoque e emita pela lista.");
      }
      limpar();
      onClose();
      onVendida();
    });
  }

  return (
    <Sheet open={aberto} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Nova venda</SheetTitle>
          <SheetDescription>Os produtos saem do estoque e o valor entra no caixa.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="venda-produto">Produto</Label>
            <Combobox
              id="venda-produto"
              value={busca}
              onValueChange={adicionar}
              placeholder="Buscar produto do estoque..."
              searchPlaceholder="Nome, marca..."
              emptyLabel="Nenhum produto com esse nome"
              options={produtos.map((p) => ({
                value: p.id,
                label: p.nome,
                hint: `${fmtQtd(p.estoque)} ${p.unidade} em estoque${p.precoCentavos ? ` · ${formatCentavos(p.precoCentavos)}` : ""}`,
              }))}
            />
          </div>

          {linhas.length > 0 && (
            <div className="flex flex-col gap-2">
              {linhas.map((l) => {
                const p = porId.get(l.produtoId);
                const acima = !!p && l.quantidade > p.estoque;
                return (
                  <div key={l.produtoId} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-medium">{p?.nome}</span>
                      <button
                        type="button"
                        onClick={() => setLinhas((a) => a.filter((x) => x.produtoId !== l.produtoId))}
                        className="text-muted-foreground hover:text-destructive"
                        aria-label="Tirar produto"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          onClick={() =>
                            setLinhas((a) => a.map((x) => (x.produtoId === l.produtoId ? { ...x, quantidade: Math.max(1, x.quantidade - 1) } : x)))
                          }
                          aria-label="Menos um"
                        >
                          <Minus size={14} />
                        </Button>
                        <Input
                          value={fmtQtd(l.quantidade)}
                          onChange={(e) => {
                            const n = Number(e.target.value.replace(",", "."));
                            if (Number.isFinite(n) && n > 0)
                              setLinhas((a) => a.map((x) => (x.produtoId === l.produtoId ? { ...x, quantidade: n } : x)));
                          }}
                          className="h-8 w-16 text-center"
                          inputMode="decimal"
                          aria-label="Quantidade"
                        />
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          onClick={() => setLinhas((a) => a.map((x) => (x.produtoId === l.produtoId ? { ...x, quantidade: x.quantidade + 1 } : x)))}
                          aria-label="Mais um"
                        >
                          <Plus size={14} />
                        </Button>
                      </div>
                      <CurrencyInput
                        value={l.preco}
                        onChange={(e) => setLinhas((a) => a.map((x) => (x.produtoId === l.produtoId ? { ...x, preco: e.target.value } : x)))}
                        className="h-8"
                        aria-label="Preço unitário"
                      />
                    </div>
                    {acima && <span className="text-xs text-destructive">Estoque tem só {fmtQtd(p!.estoque)}.</span>}
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="venda-metodo">Pagamento</Label>
              <FormSelect
                id="venda-metodo"
                value={metodoId}
                onValueChange={(v) => {
                  setMetodoId(v);
                  setParcelas("1");
                }}
                options={metodos.map((m) => ({ value: m.id, label: m.descricao }))}
              />
            </div>
            {metodo && metodo.maxParcelas > 1 ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="venda-parcelas">Parcelas</Label>
                <FormSelect
                  id="venda-parcelas"
                  value={parcelas}
                  onValueChange={setParcelas}
                  options={Array.from({ length: metodo.maxParcelas }, (_, i) => ({ value: String(i + 1), label: `${i + 1}x` }))}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="venda-desconto">Desconto</Label>
                <CurrencyInput id="venda-desconto" value={desconto} onChange={(e) => setDesconto(e.target.value)} />
              </div>
            )}
          </div>
          {metodo && metodo.maxParcelas > 1 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="venda-desconto2">Desconto</Label>
              <CurrencyInput id="venda-desconto2" value={desconto} onChange={(e) => setDesconto(e.target.value)} />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="venda-cliente">
              Cliente <span className="font-normal text-muted-foreground">(opcional)</span>
            </Label>
            <Combobox
              id="venda-cliente"
              value={tutorId}
              onValueChange={escolherTutor}
              placeholder="Cliente cadastrado..."
              searchPlaceholder="Nome do cliente"
              emptyLabel="Nenhum cliente com esse nome"
              options={tutores.map((t) => ({ value: t.id, label: t.nome, hint: t.cpf ? `CPF ${t.cpf}` : undefined }))}
            />
            {!tutorId && (
              <Input value={clienteNome} onChange={(e) => setClienteNome(e.target.value)} placeholder="Ou só o nome (avulso)" maxLength={120} />
            )}
            <Input
              value={documento}
              onChange={(e) => setDocumento(e.target.value)}
              placeholder="CPF ou CNPJ na nota (opcional)"
              inputMode="numeric"
              maxLength={18}
            />
          </div>

          {fiscal.ativo && fiscal.nfce && (
            <label className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
              <span className="flex flex-col">
                <span className="font-medium">Emitir cupom fiscal (NFC-e)</span>
                <span className={cn("text-xs", semNcm.length ? "text-destructive" : "text-muted-foreground")}>
                  {semNcm.length ? `Sem NCM: ${semNcm.join(", ")}` : "Sai junto com a venda."}
                </span>
              </span>
              <Alternar ligado={emitirCupom} onChange={setEmitirCupom} rotulo="Emitir cupom fiscal" />
            </label>
          )}

          <div className="flex flex-col gap-1 rounded-xl bg-primary/5 px-3 py-2 text-sm">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatCentavos(subtotal)}</span>
            </div>
            {descontoCentavos > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <span>Desconto</span>
                <span>−{formatCentavos(descontoCentavos)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-1 font-semibold">
              <span>Total</span>
              <span>{formatCentavos(total)}</span>
            </div>
          </div>
        </div>
        <SheetFooter className="flex-row justify-end">
          <Button variant="outline" onClick={onClose} disabled={isPending}>
            Fechar
          </Button>
          <Button onClick={vender} disabled={isPending || linhas.length === 0}>
            {isPending && <Loader2 size={16} className="animate-spin" />} Concluir venda
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
