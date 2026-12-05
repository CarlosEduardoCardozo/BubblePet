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
  type AmbienteAsaas,
  type ConexaoAsaas,
  type PagamentoAsaas,
  type PixQrCode,
} from "./api";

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
 * extrato/agendamento com o mesmo valor, reaproveita.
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
    .select("id, asaas_payment_id, valor_centavos, invoice_url, boleto_url, pix_copia_cola, vencimento")
    .eq("petshop_id", conta.petshopId)
    .eq("ambiente", conta.ambiente)
    .eq("status", "pendente");
  existente = dados.fechamentoId
    ? existente.eq("fechamento_id", dados.fechamentoId)
    : existente.eq("agendamento_id", dados.agendamentoId!);
  const { data: pendentes } = await existente;
  for (const p of pendentes ?? []) {
    if (p.valor_centavos === dados.valorCentavos) {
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
    // Valor mudou (ex.: extrato recalculado): a antiga sai do Asaas.
    await cancelarCobranca(conta, p.id);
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

async function pixQrCode(conta: ContaAsaas, paymentId: string): Promise<PixQrCode | null> {
  try {
    return await asaas<PixQrCode>(conta, "GET", `/payments/${paymentId}/pixQrCode`);
  } catch {
    // Conta sem Pix habilitado: o tutor paga pela página (boleto/cartão).
    return null;
  }
}

/** Remove a cobrança pendente no Asaas e marca como cancelada aqui. */
export async function cancelarCobranca(conta: ContaAsaas, cobrancaId: string): Promise<void> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("cobrancas")
    .select("asaas_payment_id, status")
    .eq("id", cobrancaId)
    .eq("petshop_id", conta.petshopId)
    .maybeSingle();
  if (!data || data.status !== "pendente") return;
  try {
    await asaas(conta, "DELETE", `/payments/${data.asaas_payment_id}`);
  } catch (e) {
    if (!(e instanceof ErroAsaas) || e.status !== 404) throw e;
  }
  await admin
    .from("cobrancas")
    .update({ status: "cancelado", atualizado_em: new Date().toISOString() })
    .eq("id", cobrancaId);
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
    .update({ asaas_subscription_id: null, asaas_ambiente: null })
    .eq("id", assinaturaId)
    .eq("petshop_id", petshopId);
}

export { cifrar };
