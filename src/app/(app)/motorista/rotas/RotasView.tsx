"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowLeft, ArrowUp, Check, MapPin, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/PageHeader";
import { FormSelect } from "@/components/shared/FormSelect";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { cn } from "@/lib/utils";
import { CORES_ROTA, DIAS_SEMANA, rotuloDias, type MapaBairros, type Rota } from "@/lib/rotas";
import { apagarRota, atualizarRota, criarRota, ligarBairro, moverRota } from "./actions";

export type BairroLinha = { chave: string; chaveAntiga: string; grafias: string[]; cidades: string[]; clientes: number };

function Dias({ valor, onChange }: { valor: number[]; onChange: (d: number[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {DIAS_SEMANA.map((d) => {
        const marcado = valor.includes(d.valor);
        return (
          <button
            key={d.valor}
            type="button"
            aria-pressed={marcado}
            onClick={() => onChange(marcado ? valor.filter((x) => x !== d.valor) : [...valor, d.valor].sort())}
            className={cn(
              "rounded-full border px-2 py-0.5 text-xs font-medium",
              marcado ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
            )}
          >
            {d.curto}
          </button>
        );
      })}
    </div>
  );
}

function Cores({ valor, onChange }: { valor: string; onChange: (c: string) => void }) {
  return (
    <div className="flex gap-1">
      {CORES_ROTA.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          aria-label={`Cor ${c}`}
          className={cn("size-6 rounded-full border-2", valor === c ? "border-foreground" : "border-transparent")}
          style={{ backgroundColor: c }}
        />
      ))}
    </div>
  );
}

export function RotasView({
  rotas,
  mapa,
  bairros,
  semBairro,
}: {
  rotas: Rota[];
  mapa: MapaBairros;
  bairros: BairroLinha[];
  semBairro: number;
}) {
  const router = useRouter();
  const [nome, setNome] = useState("");
  const [cor, setCor] = useState(CORES_ROTA[rotas.length % CORES_ROTA.length]);
  const [dias, setDias] = useState<number[]>([]);
  const [editando, setEditando] = useState<{ id: string; nome: string; cor: string; dias: number[] } | null>(null);
  const [apagando, setApagando] = useState<Rota | null>(null);
  const [filtro, setFiltro] = useState<"todos" | "sem">("todos");
  const [isPending, startTransition] = useTransition();

  const rodar = (fn: () => Promise<{ error: string } | { success: true }>, ok?: string) =>
    startTransition(async () => {
      const r = await fn();
      if ("error" in r) toast.error(r.error);
      else if (ok) toast.success(ok);
      router.refresh();
    });

  // Ligação nova (bairro + cidade) ou antiga (só bairro, de antes da cidade contar).
  const rotaDaLinha = (b: BairroLinha) => mapa[b.chave] ?? mapa[b.chaveAntiga];
  const contaPorRota = (id: string) => bairros.filter((b) => rotaDaLinha(b) === id).reduce((s, b) => s + b.clientes, 0);
  const semRota = bairros.filter((b) => !rotaDaLinha(b));
  const lista = filtro === "sem" ? semRota : bairros;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Rotas do leva e traz"
        description="Crie as rotas e diga em qual rota fica cada bairro. Os pets aparecem agrupados por rota na agenda e na tela do motorista."
        action={
          <Button variant="outline" nativeButton={false} render={<Link href="/motorista" />}>
            <ArrowLeft size={16} /> Leva e traz
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <section className="glass flex flex-col gap-3 self-start rounded-card p-5">
          <h2 className="font-bold">Rotas</h2>
          {rotas.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma rota ainda. Crie a primeira abaixo.</p>}
          {rotas.map((r, i) =>
            editando?.id === r.id ? (
              <div key={r.id} className="flex flex-col gap-2 rounded-xl border border-primary/40 p-3">
                <Input value={editando.nome} onChange={(e) => setEditando({ ...editando, nome: e.target.value })} maxLength={60} />
                <Cores valor={editando.cor} onChange={(c) => setEditando({ ...editando, cor: c })} />
                <Dias valor={editando.dias} onChange={(d) => setEditando({ ...editando, dias: d })} />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={isPending}
                    onClick={() => {
                      rodar(() => atualizarRota(r.id, { nome: editando.nome, cor: editando.cor, dias_semana: editando.dias }), "Rota salva.");
                      setEditando(null);
                    }}
                  >
                    <Check size={14} /> Salvar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditando(null)}>
                    <X size={14} /> Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <div key={r.id} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2">
                <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: r.cor }} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{r.nome}</span>
                  <span className="text-xs text-muted-foreground">
                    {rotuloDias(r.dias_semana)} · {contaPorRota(r.id)} clientes pelos bairros
                  </span>
                </span>
                <Button size="icon-sm" variant="ghost" disabled={isPending || i === 0} onClick={() => rodar(() => moverRota(r.id, -1))} aria-label="Subir">
                  <ArrowUp size={14} />
                </Button>
                <Button size="icon-sm" variant="ghost" disabled={isPending || i === rotas.length - 1} onClick={() => rodar(() => moverRota(r.id, 1))} aria-label="Descer">
                  <ArrowDown size={14} />
                </Button>
                <Button size="icon-sm" variant="ghost" onClick={() => setEditando({ id: r.id, nome: r.nome, cor: r.cor, dias: r.dias_semana ?? [] })} aria-label="Editar">
                  <Pencil size={14} />
                </Button>
                <Button size="icon-sm" variant="ghost" className="text-muted-foreground" onClick={() => setApagando(r)} aria-label="Apagar">
                  <Trash2 size={14} />
                </Button>
              </div>
            )
          )}
          <form
            className="flex flex-col gap-2 border-t border-border pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!nome.trim()) return;
              rodar(() => criarRota({ nome, cor, dias_semana: dias }), "Rota criada.");
              setNome("");
              setDias([]);
              setCor(CORES_ROTA[(rotas.length + 1) % CORES_ROTA.length]);
            }}
          >
            <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome da rota (ex.: Penha Centro)" maxLength={60} />
            <Cores valor={cor} onChange={setCor} />
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">Dias em que essa rota sai (nenhum = todos):</span>
              <Dias valor={dias} onChange={setDias} />
            </div>
            <Button type="submit" size="sm" disabled={isPending || !nome.trim()} className="self-start">
              <Plus size={14} /> Criar rota
            </Button>
          </form>
        </section>

        <section className="glass flex flex-col gap-3 rounded-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">Bairros dos clientes</h2>
            <div className="flex gap-1 rounded-lg bg-muted p-0.5 text-sm">
              {(
                [
                  ["todos", `Todos (${bairros.length})`],
                  ["sem", `Sem rota (${semRota.length})`],
                ] as const
              ).map(([v, rotulo]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setFiltro(v)}
                  className={cn("rounded-[6px] px-3 py-1 font-medium", filtro === v ? "bg-white shadow-sm" : "text-muted-foreground")}
                >
                  {rotulo}
                </button>
              ))}
            </div>
          </div>
          {semBairro > 0 && (
            <p className="text-xs text-muted-foreground">
              {semBairro}&nbsp;cliente(s) sem bairro no cadastro ficam em &quot;Sem rota&quot; (ou escolha a rota no cadastro deles).
            </p>
          )}
          {rotas.length === 0 && <p className="text-sm text-warning-foreground">Crie uma rota para começar a ligar os bairros.</p>}
          {lista.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum bairro aqui.</p>
          ) : (
            <div className="flex flex-col divide-y divide-border">
              {lista.map((b) => (
                <div key={b.chave} className="flex flex-wrap items-center gap-3 py-2">
                  <MapPin size={15} className="shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium">
                      {b.grafias[0] ?? b.chave}
                      {b.cidades[0] ? <span className="font-normal text-muted-foreground"> · {b.cidades[0]}</span> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {b.clientes} cliente{b.clientes === 1 ? "" : "s"}
                      {b.grafias.length > 1 ? ` · também: ${b.grafias.slice(1).join(", ")}` : ""}
                    </span>
                  </span>
                  <FormSelect
                    className="w-52"
                    value={rotaDaLinha(b) ?? "nenhuma"}
                    disabled={isPending || rotas.length === 0}
                    onValueChange={(v) =>
                      rodar(() =>
                        ligarBairro(b.chave, v === "nenhuma" ? null : v, {
                          chaveAntiga: b.chaveAntiga,
                          irmaos: bairros.filter((x) => x.chaveAntiga === b.chaveAntiga && x.chave !== b.chave).map((x) => x.chave),
                        })
                      )
                    }
                    options={[{ value: "nenhuma", label: "Sem rota" }, ...rotas.map((r) => ({ value: r.id, label: r.nome }))]}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={!!apagando}
        onOpenChange={(v) => !v && setApagando(null)}
        title={`Apagar a rota ${apagando?.nome ?? ""}?`}
        description="Os bairros e clientes dela ficam sem rota."
        confirmLabel="Apagar"
        onConfirm={() => {
          if (apagando) rodar(() => apagarRota(apagando.id), "Rota apagada.");
          setApagando(null);
        }}
        pending={isPending}
      />
    </div>
  );
}
