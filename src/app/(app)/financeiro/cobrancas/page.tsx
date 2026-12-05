import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/PageHeader";
import { saudeAsaas, statusAsaas } from "@/app/(app)/asaas-actions";
import { CobrancasOnlineView, type CobrancaLinha, type LinkLinha } from "./CobrancasOnlineView";

export default async function CobrancasOnlinePage() {
  const supabase = await createClient();
  const [status, saude, { data: links }, { data: cobrancas }] = await Promise.all([
    statusAsaas(),
    saudeAsaas(),
    supabase
      .from("asaas_links")
      .select("id, nome, valor_centavos, recorrente, url, ativo, criado_em")
      .order("ativo", { ascending: false })
      .order("criado_em", { ascending: false })
      .limit(50),
    supabase
      .from("cobrancas")
      .select("id, origem, descricao, valor_centavos, valor_liquido_centavos, valor_estornado_centavos, status, vencimento, pago_em, invoice_url, forma, criado_em, tutores(nome, telefone)")
      .order("criado_em", { ascending: false })
      .limit(100),
  ]);

  if (!status.conectado) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Cobranças online" description="Pix, boleto, cartão e links de pagamento pelo Asaas." />
        <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-sm">
          <span className="font-medium">Conecte sua conta do Asaas para cobrar online.</span>
          <span className="text-muted-foreground">
            É só colar a chave de API. Depois disso o extrato vai com link de pagamento, dá pra cobrar o avulso no
            agendamento, ativar mensalidade recorrente e criar links.
          </span>
          <Link href="/configuracoes/pagamentos" className="self-start font-medium text-primary hover:underline">
            Ir para Configurações › Pagamentos
          </Link>
        </div>
      </div>
    );
  }

  return (
    <CobrancasOnlineView
      sandbox={status.ambiente === "sandbox"}
      saude={saude}
      links={(links ?? []) as LinkLinha[]}
      cobrancas={(cobrancas ?? []).map((c) => ({
        id: c.id,
        origem: c.origem,
        descricao: c.descricao,
        valorCentavos: c.valor_centavos,
        liquidoCentavos: c.valor_liquido_centavos,
        estornadoCentavos: c.valor_estornado_centavos ?? 0,
        status: c.status,
        vencimento: c.vencimento,
        pagoEm: c.pago_em,
        invoiceUrl: c.invoice_url,
        forma: c.forma,
        criadoEm: c.criado_em,
        tutorNome: (c.tutores as unknown as { nome: string } | null)?.nome ?? null,
        tutorTemWhatsapp: !!(c.tutores as unknown as { telefone: string | null } | null)?.telefone,
      })) as CobrancaLinha[]}
    />
  );
}
