import "server-only";

import { DateTime } from "luxon";
import { createAdminClient } from "@/lib/supabase/admin";
import { appUrl } from "@/lib/app-url";
import {
  ErroAsaas,
  asaas,
  cifrar,
  decifrar,
  reais,
  tokenAleatorio,
  type AmbienteAsaas,
  type ConexaoAsaas,
  type PagamentoAsaas,
  type PixQrCode,
} from "./api";
import { encerrarCobrancaAberta } from "./webhook";

const ZONE = "America/Sao_Paulo";

/** Eventos de cobrança que o webhook recebe. */
export const EVENTOS_WEBHOOK = [
  "PAYMENT_CREATED",
  "PAYMENT_CONFIRMED",
  "PAYMENT_RECEIVED",
  "PAYMENT_OVERDUE",
  "PAYMENT_DELETED",
  "PAYMENT_RESTORED",
  "PAYMENT_REFUNDED",
  "PAYMENT_PARTIALLY_REFUNDED",
  "PAYMENT_RECEIVED_IN_CASH_UNDONE",
];

export type ContaAsaas = ConexaoAsaas & {
  petshopId: string;
  diasVencimento: number;
  webhookToken: string;
  webhookId: string | null;
};

/** Conta Asaas conectada do petshop (com a chave já decifrada), ou null. */
export async function contaDoPetshop(petshopId: string): Promise<ContaAsaas | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("petshop_asaas")
    .select("ambiente, api_key_cifrada, dias_vencimento, webhook_token, webhook_id")
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!data) return null;
  return {
    petshopId,
    ambiente: data.ambiente as AmbienteAsaas,
    apiKey: decifrar(data.api_key_cifrada),
    diasVencimento: data.dias_vencimento,
    webhookToken: data.webhook_token,
    webhookId: data.webhook_id,
  };
}

export function urlWebhook(base: string, petshopId: string): string {
  return `${base}/api/webhooks/asaas/${petshopId}`;
}

/**
 * Cria (ou recria) o webhook de cobranças na conta do petshop apontando pra
 * cá. Localhost não é alcançável pelo Asaas: aí só avisa.
 */
export async function registrarWebhook(
  conexao: ConexaoAsaas,
  petshopId: string,
  token: string,
  email: string,
  webhookAntigo: string | null
): Promise<{ id: string | null; aviso?: string }> {
  const base = await appUrl();
  if (/localhost|127\.0\.0\.1/.test(base)) {
    return { id: null, aviso: "Webhook não registrado: o endereço do app é local. Em produção ele é criado ao conectar." };
  }
  if (webhookAntigo) {
    await asaas(conexao, "DELETE", `/webhooks/${webhookAntigo}`).catch(() => undefined);
  }
  const criado = await asaas<{ id: string }>(conexao, "POST", "/webhooks", {
    name: "BubblePet",
    url: urlWebhook(base, petshopId),
    email,
    enabled: true,
    interrupted: false,
    apiVersion: 3,
    authToken: token,
    sendType: "SEQUENTIALLY",
    events: EVENTOS_WEBHOOK,
  });
  return { id: criado.id };
}

/** Cliente do Asaas do tutor: procura pelo CPF antes de criar (o Asaas aceita duplicado). */
export async function garantirCliente(conta: ContaAsaas, tutorId: string): Promise<string> {
  const admin = createAdminClient();
  const { data: salvo } = await admin
    .from("asaas_clientes")
    .select("asaas_customer_id")
    .eq("petshop_id", conta.petshopId)
    .eq("tutor_id", tutorId)
    .eq("ambiente", conta.ambiente)
    .maybeSingle();
  if (salvo) return salvo.asaas_customer_id;

  const { data: tutor } = await admin
    .from("tutores")
    .select("id, nome, telefone, email, cpf")
    .eq("id", tutorId)
    .eq("petshop_id", conta.petshopId)
    .maybeSingle();
  if (!tutor) throw new ErroAsaas("Tutor não encontrado.", 404);
  const cpf = (tutor.cpf ?? "").replace(/\D/g, "");
  if (cpf.length !== 11 && cpf.length !== 14) {
    throw new ErroAsaas(`O Asaas exige o CPF de ${tutor.nome} para gerar a cobrança.`, 422);
  }

  const busca = await asaas<{ data: { id: string; deleted?: boolean }[] }>(
    conta,
    "GET",
    `/customers?cpfCnpj=${cpf}&limit=1`
  );
  let id = busca.data.find((c) => !c.deleted)?.id;
  if (!id) {
    const telefone = (tutor.telefone ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
    const criado = await asaas<{ id: string }>(conta, "POST", "/customers", {
      name: tutor.nome,
      cpfCnpj: cpf,
      ...(telefone ? { mobilePhone: telefone } : {}),
      ...(tutor.email ? { email: tutor.email } : {}),
      externalReference: tutor.id,
      notificationDisabled: true,
    });
    id = criado.id;
  }
  await admin
    .from("asaas_clientes")
    .upsert({ petshop_id: conta.petshopId, tutor_id: tutorId, asaas_customer_id: id, ambiente: conta.ambiente });
  return id;
}

export type CobrancaCriada = {
  id: string;
  invoiceUrl: string | null;
  boletoUrl: string | null;
  pixCopiaCola: string | null;
  pixQrBase64: string | null;
  valorCentavos: number;
  vencimento: string;
};

export function vencimentoPadrao(conta: ContaAsaas): string {
  return DateTime.now().setZone(ZONE).plus({ days: conta.diasVencimento }).toISODate()!;
}

/**
 * Gera a cobrança no Asaas (o tutor escolhe Pix, boleto ou cartão na página
 * do Asaas) e guarda em `cobrancas`. Se já existe uma pendente do mesmo
 * extrato/agendamento com o mesmo valor, reaproveita; as outras em aberto
 * (valor diferente ou já vencidas) saem do Asaas, pra o tutor não ter dois
 * links valendo.
 */
export async function criarCobranca(
  conta: ContaAsaas,
  dados: {
    origem: "extrato" | "agendamento";
    tutorId: string;
    valorCentavos: number;
    descricao: string;
    fechamentoId?: string;
    agendamentoId?: string;
    vencimento?: string;
  }
): Promise<CobrancaCriada> {
  if (dados.valorCentavos < 500) throw new ErroAsaas("O Asaas só cobra a partir de R$ 5,00.", 422);
  const admin = createAdminClient();

  let existente = admin
    .from("cobrancas")
    .select("id, asaas_payment_id, ambiente, status, valor_centavos, invoice_url, boleto_url, pix_copia_cola, vencimento")
    .eq("petshop_id", conta.petshopId)
    .in("status", ["pendente", "vencido"]);
  existente = dados.fechamentoId
    ? existente.eq("fechamento_id", dados.fechamentoId)
    : existente.eq("agendamento_id", dados.agendamentoId!);
  const { data: abertas } = await existente.order("criado_em", { ascending: false });
  let reaproveitar: NonNullable<typeof abertas>[number] | null = null;
  for (const p of abertas ?? []) {
    const igual = p.ambiente === conta.ambiente && p.status === "pendente" && p.valor_centavos === dados.valorCentavos;
    if (!reaproveitar && igual) {
      reaproveitar = p;
      continue;
    }
    // Valor mudou (ex.: extrato recalculado) ou venceu: a antiga sai do Asaas.
    if ((await encerrarCobrancaAberta(conta, p.id)) === "paga") {
      throw new ErroAsaas(
        dados.fechamentoId ? "Esse extrato acabou de ser pago pelo Asaas." : "Esse atendimento acabou de ser pago pelo Asaas.",
        409
      );
    }
  }
  if (reaproveitar) {
    const p = reaproveitar;
    const qr = await pixQrCode(conta, p.asaas_payment_id);
    return {
      id: p.id,
      invoiceUrl: p.invoice_url,
      boletoUrl: p.boleto_url,
      pixCopiaCola: qr?.payload ?? p.pix_copia_cola,
      pixQrBase64: qr?.encodedImage ?? null,
      valorCentavos: p.valor_centavos,
      vencimento: p.vencimento,
    };
  }

  const customer = await garantirCliente(conta, dados.tutorId);
  const vencimento = dados.vencimento ?? vencimentoPadrao(conta);
  const pagamento = await asaas<PagamentoAsaas>(conta, "POST", "/payments", {
    customer,
    billingType: "UNDEFINED",
    value: reais(dados.valorCentavos),
    dueDate: vencimento,
    description: dados.descricao.slice(0, 500),
    externalReference: dados.fechamentoId
      ? `extrato:${dados.fechamentoId}`
      : `agendamento:${dados.agendamentoId}`,
  });
  const qr = await pixQrCode(conta, pagamento.id);

  const { data: linha, error } = await admin
    .from("cobrancas")
    .insert({
      petshop_id: conta.petshopId,
      origem: dados.origem,
      ambiente: conta.ambiente,
      tutor_id: dados.tutorId,
      fechamento_id: dados.fechamentoId ?? null,
      agendamento_id: dados.agendamentoId ?? null,
      asaas_payment_id: pagamento.id,
      descricao: dados.descricao,
      valor_centavos: dados.valorCentavos,
      status: "pendente",
      vencimento,
      invoice_url: pagamento.invoiceUrl ?? null,
      boleto_url: pagamento.bankSlipUrl ?? null,
      pix_copia_cola: qr?.payload ?? null,
    })
    .select("id")
    .single();
  if (error || !linha) {
    // Não deixa cobrança órfã no Asaas.
    await asaas(conta, "DELETE", `/payments/${pagamento.id}`).catch(() => undefined);
    throw new ErroAsaas("Não foi possível guardar a cobrança.", 500);
  }
  return {
    id: linha.id,
    invoiceUrl: pagamento.invoiceUrl ?? null,
    boletoUrl: pagamento.bankSlipUrl ?? null,
    pixCopiaCola: qr?.payload ?? null,
    pixQrBase64: qr?.encodedImage ?? null,
    valorCentavos: dados.valorCentavos,
    vencimento,
  };
}

export async function pixQrCode(conta: ContaAsaas, paymentId: string): Promise<PixQrCode | null> {
  try {
    return await asaas<PixQrCode>(conta, "GET", `/payments/${paymentId}/pixQrCode`);
  } catch {
    // Conta sem Pix habilitado: o tutor paga pela página (boleto/cartão).
    return null;
  }
}

/** Remove a cobrança em aberto no Asaas e marca como cancelada aqui. */
export async function cancelarCobranca(conta: ContaAsaas, cobrancaId: string): Promise<void> {
  if ((await encerrarCobrancaAberta(conta, cobrancaId)) === "paga") {
    throw new ErroAsaas("O tutor já pagou essa cobrança. O status foi atualizado.", 409);
  }
}

/**
 * Antes de receber à mão (no caixa ou marcando o extrato como pago): tira do
 * Asaas as cobranças em aberto daquele extrato/atendimento, senão o tutor
 * ainda pode pagar o link e o valor entra duas vezes. Se descobrir que ele
 * já pagou online, registra e devolve o erro pra não receber de novo.
 */
export async function liberarCobrancasAbertas(
  petshopId: string,
  alvo: { fechamentoId: string } | { agendamentoId: string } | { agendamentoIds: string[] }
): Promise<{ error: string } | null> {
  if ("agendamentoIds" in alvo && alvo.agendamentoIds.length === 0) return null;
  const admin = createAdminClient();
  let consulta = admin
    .from("cobrancas")
    .select("id")
    .eq("petshop_id", petshopId)
    .in("status", ["pendente", "vencido"]);
  consulta =
    "fechamentoId" in alvo
      ? consulta.eq("fechamento_id", alvo.fechamentoId)
      : "agendamentoIds" in alvo
        ? consulta.in("agendamento_id", alvo.agendamentoIds)
        : consulta.eq("agendamento_id", alvo.agendamentoId);
  const { data: abertas } = await consulta;
  if (!abertas?.length) return null;

  const conta = await contaDoPetshop(petshopId).catch(() => null);
  if (!conta) {
    // Asaas desconectado: não dá pra cancelar lá; aqui deixa de contar como aberta.
    await admin
      .from("cobrancas")
      .update({ status: "cancelado", atualizado_em: new Date().toISOString() })
      .in("id", abertas.map((c) => c.id));
    return null;
  }
  try {
    for (const c of abertas) {
      if ((await encerrarCobrancaAberta(conta, c.id)) === "paga") {
        return {
          error:
            "fechamentoId" in alvo
              ? "O tutor já pagou esse extrato pelo Asaas. O status foi atualizado; não precisa receber de novo."
              : "agendamentoIds" in alvo
                ? "Um atendimento deste extrato acabou de ser pago pelo Asaas. Atualize o fechamento antes de enviar."
                : "O tutor já pagou esse atendimento pelo Asaas. O status foi atualizado; não precisa receber de novo.",
        };
      }
    }
  } catch (e) {
    return {
      error:
        e instanceof ErroAsaas
          ? `Não foi possível cancelar a cobrança em aberto no Asaas: ${e.message}`
          : "Não foi possível cancelar a cobrança em aberto no Asaas. Tente de novo.",
    };
  }
  return null;
}

/**
 * Para a assinatura recorrente no Asaas e solta do plano do pet. Usado pelo
 * botão "parar" e quando o plano do pet é cancelado no BubblePet.
 */
export async function pararAssinaturaAsaas(petshopId: string, assinaturaId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: a } = await admin
    .from("assinaturas")
    .select("asaas_subscription_id")
    .eq("id", assinaturaId)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!a?.asaas_subscription_id) return;
  const conta = await contaDoPetshop(petshopId);
  if (conta) {
    try {
      await asaas(conta, "DELETE", `/subscriptions/${a.asaas_subscription_id}`);
    } catch (e) {
      if (!(e instanceof ErroAsaas) || e.status !== 404) throw e;
    }
  }
  await admin
    .from("assinaturas")
    .update({ asaas_subscription_id: null, asaas_ambiente: null, asaas_desde: null })
    .eq("id", assinaturaId)
    .eq("petshop_id", petshopId);
}

export { cifrar };

// --- Valor da mensalidade --------------------------------------------------

/** Mensalidade do plano do pet: valor combinado (ou o do plano) + pets adicionais. */
export async function valorMensalidade(petshopId: string, assinaturaId: string): Promise<number | null> {
  const { data: a } = await createAdminClient()
    .from("assinaturas")
    .select("preco_centavos, planos(preco_centavos), assinatura_pets_adicionais(preco_centavos)")
    .eq("id", assinaturaId)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!a) return null;
  const plano = a.planos as unknown as { preco_centavos: number } | null;
  const adicionais = (a.assinatura_pets_adicionais as { preco_centavos: number }[] | null) ?? [];
  return (a.preco_centavos ?? plano?.preco_centavos ?? 0) + adicionais.reduce((s, x) => s + x.preco_centavos, 0);
}

/**
 * Depois de mudar o valor do plano do pet (preço, pet adicional, preço do
 * plano): leva o valor novo pra assinatura do Asaas, inclusive para as
 * mensalidades já geradas e ainda não pagas. Devolve um aviso se não deu
 * (a mudança aqui no BubblePet já foi salva), ou null.
 */
export async function atualizarValorAssinaturaAsaas(petshopId: string, assinaturaId: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data: a } = await admin
    .from("assinaturas")
    .select("asaas_subscription_id, asaas_ambiente")
    .eq("id", assinaturaId)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!a?.asaas_subscription_id) return null;

  const valor = await valorMensalidade(petshopId, assinaturaId);
  if (valor == null) return null;
  if (valor < 500) return "No Asaas a mensalidade continua com o valor antigo: o mínimo lá é R$ 5,00.";
  const conta = await contaDoPetshop(petshopId).catch(() => null);
  if (!conta || conta.ambiente !== a.asaas_ambiente) {
    return "Conecte de novo a conta do Asaas para atualizar o valor da mensalidade lá.";
  }
  try {
    await asaas(conta, "PUT", `/subscriptions/${a.asaas_subscription_id}`, {
      value: reais(valor),
      updatePendingPayments: true,
    });
  } catch (e) {
    return `O valor não foi atualizado no Asaas: ${e instanceof ErroAsaas ? e.message : "tente de novo."}`;
  }
  // O Asaas só muda as mensalidades pendentes (as vencidas ficam com o valor
  // antigo lá); o Pix antigo delas não vale mais.
  await admin
    .from("cobrancas")
    .update({ valor_centavos: valor, pix_copia_cola: null, atualizado_em: new Date().toISOString() })
    .eq("petshop_id", petshopId)
    .eq("asaas_subscription_id", a.asaas_subscription_id)
    .eq("status", "pendente");
  return null;
}

// --- Saúde do webhook ------------------------------------------------------

export type SaudeWebhook = "ok" | "pausado" | "desligado" | "ausente" | "indisponivel";

/** Situação real do webhook no Asaas: o Asaas pausa a fila depois de falhas seguidas. */
export async function saudeWebhook(conta: ContaAsaas): Promise<SaudeWebhook> {
  if (!conta.webhookId) return "ausente";
  try {
    const w = await asaas<{ enabled?: boolean; interrupted?: boolean }>(conta, "GET", `/webhooks/${conta.webhookId}`);
    if (w.interrupted) return "pausado";
    if (w.enabled === false) return "desligado";
    return "ok";
  } catch (e) {
    if (e instanceof ErroAsaas && e.status === 404) return "ausente";
    return "indisponivel";
  }
}

/**
 * Reativa a fila do webhook (pausada ou desligada) ou, se ele sumiu, cadastra
 * um novo com token novo. Devolve um aviso quando não dá daqui (app local).
 */
export async function consertarWebhook(petshopId: string): Promise<{ aviso?: string }> {
  const conta = await contaDoPetshop(petshopId);
  if (!conta) throw new ErroAsaas("Conecte a conta do Asaas em Configurações › Pagamentos.", 400);
  const saude = await saudeWebhook(conta);
  if (saude === "ok") return {};
  if (saude === "pausado" || saude === "desligado") {
    await asaas(conta, "PUT", `/webhooks/${conta.webhookId}`, { enabled: true, interrupted: false });
    return {};
  }
  if (saude === "indisponivel") throw new ErroAsaas("Não foi possível falar com o Asaas. Tente de novo em instantes.", 0);

  const admin = createAdminClient();
  const { data } = await admin.from("petshop_asaas").select("conta_email").eq("petshop_id", petshopId).maybeSingle();
  // Token novo gravado antes de cadastrar: o primeiro aviso do webhook novo
  // já chega com o token que o BubblePet conhece. O antigo não existe mais.
  const token = tokenAleatorio();
  await admin
    .from("petshop_asaas")
    .update({ webhook_token: token, atualizado_em: new Date().toISOString() })
    .eq("petshop_id", petshopId);
  const webhook = await registrarWebhook(conta, petshopId, token, data?.conta_email ?? "", null);
  if (!webhook.id) return { aviso: webhook.aviso };
  await admin
    .from("petshop_asaas")
    .update({ webhook_id: webhook.id, atualizado_em: new Date().toISOString() })
    .eq("petshop_id", petshopId);
  return {};
}
