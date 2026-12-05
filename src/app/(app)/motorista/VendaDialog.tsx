"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CurrencyInput } from "@/components/shared/CurrencyInput";
import { formatCentavos, parseCentavos } from "@/lib/currency";
import { precoParaPorte, type PrecosServico } from "@/lib/servico-preco";
import type { Adicional } from "@/lib/adicionais";
import { salvarVendaMotorista } from "./actions";

export type ServicoVenda = PrecosServico & { id: string; nome: string };

export type LinhaVenda = { chave: number; descricao: string; valor: string };

let proximaChave = 1;

function textoValor(centavos: number): string {
  return (centavos / 100).toFixed(2).replace(".", ",");
}

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

export function linhasDaVenda(adicionais: Adicional[]): LinhaVenda[] {
  return adicionais.map((a) => ({ chave: proximaChave++, descricao: a.descricao, valor: textoValor(a.valorCentavos) }));
}

/** Converte as linhas; linha totalmente vazia é ignorada. */
export function itensDaVenda(linhas: LinhaVenda[]): { ok: true; itens: Adicional[] } | { ok: false; erro: string } {
  const itens: Adicional[] = [];
  for (const l of linhas) {
    const descricao = l.descricao.trim();
    if (!descricao && !l.valor.trim()) continue;
    if (!descricao) return { ok: false, erro: "Escreva o que foi vendido." };
    const valorCentavos = parseCentavos(l.valor);
    if (valorCentavos == null) return { ok: false, erro: `Coloque o preço de “${descricao}”.` };
    itens.push({ descricao, valorCentavos });
  }
  return { ok: true, itens };
}

/** Mesma lista de antes? (evita salvar à toa quando nada mudou) */
export function vendaIgual(a: Adicional[], b: Adicional[]): boolean {
  return a.length === b.length && a.every((x, i) => x.descricao === b[i].descricao && x.valorCentavos === b[i].valorCentavos);
}

/**
 * Itens vendidos + lista de serviços (com o preço do porte do pet) + digitar
 * na hora. Preço sempre editável. Usado na janela "Vender" e dentro da
 * confirmação de busca/entrega.
 */
export function VendaEditor({
  linhas,
  onChange,
  servicos,
  petPorte,
  servicoPrincipal,
}: {
  linhas: LinhaVenda[];
  onChange: (linhas: LinhaVenda[]) => void;
  servicos: ServicoVenda[];
  petPorte: string | null;
  /** Serviço do agendamento (não aparece como sugestão). */
  servicoPrincipal: string;
}) {
  const [filtro, setFiltro] = useState("");

  const usadas = new Set(linhas.map((l) => semAcento(l.descricao)));
  const termo = semAcento(filtro);
  const opcoes = servicos
    .filter((s) => semAcento(s.nome) !== semAcento(servicoPrincipal) && !usadas.has(semAcento(s.nome)))
    .filter((s) => !termo || semAcento(s.nome).includes(termo));
  const total = linhas.reduce((s, l) => s + (parseCentavos(l.valor) ?? 0), 0);

  function adicionar(descricao: string, valorCentavos: number | null) {
    onChange([...linhas, { chave: proximaChave++, descricao, valor: valorCentavos != null ? textoValor(valorCentavos) : "" }]);
    setFiltro("");
  }

  function alterar(chave: number, campo: "descricao" | "valor", valor: string) {
    onChange(linhas.map((x) => (x.chave === chave ? { ...x, [campo]: valor } : x)));
  }

  return (
    <div className="flex flex-col gap-3">
      {linhas.length > 0 && (
        <div className="flex flex-col gap-2">
          {linhas.map((l) => (
            <div key={l.chave} className="flex items-center gap-2">
              <Input
                value={l.descricao}
                onChange={(e) => alterar(l.chave, "descricao", e.target.value)}
                placeholder="Ex.: Tosa na tesoura"
                aria-label="O que foi vendido"
                maxLength={80}
                className="min-w-0 flex-1"
                autoFocus={!l.descricao}
              />
              <div className="w-28 shrink-0">
                <CurrencyInput
                  value={l.valor}
                  onChange={(e) => alterar(l.chave, "valor", e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label={`Preço de ${l.descricao || "item"}`}
                  autoFocus={!!l.descricao && !l.valor}
                />
              </div>
              <button
                type="button"
                onClick={() => onChange(linhas.filter((y) => y.chave !== l.chave))}
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={`Tirar ${l.descricao || "item"}`}
              >
                <X size={16} />
              </button>
            </div>
          ))}
          <div className="flex justify-between px-1 text-sm font-semibold">
            <span>Total da venda</span>
            <span>{formatCentavos(total)}</span>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {servicos.length > 6 && (
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Procurar serviço" className="pl-8" />
          </div>
        )}
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
          {opcoes.map((s) => {
            const preco = precoParaPorte(s, petPorte);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => adicionar(s.nome, preco)}
                className="flex items-center justify-between rounded-xl border border-border bg-white/60 px-3 py-2 text-left text-sm hover:border-primary hover:text-primary dark:bg-white/5"
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <Plus size={14} /> {s.nome}
                </span>
                <span className="text-muted-foreground">{formatCentavos(preco)}</span>
              </button>
            );
          })}
          {opcoes.length === 0 && termo && (
            <p className="px-1 py-2 text-sm text-muted-foreground">Nenhum serviço com esse nome.</p>
          )}
        </div>
        <Button type="button" variant="outline" onClick={() => adicionar(filtro.trim(), null)} className="border-dashed">
          <Plus size={14} /> {filtro.trim() ? `Digitar “${filtro.trim()}”` : "Digitar outro"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Venda na porta do cliente: tosa, hidratação... Entra como adicional do
 * atendimento e vai pro extrato.
 */
export function VendaDialog({
  aberto,
  onOpenChange,
  agendamentoId,
  petNome,
  petPorte,
  tutorNome,
  adicionais,
  servicos,
  servicoPrincipal,
  onSalvo,
}: {
  aberto: boolean;
  onOpenChange: (aberto: boolean) => void;
  agendamentoId: string;
  petNome: string;
  petPorte: string | null;
  tutorNome: string;
  adicionais: Adicional[];
  servicos: ServicoVenda[];
  servicoPrincipal: string;
  onSalvo: () => void;
}) {
  const [linhas, setLinhas] = useState<LinhaVenda[]>(() => linhasDaVenda(adicionais));
  const [isPending, startTransition] = useTransition();

  function salvar() {
    const r = itensDaVenda(linhas);
    if (!r.ok) return toast.error(r.erro);
    const itens = r.itens;
    startTransition(async () => {
      const s = await salvarVendaMotorista(agendamentoId, itens);
      if ("error" in s) {
        toast.error(s.error);
        return;
      }
      toast.success(
        itens.length === 0
          ? "Venda tirada do atendimento."
          : itens.length > adicionais.length
            ? `Venda lançada para ${petNome}: entra no extrato de ${tutorNome.split(" ")[0]}.`
            : "Venda atualizada."
      );
      onSalvo();
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Vender para {petNome}</DialogTitle>
          <DialogDescription>
            {tutorNome} pediu algo a mais? Escolha da lista ou digite, e ajuste o preço. Entra no atendimento de hoje e
            no extrato do cliente.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Label>Itens</Label>
          <VendaEditor
            linhas={linhas}
            onChange={setLinhas}
            servicos={servicos}
            petPorte={petPorte}
            servicoPrincipal={servicoPrincipal}
          />
        </div>

        <Button size="lg" onClick={salvar} disabled={isPending || (linhas.length === 0 && adicionais.length === 0)}>
          {isPending && <Loader2 size={16} className="animate-spin" />}
          {linhas.length === 0 && adicionais.length > 0 ? "Tirar a venda" : "Salvar venda"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
