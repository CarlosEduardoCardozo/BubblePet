"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Ban, Eye, Inbox, Loader2, PackagePlus, RefreshCw, Settings, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { FormSelect } from "@/components/shared/FormSelect";
import { Combobox } from "@/components/shared/Combobox";
import { FiscalAbas } from "@/components/fiscal/FiscalAbas";
import { formatCentavos, parseCentavos } from "@/lib/currency";
import { CATEGORIAS, UNIDADES, formatarQuantidade, rotuloUnidade } from "@/lib/estoque";
import type { DuplicataRecebida } from "@/lib/fiscal/recebidas";
import {
  abrirNotaRecebida,
  buscarNotasRecebidas,
  darCiencia,
  darEntradaNota,
  ignorarNota,
  recusarNota,
  type DetalheNota,
  type ItemComSugestao,
} from "./actions";

export type NotaRecebidaLinha = {
  id: string;
  chave: string;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_documento: string | null;
  valor_centavos: number;
  data_emissao: string | null;
  situacao: string;
  manifestacao: "ciencia" | "confirmacao" | "desconhecimento" | "nao_realizada" | null;
  tipo_nfe: number | null;
  status_entrada: "pendente" | "lancada" | "ignorada";
  entrada_em: string | null;
};

export type ProdutoOpcao = { id: string; nome: string; marca: string | null; unidade: string; ativo: boolean };

const ZONE = "America/Sao_Paulo";

const ROTULO_MANIFESTO: Record<string, string> = {
  ciencia: "Ciência dada",
  confirmacao: "Confirmada na SEFAZ",
  desconhecimento: "Não reconhecida",
  nao_realizada: "Operação não realizada",
};

function data(iso: string | null, formato = "dd/LL/yyyy"): string {
  return iso ? DateTime.fromISO(iso).setZone(ZONE).setLocale("pt-BR").toFormat(formato) : "";
}

function documento(d: string | null): string {
  if (!d) return "";
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return d;
}

export function EntradasView({
  notas,
  produtos,
  filtro,
  pendentes,
  ligado,
  cadastrado,
  desde,
  ultimaBusca,
}: {
  notas: NotaRecebidaLinha[];
  produtos: ProdutoOpcao[];
  filtro: "pendente" | "lancada" | "ignorada" | "todas";
  pendentes: number;
  ligado: boolean;
  cadastrado: boolean;
  desde: string | null;
  ultimaBusca: string | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [aberta, setAberta] = useState<NotaRecebidaLinha | null>(null);
  const [recusando, setRecusando] = useState<NotaRecebidaLinha | null>(null);

  function buscar() {
    startTransition(async () => {
      const r = await buscarNotasRecebidas();
      if ("error" in r) toast.error(r.error);
      else toast.success(r.novas ? `${r.novas} nota${r.novas === 1 ? "" : "s"} nova${r.novas === 1 ? "" : "s"} ou atualizada${r.novas === 1 ? "" : "s"}.` : "Nenhuma nota nova.");
      router.refresh();
    });
  }

  function ignorar(n: NotaRecebidaLinha, voltar: boolean) {
    startTransition(async () => {
      const r = await ignorarNota(n.id, voltar);
      if ("error" in r) toast.error(r.error);
      else toast.success(voltar ? "Nota de volta na fila." : "Nota tirada da fila.");
      router.refresh();
    });
  }

  const descricao = [
    `${pendentes} aguardando entrada`,
    ultimaBusca ? `última busca ${data(ultimaBusca, "dd/LL HH:mm")}` : null,
    desde ? `notas desde ${data(desde)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Notas fiscais"
        description={descricao}
        action={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/configuracoes/fiscal" />}>
              <Settings size={16} /> Configuração
            </Button>
            <Button onClick={buscar} disabled={isPending || !ligado || !cadastrado}>
              {isPending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Buscar notas
            </Button>
          </>
        }
      />

      <FiscalAbas atual="entradas" />

      {(!ligado || !cadastrado) && (
        <p className="rounded-xl bg-warning/15 px-4 py-3 text-sm font-medium text-warning-foreground">
          {!cadastrado ? "Falta cadastrar a empresa e o certificado na Focus." : "O recebimento de NF-e de fornecedores está desligado."}{" "}
          <Link href="/configuracoes/fiscal" className="underline">
            Abrir configuração fiscal
          </Link>
        </p>
      )}

      <FormSelect
        value={filtro}
        onValueChange={(v) => router.push(v === "pendente" ? "/fiscal/entradas" : `/fiscal/entradas?status=${v}`)}
        className="w-60"
        options={[
          { value: "pendente", label: `Aguardando entrada (${pendentes})` },
          { value: "lancada", label: "Com entrada" },
          { value: "ignorada", label: "Fora da fila" },
          { value: "todas", label: "Todas" },
        ]}
      />

      {notas.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={filtro === "pendente" ? "Nenhuma nota esperando" : "Nenhuma nota por aqui"}
          description="As NF-e que os fornecedores emitem para o seu CNPJ aparecem aqui sozinhas. A SEFAZ pode levar algumas horas para liberar."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {notas.map((n) => {
            const cancelada = n.situacao !== "autorizada";
            return (
              <div key={n.id} className="glass flex flex-col gap-2 rounded-card p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{formatCentavos(n.valor_centavos)}</span>
                    <span className="truncate text-sm font-medium">{n.emitente_nome ?? "Fornecedor"}</span>
                    <span className="text-xs text-muted-foreground">{documento(n.emitente_documento)}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    NF-e {n.numero ?? "?"}
                    {n.serie ? ` série ${n.serie}` : ""} · emitida em {data(n.data_emissao)}
                    {n.tipo_nfe === 0 ? " · nota de entrada do emitente (devolução?)" : ""}
                  </span>
                  <div className="flex flex-wrap gap-1.5 text-xs font-medium">
                    {cancelada && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-destructive">{n.situacao}</span>}
                    {n.status_entrada === "lancada" && (
                      <span className="rounded-full bg-success/15 px-2 py-0.5 text-success">Entrada em {data(n.entrada_em)}</span>
                    )}
                    {n.status_entrada === "ignorada" && <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">Fora da fila</span>}
                    {n.manifestacao && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">{ROTULO_MANIFESTO[n.manifestacao]}</span>}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {n.status_entrada === "pendente" && !cancelada && (
                    <Button size="sm" onClick={() => setAberta(n)}>
                      <PackagePlus size={14} /> Dar entrada
                    </Button>
                  )}
                  {n.status_entrada !== "pendente" && (
                    <Button size="sm" variant="ghost" onClick={() => setAberta(n)}>
                      <Eye size={14} /> Itens
                    </Button>
                  )}
                  {n.status_entrada === "pendente" && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => ignorar(n, false)} disabled={isPending}>
                      Tirar da fila
                    </Button>
                  )}
                  {n.status_entrada === "ignorada" && !n.manifestacao?.match(/desconhecimento|nao_realizada/) && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => ignorar(n, true)} disabled={isPending}>
                      <Undo2 size={14} /> Voltar para a fila
                    </Button>
                  )}
                  {n.status_entrada === "pendente" && !cancelada && n.manifestacao !== "confirmacao" && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setRecusando(n)}>
                      <Ban size={14} /> Não reconheço
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <EntradaSheet nota={aberta} produtos={produtos} onClose={() => setAberta(null)} />
      <RecusaDialog nota={recusando} onClose={() => setRecusando(null)} />
    </div>
  );
}

// ---------- Recusa (desconhecimento / operação não realizada) ----------

function RecusaDialog({ nota, onClose }: { nota: NotaRecebidaLinha | null; onClose: () => void }) {
  const router = useRouter();
  const [tipo, setTipo] = useState<"desconhecimento" | "nao_realizada">("desconhecimento");
  const [motivo, setMotivo] = useState("");
  const [isPending, startTransition] = useTransition();

  function enviar() {
    if (!nota) return;
    startTransition(async () => {
      const r = await recusarNota(nota.id, tipo, motivo);
      if ("error" in r) toast.error(r.error);
      else {
        toast.success("Manifestação registrada na SEFAZ.");
        setMotivo("");
        onClose();
      }
      router.refresh();
    });
  }

  return (
    <Dialog open={!!nota} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Recusar a nota</DialogTitle>
          <DialogDescription>
            Vai para a SEFAZ em nome do seu CNPJ e não dá para desfazer. Use quando a compra não foi sua ou não aconteceu.
          </DialogDescription>
        </DialogHeader>
        <FormSelect
          value={tipo}
          onValueChange={(v) => setTipo(v as typeof tipo)}
          options={[
            { value: "desconhecimento", label: "Não reconheço essa compra" },
            { value: "nao_realizada", label: "Pedi, mas a compra não aconteceu" },
          ]}
        />
        {tipo === "nao_realizada" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="motivo-recusa">Motivo (mínimo 15 letras)</Label>
            <Textarea id="motivo-recusa" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} maxLength={255} />
          </div>
        )}
        <Button variant="destructive" onClick={enviar} disabled={isPending || (tipo === "nao_realizada" && motivo.trim().length < 15)}>
          {isPending && <Loader2 size={16} className="animate-spin" />} Registrar na SEFAZ
        </Button>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Entrada (itens → estoque, duplicatas → contas a pagar) ----------

type Destino = "produto" | "novo" | "fora";

type LinhaItem = ItemComSugestao & {
  destino: Destino;
  nome: string;
  categoria: string;
  unidadeEstoque: string;
  fatorTexto: string;
};

type LinhaParcela = { vencimento: string; valor: string };

function unidadeDaNota(u: string): string {
  const x = u.toUpperCase().replace(/[^A-Z]/g, "");
  if (["CX", "CAIXA"].includes(x)) return "caixa";
  if (["PCT", "PC", "PACOTE", "SC", "SACO"].includes(x)) return "pacote";
  if (["FR", "FRASCO"].includes(x)) return "frasco";
  if (["L", "LT", "LITRO"].includes(x)) return "litro";
  if (["KG", "QUILO"].includes(x)) return "kg";
  return "un";
}

function categoriaPelaDescricao(d: string): string {
  const t = d.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/RACAO/.test(t)) return "racao";
  if (/SHAMPOO|XAMPU/.test(t)) return "shampoo";
  if (/CONDICIONADOR/.test(t)) return "condicionador";
  if (/PERFUME|COLONIA/.test(t)) return "perfume";
  if (/PETISCO|BIFINHO|SNACK|OSSO/.test(t)) return "petisco";
  if (/COLEIRA|GUIA|BRINQUEDO|CAMA|COMEDOURO|BEBEDOURO/.test(t)) return "acessorio";
  if (/ANTIPULGA|VERMIFUGO|MEDIC/.test(t)) return "medicamento";
  if (/LIMPA|HIGIEN|LENCO|TAPETE/.test(t)) return "higiene";
  return "outro";
}

function linhaInicial(i: ItemComSugestao): LinhaItem {
  return {
    ...i,
    destino: i.produto_id ? "produto" : "novo",
    nome: i.descricao.slice(0, 120),
    categoria: categoriaPelaDescricao(i.descricao),
    unidadeEstoque: unidadeDaNota(i.unidade),
    fatorTexto: String(i.fator).replace(".", ","),
  };
}

const numeroBr = (v: string) => {
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const centavosParaTexto = (c: number) => (c / 100).toFixed(2).replace(".", ",");

function EntradaSheet({ nota, produtos, onClose }: { nota: NotaRecebidaLinha | null; produtos: ProdutoOpcao[]; onClose: () => void }) {
  return (
    <Sheet open={!!nota} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full overflow-y-auto data-[side=right]:sm:max-w-2xl">
        {nota && <EntradaCorpo key={nota.id} nota={nota} produtos={produtos} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function EntradaCorpo({ nota, produtos, onClose }: { nota: NotaRecebidaLinha; produtos: ProdutoOpcao[]; onClose: () => void }) {
  const router = useRouter();
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<{ texto: string; precisaCiencia: boolean } | null>(null);
  const [itens, setItens] = useState<LinhaItem[]>([]);
  const [lancarContas, setLancarContas] = useState(true);
  const [parcelas, setParcelas] = useState<LinhaParcela[]>([]);
  const [confirmar, setConfirmar] = useState(true);
  const [isPending, startTransition] = useTransition();
  const somenteVer = nota.status_entrada !== "pendente";

  function aplicar(r: DetalheNota, n: NotaRecebidaLinha) {
    if ("error" in r) {
      setErro({ texto: r.error, precisaCiencia: !!r.precisaCiencia });
      setItens([]);
      return;
    }
    setErro(null);
    setItens(r.itens.map(linhaInicial));
    setParcelas(parcelasIniciais(r.duplicatas, n));
  }

  useEffect(() => {
    let vivo = true;
    abrirNotaRecebida(nota.id).then((r) => {
      if (!vivo) return;
      aplicar(r, nota);
      setCarregando(false);
    });
    return () => {
      vivo = false;
    };
  }, [nota]);

  function ciencia() {
    startTransition(async () => {
      const r = await darCiencia(nota.id);
      aplicar(r, nota);
      router.refresh();
    });
  }

  function mudar(idx: number, parte: Partial<LinhaItem>) {
    setItens((lista) => lista.map((l, i) => (i === idx ? { ...l, ...parte } : l)));
  }

  const totalItens = itens.reduce((s, i) => s + i.total_centavos, 0);
  const totalParcelas = parcelas.reduce((s, p) => s + (parseCentavos(p.valor) ?? 0), 0);

  function salvar() {
    startTransition(async () => {
      const r = await darEntradaNota(nota.id, {
        itens: itens.map((i) => {
          const fator = numeroBr(i.fatorTexto) || 1;
          return {
            numero_item: i.numero_item,
            codigo: i.codigo.slice(0, 60),
            descricao: i.descricao.slice(0, 200),
            destino: i.destino,
            produto_id: i.destino === "produto" ? i.produto_id : null,
            novo:
              i.destino === "novo"
                ? { nome: i.nome, categoria: i.categoria, unidade: i.unidadeEstoque, ncm: i.ncm, gtin: i.gtin }
                : null,
            quantidade: i.quantidade * fator,
            fator,
            total_centavos: i.total_centavos,
          };
        }),
        parcelas: lancarContas
          ? parcelas.map((p) => ({ vencimento: p.vencimento, valor_centavos: parseCentavos(p.valor) ?? 0 }))
          : [],
        confirmar,
      });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      if (r.aviso) toast.warning(r.aviso);
      else toast.success("Entrada feita: estoque atualizado.");
      onClose();
      router.refresh();
    });
  }

  const opcoesProdutos = produtos.map((p) => ({
    value: p.id,
    label: p.nome,
    hint: [p.marca, rotuloUnidade(p.unidade), p.ativo ? null : "arquivado"].filter(Boolean).join(" · "),
  }));

  return (
    <>
        <SheetHeader>
          <SheetTitle>
            NF-e {nota?.numero} · {nota?.emitente_nome}
          </SheetTitle>
          <SheetDescription>
            {nota ? `${formatCentavos(nota.valor_centavos)} · emitida em ${data(nota.data_emissao)}` : ""}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-4 px-4 pb-6">
          {carregando && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={16} className="animate-spin" /> Buscando os itens na Focus...
            </p>
          )}

          {erro && (
            <div className="flex flex-col gap-3 rounded-xl bg-muted/60 p-4 text-sm">
              <p>{erro.texto}</p>
              {erro.precisaCiencia && (
                <>
                  <p className="text-xs text-muted-foreground">
                    A ciência só avisa a SEFAZ que você viu a nota. Ela libera o XML completo e não confirma a compra.
                  </p>
                  <Button onClick={ciencia} disabled={isPending} className="sm:w-fit">
                    {isPending && <Loader2 size={16} className="animate-spin" />} Dar ciência e ver os itens
                  </Button>
                </>
              )}
            </div>
          )}

          {itens.map((i, idx) => {
            const fator = numeroBr(i.fatorTexto) || 1;
            const qtdEstoque = i.quantidade * fator;
            const unidadeEstoque =
              i.destino === "produto" ? produtos.find((p) => p.id === i.produto_id)?.unidade ?? "un" : i.unidadeEstoque;
            return (
              <div key={`${i.numero_item}-${i.codigo}`} className="glass flex flex-col gap-3 rounded-card p-4">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium">{i.descricao}</span>
                    <span className="shrink-0 font-semibold">{formatCentavos(i.total_centavos)}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatarQuantidade(i.quantidade)} {i.unidade} · cód. {i.codigo}
                    {i.ncm ? ` · NCM ${i.ncm}` : ""}
                    {i.gtin ? ` · EAN ${i.gtin}` : ""}
                  </span>
                </div>

                {!somenteVer && (
                  <>
                    <FormSelect
                      value={i.destino}
                      onValueChange={(v) => mudar(idx, { destino: v as Destino })}
                      options={[
                        { value: "produto", label: "Somar em um produto do estoque" },
                        { value: "novo", label: "Criar produto novo" },
                        { value: "fora", label: "Não entra no estoque (uso e consumo)" },
                      ]}
                    />
                    {i.destino === "produto" && (
                      <Combobox
                        value={i.produto_id ?? ""}
                        onValueChange={(v) => mudar(idx, { produto_id: v || null })}
                        options={opcoesProdutos}
                        placeholder="Escolher produto..."
                        searchPlaceholder="Nome, marca..."
                        emptyLabel="Nenhum produto com esse nome"
                      />
                    )}
                    {i.destino === "novo" && (
                      <div className="grid gap-3 sm:grid-cols-[1fr_160px_130px]">
                        <Input value={i.nome} onChange={(e) => mudar(idx, { nome: e.target.value })} maxLength={120} aria-label="Nome do produto" />
                        <FormSelect
                          value={i.categoria}
                          onValueChange={(v) => mudar(idx, { categoria: v })}
                          options={CATEGORIAS.map((c) => ({ value: c.valor, label: c.label }))}
                        />
                        <FormSelect
                          value={i.unidadeEstoque}
                          onValueChange={(v) => mudar(idx, { unidadeEstoque: v })}
                          options={UNIDADES.map((u) => ({ value: u.valor, label: u.label }))}
                        />
                      </div>
                    )}
                    {i.destino !== "fora" && (
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="text-muted-foreground">Cada {i.unidade} da nota vira</span>
                        <Input
                          value={i.fatorTexto}
                          onChange={(e) => mudar(idx, { fatorTexto: e.target.value })}
                          inputMode="decimal"
                          className="h-8 w-20"
                          aria-label="Unidades do estoque por unidade da nota"
                        />
                        <span className="text-muted-foreground">
                          {rotuloUnidade(unidadeEstoque)} no estoque → entram <b className="text-foreground">{formatarQuantidade(qtdEstoque)}</b>,
                          custo {qtdEstoque > 0 ? formatCentavos(Math.round(i.total_centavos / qtdEstoque)) : "-"} cada
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {itens.length > 0 && !somenteVer && (
            <>
              <div className="glass flex flex-col gap-3 rounded-card p-4">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox checked={lancarContas} onCheckedChange={(v) => setLancarContas(v === true)} />
                  Lançar contas a pagar no financeiro
                </label>
                {lancarContas && (
                  <>
                    {parcelas.map((p, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="w-8 text-xs text-muted-foreground">{idx + 1}ª</span>
                        <Input
                          type="date"
                          value={p.vencimento}
                          onChange={(e) => setParcelas((l) => l.map((x, j) => (j === idx ? { ...x, vencimento: e.target.value } : x)))}
                          className="w-44"
                          aria-label="Vencimento"
                        />
                        <Input
                          value={p.valor}
                          onChange={(e) => setParcelas((l) => l.map((x, j) => (j === idx ? { ...x, valor: e.target.value } : x)))}
                          inputMode="decimal"
                          className="w-32"
                          aria-label="Valor"
                        />
                        {parcelas.length > 1 && (
                          <Button size="sm" variant="ghost" onClick={() => setParcelas((l) => l.filter((_, j) => j !== idx))}>
                            Tirar
                          </Button>
                        )}
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      {parcelas.length < 12 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setParcelas((l) => [
                              ...l,
                              {
                                vencimento: DateTime.fromISO(l.at(-1)?.vencimento ?? DateTime.now().toISODate()!)
                                  .plus({ months: 1 })
                                  .toISODate()!,
                                valor: "0,00",
                              },
                            ])
                          }
                        >
                          + Parcela
                        </Button>
                      )}
                      <span className={totalParcelas === nota?.valor_centavos ? "text-muted-foreground" : "font-medium text-warning-foreground"}>
                        Parcelas somam {formatCentavos(totalParcelas)} · nota {formatCentavos(nota?.valor_centavos ?? 0)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={confirmar} onCheckedChange={(v) => setConfirmar(v === true)} className="mt-0.5" />
                <span>
                  Confirmar a compra na SEFAZ
                  <span className="block text-xs text-muted-foreground">
                    Avisa que a mercadoria chegou. Depois de confirmada, não dá para recusar a nota.
                  </span>
                </span>
              </label>

              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">Itens somam {formatCentavos(totalItens)}</span>
                <Button size="lg" onClick={salvar} disabled={isPending}>
                  {isPending && <Loader2 size={16} className="animate-spin" />} Dar entrada
                </Button>
              </div>
            </>
          )}
        </div>
    </>
  );
}

/** Duplicatas da nota viram as parcelas; sem duplicata, uma só no valor da nota em 30 dias. */
function parcelasIniciais(duplicatas: DuplicataRecebida[], n: NotaRecebidaLinha): LinhaParcela[] {
  if (duplicatas.length) {
    return duplicatas.slice(0, 12).map((d) => ({ vencimento: d.vencimento, valor: centavosParaTexto(d.valor_centavos) }));
  }
  const base = n.data_emissao ? DateTime.fromISO(n.data_emissao).setZone(ZONE) : DateTime.now().setZone(ZONE);
  return [{ vencimento: base.plus({ days: 30 }).toISODate()!, valor: centavosParaTexto(n.valor_centavos) }];
}
