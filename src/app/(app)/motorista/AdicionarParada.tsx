"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Combobox } from "@/components/shared/Combobox";
import { FormSelect } from "@/components/shared/FormSelect";
import { cn } from "@/lib/utils";
import type { Rota } from "@/lib/rotas";
import { adicionarParada } from "./actions";

export type PetParaParada = { id: string; nome: string; tutor: string };
export type ServicoParaParada = { id: string; nome: string };

const ZONE = "America/Sao_Paulo";
const MODOS = [
  { valor: "busca_entrega", label: "Buscar e entregar" },
  { valor: "busca", label: "Só buscar" },
  { valor: "entrega", label: "Só entregar" },
] as const;

function horaPadrao(dia: string): string {
  const agora = DateTime.now().setZone(ZONE);
  if (agora.toISODate() !== dia) return "09:00";
  const m = Math.ceil(agora.minute / 5) * 5;
  return agora.set({ minute: 0 }).plus({ minutes: m }).toFormat("HH:mm");
}

/** O motorista pegou mais um pet: cadastrado ou avulso, já entra na rota do dia. */
export function AdicionarParada({
  dia,
  pets,
  servicos,
  rotas,
}: {
  dia: string;
  pets: PetParaParada[];
  servicos: ServicoParaParada[];
  rotas: Rota[];
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [tipo, setTipo] = useState<"cadastrado" | "avulso">("cadastrado");
  const [petId, setPetId] = useState("");
  const [avulso, setAvulso] = useState({ petNome: "", tutorNome: "", telefone: "", endereco: "", bairro: "" });
  const [servicoId, setServicoId] = useState(() => servicos.find((s) => /banho/i.test(s.nome))?.id ?? servicos[0]?.id ?? "");
  const [modo, setModo] = useState<(typeof MODOS)[number]["valor"]>("busca_entrega");
  const [hora, setHora] = useState(() => horaPadrao(dia));
  const [rotaId, setRotaId] = useState("auto");
  const [isPending, startTransition] = useTransition();

  function limpar() {
    setPetId("");
    setAvulso({ petNome: "", tutorNome: "", telefone: "", endereco: "", bairro: "" });
    setHora(horaPadrao(dia));
    setRotaId("auto");
  }

  function salvar() {
    if (tipo === "cadastrado" && !petId) return toast.error("Escolha o pet.");
    startTransition(async () => {
      const r = await adicionarParada({
        petId: tipo === "cadastrado" ? petId : null,
        avulso: tipo === "avulso" ? avulso : null,
        servicoId,
        modo,
        dia,
        hora,
        rotaId: rotaId === "auto" ? null : rotaId,
      });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success(`${r.petNome} adicionado ao leva e traz.`);
      limpar();
      setAberto(false);
      router.refresh();
    });
  }

  const campo = (k: keyof typeof avulso) => ({
    value: avulso[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAvulso((a) => ({ ...a, [k]: e.target.value })),
  });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setAberto(true)}>
        <Plus size={14} /> Adicionar pet
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Adicionar pet</DialogTitle>
            <DialogDescription>Pegou mais um no caminho? Ele entra no leva e traz de hoje.</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-0.5 text-sm">
            {(
              [
                ["cadastrado", "Cliente cadastrado"],
                ["avulso", "Avulso"],
              ] as const
            ).map(([v, rotulo]) => (
              <button
                key={v}
                type="button"
                onClick={() => setTipo(v)}
                className={cn("rounded-[6px] py-1.5 font-medium", tipo === v ? "bg-white shadow-sm" : "text-muted-foreground")}
              >
                {rotulo}
              </button>
            ))}
          </div>

          {tipo === "cadastrado" ? (
            <div className="flex flex-col gap-1.5">
              <Label>Pet</Label>
              <Combobox
                value={petId}
                onValueChange={setPetId}
                placeholder="Buscar pet ou tutor..."
                searchPlaceholder="Nome do pet ou do tutor"
                emptyLabel="Nenhum pet com esse nome. Use Avulso."
                options={pets.map((p) => ({ value: p.id, label: p.nome, hint: p.tutor }))}
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="av-pet">Nome do pet</Label>
                <Input id="av-pet" {...campo("petNome")} placeholder="opcional" maxLength={60} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="av-tutor">Tutor</Label>
                <Input id="av-tutor" {...campo("tutorNome")} placeholder="opcional" maxLength={120} />
              </div>
              <div className="col-span-2 flex flex-col gap-1.5">
                <Label htmlFor="av-tel">WhatsApp</Label>
                <Input id="av-tel" {...campo("telefone")} placeholder="opcional" inputMode="tel" maxLength={30} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="av-end">Rua e número</Label>
                <Input id="av-end" {...campo("endereco")} placeholder="opcional" maxLength={200} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="av-bairro">Bairro</Label>
                <Input id="av-bairro" {...campo("bairro")} placeholder="opcional" maxLength={80} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>Serviço</Label>
              <FormSelect value={servicoId} onValueChange={setServicoId} options={servicos.map((s) => ({ value: s.id, label: s.nome }))} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="parada-hora">Horário</Label>
              <Input id="parada-hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {MODOS.map((m) => (
              <button
                key={m.valor}
                type="button"
                aria-pressed={modo === m.valor}
                onClick={() => setModo(m.valor)}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm",
                  modo === m.valor ? "border-primary bg-primary text-primary-foreground" : "border-border"
                )}
              >
                {m.label}
              </button>
            ))}
          </div>

          {rotas.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label>Rota</Label>
              <FormSelect
                value={rotaId}
                onValueChange={setRotaId}
                options={[{ value: "auto", label: "Rota do cliente (pelo bairro)" }, ...rotas.map((r) => ({ value: r.id, label: r.nome }))]}
              />
            </div>
          )}

          <Button size="lg" onClick={salvar} disabled={isPending || !servicoId}>
            {isPending && <Loader2 size={16} className="animate-spin" />} Adicionar ao leva e traz
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
