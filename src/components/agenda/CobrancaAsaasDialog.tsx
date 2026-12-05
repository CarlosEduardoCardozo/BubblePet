"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import QRCode from "qrcode";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { CheckCircle2, Copy, ExternalLink, Send, XCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { formatCentavos } from "@/lib/currency";
import {
  cancelarCobrancaAsaas,
  cobrarAgendamentoAsaas,
  consultarCobrancaAsaas,
  enviarCobrancaWhatsapp,
} from "@/app/(app)/asaas-actions";

/** De quanto em quanto tempo a janela confere se já pagou (e a cada quantas vezes pergunta ao Asaas). */
const INTERVALO_MS = 4000;
const PERGUNTAR_AO_ASAAS_A_CADA = 3;

type Cobranca = {
  id: string;
  valorCentavos: number;
  vencimento: string | null;
  invoiceUrl: string | null;
  pixCopiaCola: string | null;
  status: string;
};

async function copiar(texto: string, rotulo: string) {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success(`${rotulo} copiado.`);
  } catch {
    toast.error("Não foi possível copiar.");
  }
}

/**
 * Cobrança online do atendimento pelo Asaas: o tutor paga por Pix, boleto
 * ou cartão. Quando o webhook avisa que pagou, o agendamento vira recebido
 * e o valor entra no Caixa. Enquanto a janela está aberta, ela acompanha o
 * pagamento e mostra "Pago" sozinha.
 */
export function CobrancaAsaasDialog({
  agendamentoId,
  totalCentavos,
  tutorNome,
  open,
  onOpenChange,
  onChanged,
}: {
  agendamentoId: string;
  totalCentavos: number;
  tutorNome: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [cobranca, setCobranca] = useState<Cobranca | null | undefined>(undefined);
  const [qr, setQr] = useState<string | null>(null);
  const [pedirCpf, setPedirCpf] = useState(false);
  const [cpf, setCpf] = useState("");
  const [erro, setErro] = useState<string | null>(null);

  // Ao abrir: já existe cobrança em aberto deste atendimento?
  useEffect(() => {
    if (!open) return;
    let cancelado = false;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from("cobrancas")
        .select("id, valor_centavos, vencimento, invoice_url, pix_copia_cola, status")
        .eq("agendamento_id", agendamentoId)
        .in("status", ["pendente", "vencido"])
        .order("criado_em", { ascending: false })
        .limit(1);
      if (cancelado) return;
      const c = data?.[0];
      setCobranca(
        c
          ? {
              id: c.id,
              valorCentavos: c.valor_centavos,
              vencimento: c.vencimento,
              invoiceUrl: c.invoice_url,
              pixCopiaCola: c.pix_copia_cola,
              status: c.status,
            }
          : null
      );
    })();
    return () => {
      cancelado = true;
    };
  }, [open, agendamentoId]);

  useEffect(() => {
    const payload = cobranca?.pixCopiaCola;
    if (!payload) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpa o QR de uma cobrança anterior
      setQr(null);
      return;
    }
    let cancelado = false;
    void QRCode.toDataURL(payload, { margin: 1, width: 220 }).then((url) => {
      if (!cancelado) setQr(url);
    });
    return () => {
      cancelado = true;
    };
  }, [cobranca?.pixCopiaCola]);

  // Acompanha o pagamento enquanto a janela está aberta com a cobrança em aberto.
  const acompanhando = open && !!cobranca && (cobranca.status === "pendente" || cobranca.status === "vencido");
  const cobrancaId = cobranca?.id;
  const avisos = useRef({ tutorNome, onChanged });
  useEffect(() => {
    avisos.current = { tutorNome, onChanged };
  });
  useEffect(() => {
    if (!acompanhando || !cobrancaId) return;
    let vez = 0;
    let consultando = false;
    const timer = setInterval(async () => {
      if (consultando || document.visibilityState !== "visible") return;
      consultando = true;
      vez += 1;
      try {
        const r = await consultarCobrancaAsaas(cobrancaId, vez % PERGUNTAR_AO_ASAAS_A_CADA === 0);
        if (!("status" in r)) return;
        if (r.status === "pago") {
          setCobranca((c) => (c && c.id === cobrancaId ? { ...c, status: "pago" } : c));
          toast.success(`Pagamento de ${avisos.current.tutorNome} recebido.`);
          avisos.current.onChanged();
        } else if (r.status === "cancelado" || r.status === "estornado") {
          setCobranca((c) => (c && c.id === cobrancaId ? null : c));
          avisos.current.onChanged();
        } else {
          setCobranca((c) => (c && c.id === cobrancaId && c.status !== r.status ? { ...c, status: r.status } : c));
        }
      } finally {
        consultando = false;
      }
    }, INTERVALO_MS);
    return () => clearInterval(timer);
  }, [acompanhando, cobrancaId]);

  function fechar(next: boolean) {
    if (!next) {
      setErro(null);
      setPedirCpf(false);
      setCpf("");
      setCobranca(undefined);
    }
    onOpenChange(next);
  }

  function gerar() {
    setErro(null);
    startTransition(async () => {
      const r = await cobrarAgendamentoAsaas(agendamentoId, pedirCpf ? cpf : undefined);
      if ("error" in r) {
        setErro(r.error);
        if (r.precisaCpf) setPedirCpf(true);
        return;
      }
      setPedirCpf(false);
      setCobranca({
        id: r.cobranca.id,
        valorCentavos: r.cobranca.valorCentavos,
        vencimento: r.cobranca.vencimento,
        invoiceUrl: r.cobranca.invoiceUrl,
        pixCopiaCola: r.cobranca.pixCopiaCola,
        status: "pendente",
      });
      onChanged();
    });
  }

  function enviar() {
    if (!cobranca) return;
    startTransition(async () => {
      const r = await enviarCobrancaWhatsapp(cobranca.id);
      if ("error" in r) toast.error(r.error);
      else toast.success(`Cobrança enviada pro WhatsApp de ${tutorNome}.`);
    });
  }

  function cancelar() {
    if (!cobranca) return;
    startTransition(async () => {
      const r = await cancelarCobrancaAsaas(cobranca.id);
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success("Cobrança cancelada no Asaas.");
      setCobranca(null);
      onChanged();
    });
  }

  const pago = cobranca?.status === "pago";
  const valorDesatualizado = !!cobranca && !pago && cobranca.valorCentavos !== totalCentavos;

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cobrar online</DialogTitle>
          <DialogDescription>
            {tutorNome} · {formatCentavos(cobranca?.valorCentavos ?? totalCentavos)}. Pix, boleto ou cartão pelo
            Asaas; quando pagar, o atendimento vira recebido e entra no Caixa sozinho.
          </DialogDescription>
        </DialogHeader>

        {cobranca === undefined ? (
          <p className="text-sm text-muted-foreground">Carregando...</p>
        ) : cobranca === null ? (
          <div className="flex flex-col gap-3">
            {pedirCpf && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cobranca-cpf">CPF do tutor</Label>
                <Input
                  id="cobranca-cpf"
                  inputMode="numeric"
                  placeholder="000.000.000-00"
                  value={cpf}
                  onChange={(e) => setCpf(e.target.value)}
                  autoFocus
                />
                <p className="text-xs text-muted-foreground">Fica salvo no cadastro do tutor.</p>
              </div>
            )}
            {erro && (
              <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {erro}
              </p>
            )}
          </div>
        ) : pago ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <CheckCircle2 size={56} className="text-emerald-600" />
            <span className="text-lg font-semibold">Pago!</span>
            <span className="text-sm text-muted-foreground">
              {formatCentavos(cobranca.valorCentavos)} recebidos pelo Asaas. O atendimento já está como recebido e o
              valor entrou no Caixa.
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {valorDesatualizado && (
              <p className="rounded-xl bg-sun/25 px-3 py-2 text-xs text-[#5c3d00]">
                O valor do atendimento mudou para {formatCentavos(totalCentavos)}. Cancele e gere de novo.
              </p>
            )}
            {qr && (
              // eslint-disable-next-line @next/next/no-img-element -- data URL gerada aqui
              <img src={qr} alt="QR Code Pix" className="mx-auto size-48 rounded-lg border border-border" />
            )}
            {cobranca.pixCopiaCola && (
              <Button variant="outline" onClick={() => copiar(cobranca.pixCopiaCola!, "Pix copia e cola")}>
                <Copy size={14} /> Copiar Pix copia e cola
              </Button>
            )}
            {cobranca.invoiceUrl && (
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => copiar(cobranca.invoiceUrl!, "Link")}>
                  <Copy size={14} /> Copiar link
                </Button>
                <Button
                  variant="ghost"
                  nativeButton={false}
                  render={<a href={cobranca.invoiceUrl} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLink size={14} /> Abrir
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {cobranca.status === "vencido" ? "Vencida em " : "Vence em "}
              {cobranca.vencimento ? DateTime.fromISO(cobranca.vencimento).toFormat("dd/LL/yyyy") : "—"}.
            </p>
            <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60" />
                <span className="relative inline-flex size-2 rounded-full bg-primary" />
              </span>
              Aguardando o pagamento. Esta janela atualiza sozinha.
            </p>
          </div>
        )}

        <DialogFooter className="flex-col gap-2 sm:flex-row">
          {pago ? (
            <Button onClick={() => fechar(false)}>Fechar</Button>
          ) : cobranca ? (
            <>
              <Button
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={cancelar}
                disabled={isPending}
              >
                <XCircle size={14} /> Cancelar cobrança
              </Button>
              <Button onClick={enviar} disabled={isPending}>
                <Send size={14} /> {isPending ? "Enviando..." : "Enviar no WhatsApp"}
              </Button>
            </>
          ) : (
            <Button onClick={gerar} disabled={isPending || cobranca === undefined || (pedirCpf && !cpf.trim())}>
              {isPending ? "Gerando..." : "Gerar cobrança"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
