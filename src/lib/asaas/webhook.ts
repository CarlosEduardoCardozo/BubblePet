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
  asaas_payment_id: string;
  petshop_id: string;
  origem: "extrato" | "agendamento" | "assinatura" | "link";
  tutor_id: string | null;
  fechamento_id: string | null;
  agendamento_id: string | null;
  assinatura_id: string | null;
  status: string;
  descricao: string | null;
  valor_centavos: number;
  valor_estornado_centavos: number;
};

const COLUNAS =
  "id, asaas_payment_id, petshop_id, origem, tutor_id, fechamento_id, agendamento_id, assinatura_id, status, descricao, valor_centavos, valor_estornado_centavos";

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
    .select("id, nome")
    .eq("petshop_id", petshopId)
    .eq("tipo", "entrada")
    .in("nome", [nome, "Outras entradas"]);
  // Categoria renomeada ou apagada: cai em "Outras entradas" (ou fica sem).
  return (data ?? []).find((c) => c.nome === nome)?.id ?? data?.[0]?.id ?? null;
}

/** Caixa onde entra o dinheiro do Asaas: o principal, senão o primeiro ativo. */
async function caixaDoAsaas(petshopId: string): Promise<string> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("caixas")
    .select("id, principal")
    .eq("petshop_id", petshopId)
    .eq("ativo", true)
    .order("principal", { ascending: false })
    .order("criado_em")
    .limit(1);
  const id = data?.[0]?.id;
  // Sem caixa nenhum: o evento fica com erro e é reprocessado depois que o
  // petshop criar um (nada é marcado como pago pela metade).
  if (!id) throw new ErroAsaas("Nenhum caixa ativo para lançar o pagamento. Crie um em Configurações › Pagamentos.", 422);
  return id;
}

/** Pago: marca a cobrança, o extrato/agendamento e lança no caixa (uma vez só). */
async function registrarPagamento(c: Cobranca, p: PagamentoAsaas, recebido: boolean): Promise<void> {
  const admin = createAdminClient();
  const agora = new Date().toISOString();
  const dataPagamento = p.clientPaymentDate ?? p.paymentDate ?? p.confirmedDate ?? hoje();
  const bruto = centavos(p.value);
  const liquido = p.netValue != null ? centavos(p.netValue) : bruto;

  const { data: jaLancado } = await admin.from("lancamentos").select("id, status").eq("cobranca_id", c.id);
  // Caixa antes de marcar qualquer coisa: sem caixa, o evento falha inteiro e
  // é reprocessado depois, em vez de ficar pago sem entrada no caixa.
  const caixaId = (jaLancado ?? []).length > 0 ? null : await caixaDoAsaas(c.petshop_id);

  if (c.status !== "pago") {
    await admin
      .from("cobrancas")
      .update({
        status: "pago",
        pago_em: agora,
        // O valor que o Asaas cobrou de fato (pode diferir do daqui se o preço
        // mudou depois que a cobrança venceu). O estorno parcial parte dele.
        valor_centavos: bruto,
        valor_liquido_centavos: liquido,
        forma: p.billingType,
        atualizado_em: agora,
      })
      .eq("id", c.id);
  }

  if (!caixaId) {
    // CONFIRMED já lançou como previsto; RECEIVED é o dinheiro disponível.
    if (recebido) {
      await admin
        .from("lancamentos")
        .update({ status: "realizado", data_recebimento: hoje() })
        .eq("cobranca_id", c.id)
        .neq("status", "realizado");
    }
  } else {
    const categoria = await categoriaId(
      c.petshop_id,
      c.origem === "assinatura" ? "Mensalidade de plano" : c.origem === "link" ? "Outras entradas" : "Banho e tosa"
    );
    const competencia = DateTime.fromISO(dataPagamento, { zone: ZONE }).startOf("month").toISODate()!;
    const { error: erroLancamento } = await admin.from("lancamentos").insert({
      petshop_id: c.petshop_id,
      tipo: "entrada",
      descricao: `Asaas · ${c.descricao ?? "cobrança"}`,
      valor_bruto_centavos: bruto,
      taxa_centavos: Math.max(0, Math.min(bruto, bruto - liquido)),
      metodo_id: null,
      caixa_id: caixaId,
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
    // Falhou: o evento fica com erro e o reprocessamento tenta lançar de novo.
    if (erroLancamento) throw new Error(`Não foi possível lançar no caixa: ${erroLancamento.message}`);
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

type Reembolso = { status?: string; value?: number };

/** Quanto já voltou pro tutor: soma dos reembolsos concluídos. */
async function totalEstornado(
  p: PagamentoAsaas & { refunds?: Reembolso[] | null },
  conexao: ConexaoAsaas | null
): Promise<number | null> {
  const soma = (lista: Reembolso[]) =>
    lista.filter((r) => r.status === "DONE").reduce((s, r) => s + centavos(r.value), 0);
  const doEvento = p.refunds ? soma(p.refunds) : null;
  // O evento pode vir sem a lista, com ela vazia ou com o reembolso ainda em
  // andamento: aí confere direto no Asaas (não vem outro evento depois).
  if (doEvento && doEvento > 0) return doEvento;
  if (!conexao) return doEvento;
  return soma((await asaas<{ data: Reembolso[] }>(conexao, "GET", `/payments/${p.id}/refunds`)).data ?? []);
}

/**
 * Estorno parcial: a cobrança continua paga, mas a entrada no caixa diminui
 * no que voltou pro tutor. Recalcula a partir do valor original, então
 * receber o mesmo evento de novo não desconta duas vezes.
 */
async function registrarEstornoParcial(c: Cobranca, estornado: number): Promise<void> {
  if (estornado <= 0) return;
  if (estornado >= c.valor_centavos) {
    await registrarEstorno(c);
    return;
  }
  const admin = createAdminClient();
  await admin
    .from("cobrancas")
    .update({ valor_estornado_centavos: estornado, atualizado_em: new Date().toISOString() })
    .eq("id", c.id);
  const { data: entradas } = await admin.from("lancamentos").select("id, taxa_centavos").eq("cobranca_id", c.id);
  const bruto = c.valor_centavos - estornado;
  for (const e of entradas ?? []) {
    await admin
      .from("lancamentos")
      .update({ valor_bruto_centavos: bruto, taxa_centavos: Math.min(e.taxa_centavos, bruto) })
      .eq("id", e.id);
  }
}

export async function processarEvento(
  petshopId: string,
  ambiente: string,
  evento: EventoAsaas,
  /** Conta do petshop, para consultar o que o evento não traz (reembolsos). */
  conexao: ConexaoAsaas | null = null
): Promise<void> {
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
  } else if (evento.event === "PAYMENT_PARTIALLY_REFUNDED") {
    if (cobranca.status === "pago") {
      const estornado = await totalEstornado(p, conexao);
      if (estornado != null) await registrarEstornoParcial(cobranca, estornado);
    }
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
    await processarEvento(conta.petshopId, conta.ambiente, { id: `sync:${c.id}:${evento}`, event: evento, payment: p }, conta);
    atualizadas += 1;
  }
  return { verificadas: abertas?.length ?? 0, atualizadas };
}

/**
 * Tira do ar uma cobrança em aberto (pendente ou vencida). Antes confere no
 * Asaas: se o tutor já pagou e o aviso ainda não tinha chegado, registra o
 * pagamento em vez de cancelar e devolve "paga" (quem chamou não deve
 * receber de novo).
 */
export async function encerrarCobrancaAberta(
  conta: ConexaoAsaas & { petshopId: string },
  cobrancaId: string
): Promise<"cancelada" | "paga" | "nada"> {
  const admin = createAdminClient();
  const { data: c } = await admin
    .from("cobrancas")
    .select("id, asaas_payment_id, status, ambiente")
    .eq("id", cobrancaId)
    .eq("petshop_id", conta.petshopId)
    .maybeSingle();
  if (!c || (c.status !== "pendente" && c.status !== "vencido")) return "nada";

  if (c.ambiente === conta.ambiente) {
    let p: (PagamentoAsaas & { deleted?: boolean }) | null = null;
    try {
      p = await asaas<PagamentoAsaas & { deleted?: boolean }>(conta, "GET", `/payments/${c.asaas_payment_id}`);
    } catch (e) {
      if (!(e instanceof ErroAsaas) || e.status !== 404) throw e;
    }
    const evento = p ? eventoDoStatus(p) : null;
    if (p && (evento === "PAYMENT_RECEIVED" || evento === "PAYMENT_CONFIRMED")) {
      await processarEvento(conta.petshopId, conta.ambiente, { id: `encerrar:${c.id}`, event: evento, payment: p }, conta);
      return "paga";
    }
    if (p && !p.deleted) {
      try {
        await asaas(conta, "DELETE", `/payments/${c.asaas_payment_id}`);
      } catch (e) {
        if (!(e instanceof ErroAsaas) || e.status !== 404) throw e;
      }
    }
  }
  // Outra conta/ambiente: não dá pra mexer lá; aqui sai da lista de abertas.
  await admin
    .from("cobrancas")
    .update({ status: "cancelado", atualizado_em: new Date().toISOString() })
    .eq("id", c.id)
    .in("status", ["pendente", "vencido"]);
  return "cancelada";
}

/**
 * Eventos do webhook que falharam (ex.: sem caixa na hora, Asaas fora do ar)
 * ficam guardados com o erro. Processa de novo, do mais antigo pro mais novo.
 */
export async function reprocessarEventosComErro(
  conta: ConexaoAsaas & { petshopId: string }
): Promise<{ reprocessados: number; comErro: number; ultimoErro: string | null }> {
  const admin = createAdminClient();
  const { data: eventos } = await admin
    .from("asaas_eventos")
    .select("id, payload")
    .eq("petshop_id", conta.petshopId)
    .is("processado_em", null)
    .not("erro", "is", null)
    .order("recebido_em")
    .limit(50);

  const resultado = { reprocessados: 0, comErro: 0, ultimoErro: null as string | null };
  for (const e of eventos ?? []) {
    try {
      await processarEvento(conta.petshopId, conta.ambiente, e.payload as EventoAsaas, conta);
      await admin
        .from("asaas_eventos")
        .update({ processado_em: new Date().toISOString(), erro: null })
        .eq("id", e.id);
      resultado.reprocessados += 1;
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      await admin.from("asaas_eventos").update({ erro: mensagem }).eq("id", e.id);
      resultado.comErro += 1;
      resultado.ultimoErro = mensagem;
    }
  }
  return resultado;
}

/** Quantos eventos do webhook estão parados com erro. */
export async function contarEventosComErro(petshopId: string): Promise<number> {
  const { count } = await createAdminClient()
    .from("asaas_eventos")
    .select("id", { count: "exact", head: true })
    .eq("petshop_id", petshopId)
    .is("processado_em", null)
    .not("erro", "is", null);
  return count ?? 0;
}
