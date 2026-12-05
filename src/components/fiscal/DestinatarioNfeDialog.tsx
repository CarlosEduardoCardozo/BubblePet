"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Destinatario } from "@/lib/fiscal/montar";

/** Dados do cliente que a NF-e exige (nome, documento e endereço completo). */
export function DestinatarioNfeDialog({
  aberto,
  inicial,
  enviando,
  onClose,
  onConfirmar,
}: {
  aberto: boolean;
  inicial: { nome: string; documento: string };
  enviando: boolean;
  onClose: () => void;
  onConfirmar: (d: Destinatario) => void;
}) {
  const [d, setD] = useState<Destinatario>({
    nome: inicial.nome,
    documento: inicial.documento,
    inscricaoEstadual: "",
    logradouro: "",
    numero: "",
    bairro: "",
    municipio: "",
    uf: "",
    cep: "",
    email: "",
  });
  const [buscando, setBuscando] = useState(false);
  const campo = (k: keyof Destinatario) => ({
    id: `dest-${k}`,
    value: String(d[k] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setD((a) => ({ ...a, [k]: e.target.value })),
  });

  async function buscarCep() {
    const cep = d.cep.replace(/\D/g, "");
    if (cep.length !== 8) return toast.error("Digite os 8 números do CEP.");
    setBuscando(true);
    try {
      const j = (await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json()) as Record<string, string | boolean>;
      if (j.erro) toast.error("CEP não encontrado.");
      else
        setD((a) => ({
          ...a,
          logradouro: (j.logradouro as string) || a.logradouro,
          bairro: (j.bairro as string) || a.bairro,
          municipio: (j.localidade as string) || a.municipio,
          uf: (j.uf as string) || a.uf,
        }));
    } catch {
      toast.error("Não foi possível buscar o CEP.");
    } finally {
      setBuscando(false);
    }
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Dados do cliente para a NF-e</DialogTitle>
          <DialogDescription>A NF-e precisa do documento e do endereço completo de quem compra.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="dest-nome">Nome ou razão social</Label>
            <Input {...campo("nome")} maxLength={60} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dest-documento">CPF ou CNPJ</Label>
            <Input {...campo("documento")} inputMode="numeric" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dest-inscricaoEstadual">Inscrição estadual <span className="font-normal text-muted-foreground">(se tiver)</span></Label>
            <Input {...campo("inscricaoEstadual")} maxLength={20} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dest-cep">CEP</Label>
            <div className="flex gap-1.5">
              <Input {...campo("cep")} inputMode="numeric" maxLength={9} />
              <Button type="button" variant="outline" size="icon" onClick={buscarCep} disabled={buscando} aria-label="Buscar CEP">
                {buscando ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dest-numero">Número</Label>
            <Input {...campo("numero")} maxLength={20} />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="dest-logradouro">Rua</Label>
            <Input {...campo("logradouro")} maxLength={60} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dest-bairro">Bairro</Label>
            <Input {...campo("bairro")} maxLength={60} />
          </div>
          <div className="grid grid-cols-[1fr_70px] gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="dest-municipio">Cidade</Label>
              <Input {...campo("municipio")} maxLength={60} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="dest-uf">UF</Label>
              <Input {...campo("uf")} maxLength={2} className="uppercase" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="dest-email">E-mail <span className="font-normal text-muted-foreground">(recebe a nota)</span></Label>
            <Input {...campo("email")} type="email" maxLength={120} />
          </div>
        </div>
        <Button size="lg" onClick={() => onConfirmar(d)} disabled={enviando}>
          {enviando && <Loader2 size={16} className="animate-spin" />} Emitir NF-e
        </Button>
      </DialogContent>
    </Dialog>
  );
}
