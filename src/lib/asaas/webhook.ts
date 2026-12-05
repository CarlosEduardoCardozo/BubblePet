import "server-only";

import { DateTime } from "luxon";
import { createAdminClient } from "@/lib/supabase/admin";
import { asaas, centavos, ErroAsaas, type ConexaoAsaas, type PagamentoAsaas } from "./api";

const ZONE = "America/Sao_Paulo";

export type EventoAsaas = {
  id: string;
  event: string;
  dateCreated?: string;
  payment?: PagamentoAsaas;
};

type Cobranca = {
  id: string;
  petshop_id: string;
  origem: "extrato" | "agendamento" | "assinatura" | "link";
  tutor_id: string | null;
  fechamento_id: string | null;
  agendamento_id: string | null;
  assinatura_id: string | null;
  status: string;
  descricao: string | null;
  valor_centavos: number;
};

const COLUNAS =
  "id, petshop_id, origem, tutor_id, fechamento_id, agendamento_id, assinatura_id, status, descricao, valor_centavos";

const PAGO = new Set(["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"]);
const ESTORNO = new Set(["PAYMENT_REFUNDED", "PAYMENT_RECEIVED_IN_CASH_UNDONE"]);

function hoje(): string {
  return DateTime.now().setZone(ZONE).toISODate()!;
}

/**
 * Cobrança que nasceu no Asaas (mensalidade da assinatura ou pagamento de
 * um link) e que o BubblePet ainda não conhece: cria a linha agora.
 */
async function cobrancaNova(petshopId: string, ambiente: string, p: PagamentoAsaas): Promise<Cobranca | null> {
  const admin = createAdminClient();
  let base: Partial<Cobranca> & { origem: Cobranca["origem"]; link_id?: string | null; asaas_subscription_id?: string | null } | null = null;

  if (p.subscription) {
    const { data: assinatura } = await admin
      .from("assinaturas")
      .select("id, pets(tutor_id, nome), planos(nome)")
      .eq("petshop_id", petshopId)
      .eq("asaas_subscription_id", p.subscription)
      .maybeSingle();
    if (assinatura) {
      const pet = assinatura.pets as unknown as { tutor_id: string; nome: string } | null;
      const plano = assinatura.planos as unknown as { nome: string } | null;
      base = {
        origem: "assinatura",
        assinatura_id: assinatura.id,
        tutor_id: pet?.tutor_id ?? null,
        asaas_subscription_id: p.subscription,
        descricao: `Mensalidade ${plano?.nome ?? "do plano"} — ${pet?.nome ?? ""}`.trim(),
      };
    }
  } else if (p.paymentLink) {
    const { data: link } = await admin
      .from("asaas_links")
      .select("id, nome")
      .eq("petshop_id", petshopId)
      .eq("asaas_link_id", p.paymentLink)
      .maybeSingle();
    if (link) base = { origem: "link", link_id: link.id, descricao: `Link: ${link.nome}` };
  }
  if (!base) return null;

  const { data } = await admin
    .from("cobrancas")
    .upsert(
      {
        petshop_id: petshopId,
        ambiente,
        asaas_payment_id: p.id,
        valor_centavos: centavos(p.value),
        status: "pendente",
        vencimento: p.dueDate ?? null,
        invoice_url: p.invoiceUrl ?? null,
        boleto_url: p.bankSlipUrl ?? null,
        ...base,
      },
      { onConflict: "asaas_payment_id" }
    )
    .select(COLUNAS)
    .single();
  return (data as Cobranca | null) ?? null;
}

async function categoriaId(petshopId: string, nome: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("categorias_financeiras")
    .select("id")
    .eq("petshop_id", petshopId)
    .eq("tipo", "entrada")
    .eq("nome", nome)
    .maybeSingle();
  return data?.id ?? null;
}

/** Pago: marca a cobrança, o extrato/agendamento e lança no caixa (uma vez só). */
async function registrarPagamento(c: Cobranca, p: PagamentoAsaas, recebido: boolean): Promise<void> {
  const admin = createAdminClient();
  const agora = new Date().toISOString();
  const dataPagamento = p.clientPaymentDate ?? p.paymentDate ?? p.confirmedDate ?? hoje();
  const bruto = centavos(p.value);
  const liquido = p.netValue != null ? centavos(p.netValue) : bruto;

  if (c.status !== "pago") {
    await admin
      .from("cobrancas")
      .update({
        status: "pago",
        pago_em: agora,
        valor_liquido_centavos: liquido,
        forma: p.billingType,
        atualizado_em: agora,
      })
      .eq("id", c.id);
  }

  const { data: jaLancado } = await admin.from("lancamentos").select("id, status").eq("cobranca_id", c.id);
  if ((jaLancado ?? []).length > 0) {
    // CONFIRMED já lançou como previsto; RECEIVED é o dinheiro disponível.
    if (recebido) {
      await admin
        .from("lancamentos")
        .update({ status: "realizado", data_recebimento: hoje() })
        .eq("cobranca_id", c.id)
        .neq("status", "realizado");
    }
  } else {
    const { data: caixa } = await admin
      .from("caixas")
      .select("id")
      .eq("petshop_id", c.petshop_id)
      .eq("principal", true)
      .maybeSingle();
    if (caixa) {
      const categoria = await categoriaId(
        c.petshop_id,
        c.origem === "assinatura" ? "Mensalidade de plano" : c.origem === "link" ? "Outras entradas" : "Banho e tosa"
      );
      const competencia = DateTime.fromISO(dataPagamento, { zone: ZONE }).startOf("month").toISODate()!;
      await admin.from("lancamentos").insert({
        petshop_id: c.petshop_id,
        tipo: "entrada",
        descricao: `Asaas · ${c.descricao ?? "cobrança"}`,
        valor_bruto_centavos: bruto,
        taxa_centavos: Math.max(0, Math.min(bruto, bruto - liquido)),
        metodo_id: null,
        caixa_id: caixa.id,
        categoria_id: categoria,
        parcela_numero: 1,
        parcelas_total: 1,
        status: recebido ? "realizado" : "previsto",
        competencia,
        data_lancamento: dataPagamento,
        data_prevista: dataPagamento,
        data_recebimento: recebido ? hoje() : null,
        origem: c.origem === "extrato" ? "extrato" : c.origem === "agendamento" ? "agendamento" : "asaas",
        fechamento_id: c.fechamento_id,
        agendamento_id: c.agendamento_id,
        cobranca_id: c.id,
      });
    }
  }

  if (c.fechamento_id) {
    await admin
      .from("fechamentos")
      .update({ status: "pago", pago_em: agora })
      .eq("id", c.fechamento_id)
      .neq("status", "pago");
  }
  if (c.agendamento_id) {
    await admin.from("agendamentos").update({ pago_em: agora }).eq("id", c.agendamento_id).is("pago_em", null);
  }
}

/** Estorno: a entrada sai do caixa e o extrato/agendamento volta a ficar em aberto. */
async function registrarEstorno(c: Cobranca): Promise<void> {
  const admin = createAdminClient();
  await admin
    .from("cobrancas")
    .update({ status: "estornado", atualizado_em: new Date().toISOString() })
    .eq("id", c.id);
  await admin.from("lancamentos").delete().eq("cobranca_id", c.id);
  if (c.fechamento_id) {
    await admin.from("fechamentos").update({ status: "aberto", pago_em: null }).eq("id", c.fechamento_id);
  }
  if (c.agendamento_id) {
    await admin.from("agendamentos").update({ pago_em: null }).eq("id", c.agendamento_id);
  }
}

export async function processarEvento(petshopId: string, ambiente: string, evento: EventoAsaas): Promise<void> {
  const p = evento.payment;
  if (!p?.id) return;
  const admin = createAdminClient();

  const { data: existente } = await admin
    .from("cobrancas")
    .select(COLUNAS)
    .eq("petshop_id", petshopId)
    .eq("asaas_payment_id", p.id)
    .maybeSingle();
  const cobranca = (existente as Cobranca | null) ?? (await cobrancaNova(petshopId, ambiente, p));
  // Cobrança criada direto no painel do Asaas: não é nossa.
  if (!cobranca) return;

  const agora = new Date().toISOString();
  if (PAGO.has(evento.event)) {
    await registrarPagamento(cobranca, p, evento.event === "PAYMENT_RECEIVED");
  } else if (ESTORNO.has(evento.event)) {
    if (cobranca.status === "pago") await registrarEstorno(cobranca);
  } else if (evento.event === "PAYMENT_OVERDUE") {
    await admin
      .from("cobrancas")
      .update({ status: "vencido", atualizado_em: agora })
      .eq("id", cobranca.id)
      .eq("status", "pendente");
  } else if (evento.event === "PAYMENT_DELETED") {
    await admin
      .from("cobrancas")
      .update({ status: "cancelado", atualizado_em: agora })
      .eq("id", cobranca.id)
      .in("status", ["pendente", "vencido"]);
  } else if (evento.event === "PAYMENT_RESTORED") {
    await admin
      .from("cobrancas")
      .update({ status: "pendente", atualizado_em: agora })
      .eq("id", cobranca.id)
      .eq("status", "cancelado");
  }
}

/** Status da cobrança no Asaas → evento equivalente do webhook. */
function eventoDoStatus(p: PagamentoAsaas & { deleted?: boolean }): string | null {
  if (p.deleted) return "PAYMENT_DELETED";
  switch (p.status) {
    case "RECEIVED":
    case "RECEIVED_IN_CASH":
      return "PAYMENT_RECEIVED";
    case "CONFIRMED":
      return "PAYMENT_CONFIRMED";
    case "OVERDUE":
      return "PAYMENT_OVERDUE";
    case "REFUNDED":
      return "PAYMENT_REFUNDED";
    default:
      return null;
  }
}

/**
 * Plano B do webhook: consulta no Asaas as cobranças em aberto (ou só
 * confirmadas) do petshop e aplica o status atual, como se o evento tivesse
 * chegado. Serve quando o webhook falhou ou ainda não aponta pra cá.
 */
export async function sincronizarCobrancas(
  conta: ConexaoAsaas & { petshopId: string },
  opcoes: { cobrancaId?: string } = {}
): Promise<{ verificadas: number; atualizadas: number }> {
  const admin = createAdminClient();
  let consulta = admin
    .from("cobrancas")
    .select("id, asaas_payment_id, status")
    .eq("petshop_id", conta.petshopId)
    .eq("ambiente", conta.ambiente)
    .in("status", ["pendente", "vencido"]);
  if (opcoes.cobrancaId) consulta = consulta.eq("id", opcoes.cobrancaId);
  const { data: abertas } = await consulta.order("criado_em", { ascending: false }).limit(50);

  let atualizadas = 0;
  for (const c of abertas ?? []) {
    let p: PagamentoAsaas & { deleted?: boolean };
    try {
      p = await asaas(conta, "GET", `/payments/${c.asaas_payment_id}`);
    } catch (e) {
      if (e instanceof ErroAsaas && e.status === 404) {
        p = { id: c.asaas_payment_id, deleted: true } as PagamentoAsaas & { deleted: boolean };
      } else {
        throw e;
      }
    }
    const evento = eventoDoStatus(p);
    if (!evento) continue;
    if (evento === "PAYMENT_OVERDUE" && c.status === "vencido") continue;
    await processarEvento(conta.petshopId, conta.ambiente, { id: `sync:${c.id}:${evento}`, event: evento, payment: p });
    atualizadas += 1;
  }
  return { verificadas: abertas?.length ?? 0, atualizadas };
}
