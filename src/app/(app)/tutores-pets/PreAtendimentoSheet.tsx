"use client";

import { useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { Copy, Link2, MessageCircle, X } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { CopiarBotao } from "@/components/link-gratis/CopiarBotao";
import { formatPhoneBR } from "@/lib/phone";
import { VALIDADE_DIAS } from "@/lib/pre-atendimento";
import { cancelarFicha, gerarLinkPreAtendimento, linkDaFicha } from "./pre-atendimento-actions";

const ZONE = "America/Sao_Paulo";

export type FichaResumo = {
  id: string;
  nome_cliente: string | null;
  telefone: string | null;
  status: "pendente" | "respondido" | "cancelado";
  expira_em: string;
  criado_em: string;
  respondido_em: string | null;
  tutor_novo: boolean | null;
  tutores: { nome: string } | null;
};

function mensagem(link: string, nome: string): string {
  const oi = nome ? `Oi, ${nome.split(" ")[0]}!` : "Oi!";
  return `${oi} Para agilizar o atendimento do seu pet, preencha esta ficha rapidinho: ${link} 🐾`;
}

function linkWhatsapp(link: string, nome: string, telefone: string | null): string {
  const destino = telefone ? telefone.replace(/\D/g, "") : "";
  return `https://wa.me/${destino}?text=${encodeURIComponent(mensagem(link, nome))}`;
}

function situacao(f: FichaResumo): { rotulo: string; variante: "default" | "secondary" | "outline" | "destructive" } {
  if (f.status === "respondido") return { rotulo: "Respondida", variante: "default" };
  if (f.status === "cancelado") return { rotulo: "Cancelada", variante: "outline" };
  if (new Date(f.expira_em).getTime() < Date.now()) return { rotulo: "Vencida", variante: "outline" };
  return { rotulo: "Aguardando", variante: "secondary" };
}

const data = (iso: string) => DateTime.fromISO(iso).setZone(ZONE).setLocale("pt-BR").toFormat("dd/LL 'às' HH:mm");

export function PreAtendimentoSheet({
  open,
  onOpenChange,
  fichas,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fichas: FichaResumo[];
}) {
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [gerado, setGerado] = useState<{ link: string; nome: string; telefone: string | null } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();

  function fechar(next: boolean) {
    if (!next) {
      setGerado(null);
      setErro(null);
      setNome("");
      setTelefone("");
    }
    onOpenChange(next);
  }

  function gerar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    startTransition(async () => {
      const r = await gerarLinkPreAtendimento({ nome, telefone });
      if ("error" in r) return setErro(r.error);
      setGerado({ link: r.link, nome, telefone: r.telefone });
    });
  }

  function copiarDeNovo(f: FichaResumo) {
    startTransition(async () => {
      const r = await linkDaFicha(f.id);
      if ("error" in r) return void toast.error(r.error);
      try {
        await navigator.clipboard.writeText(r.link);
        toast.success("Link copiado.");
      } catch {
        setGerado({ link: r.link, nome: f.nome_cliente ?? "", telefone: f.telefone });
      }
    });
  }

  function cancelar(f: FichaResumo) {
    startTransition(async () => {
      const r = await cancelarFicha(f.id);
      if ("error" in r) toast.error(r.error);
      else toast.success("Link cancelado.");
    });
  }

  return (
    <Sheet open={open} onOpenChange={fechar}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Ficha de pré-atendimento</SheetTitle>
          <SheetDescription>
            Gere um link e mande para o cliente. Quando ele responder, o cliente e os pets entram sozinhos no seu
            cadastro. O link vale {VALIDADE_DIAS} dias e só pode ser respondido uma vez.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-4 pb-6">
          {gerado ? (
            <section className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
              <p className="text-sm font-semibold">Link pronto! Mande para o cliente:</p>
              <p className="break-all rounded-xl bg-white px-3 py-2 font-mono text-xs">{gerado.link}</p>
              <div className="flex flex-wrap gap-2">
                <CopiarBotao texto={gerado.link} rotulo="Copiar link" />
                <a
                  href={linkWhatsapp(gerado.link, gerado.nome, gerado.telefone)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-sm font-semibold text-white hover:brightness-95"
                >
                  <MessageCircle size={15} /> Enviar no WhatsApp
                </a>
              </div>
              <Button variant="outline" onClick={() => setGerado(null)}>
                Gerar outro link
              </Button>
            </section>
          ) : (
            <form onSubmit={gerar} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pa-nome">Nome do cliente (opcional)</Label>
                <Input id="pa-nome" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pa-telefone">WhatsApp do cliente (opcional)</Label>
                <Input
                  id="pa-telefone"
                  value={telefone}
                  onChange={(e) => setTelefone(e.target.value)}
                  inputMode="tel"
                  placeholder="(47) 99999-9999"
                />
                <span className="text-xs text-muted-foreground">
                  Já aparecem preenchidos na ficha, e o botão do WhatsApp abre direto na conversa dele.
                </span>
              </div>
              {erro && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}
              <Button type="submit" disabled={pendente}>
                <Link2 size={16} /> {pendente ? "Gerando..." : "Gerar link"}
              </Button>
            </form>
          )}

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Links recentes</h3>
            {fichas.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhum link gerado ainda.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {fichas.map((f) => {
                  const s = situacao(f);
                  const aberta = s.rotulo === "Aguardando";
                  const titulo = f.tutores?.nome ?? f.nome_cliente ?? (f.telefone ? formatPhoneBR(f.telefone) : "Sem nome");
                  return (
                    <li key={f.id} className="flex flex-col gap-1.5 rounded-xl border border-border bg-white/70 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{titulo}</span>
                        <Badge variant={s.variante}>{s.rotulo}</Badge>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {f.status === "respondido" && f.respondido_em
                          ? `Respondida em ${data(f.respondido_em)}${f.tutor_novo === false ? " · cliente já cadastrado, dados completados" : ""}`
                          : `Gerado em ${data(f.criado_em)}`}
                      </span>
                      {aberta && (
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" disabled={pendente} onClick={() => copiarDeNovo(f)}>
                            <Copy size={14} /> Copiar link
                          </Button>
                          <Button size="sm" variant="ghost" disabled={pendente} onClick={() => cancelar(f)}>
                            <X size={14} /> Cancelar
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
