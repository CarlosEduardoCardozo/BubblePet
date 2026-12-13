"use server";

import { revalidatePath } from "next/cache";
import { DateTime } from "luxon";
import { semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { enviarMensagemWhatsapp } from "@/lib/whatsapp";
import { lerAdicionais, somaAdicionais } from "@/lib/adicionais";
import { doBanco, somaServicosExtras } from "@/lib/servicos-extras";
import {
  ErroAsaas,
  ambienteDaChave,
  asaas,
  cifrar,
  reais,
  tokenAleatorio,
  type ConexaoAsaas,
} from "@/lib/asaas/api";
import {
  cancelarCobranca,
  consertarWebhook,
  contaDoPetshop,
  criarCobranca,
  garantirCliente,
  pararAssinaturaAsaas,
  registrarWebhook,
  saudeWebhook,
  type CobrancaCriada,
  type SaudeWebhook,
} from "@/lib/asaas/conta";
import { contarEventosComErro, reprocessarEventosComErro, sincronizarCobrancas } from "@/lib/asaas/webhook";
import { textoCobranca } from "@/lib/asaas/avisos";

type ActionResult = { error: string } | { success: true; aviso?: string };

function erroAmigavel(e: unknown): { error: string } {
  if (e instanceof ErroAsaas) return { error: e.message };
  console.error("[asaas]", e);
  return { error: "Não foi possível concluir no Asaas. Tente de novo." };
}

async function petshopAtual() {
  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  return { supabase, petshopId };
}

async function contaOuErro(petshopId: string) {
  const conta = await contaDoPetshop(petshopId);
  if (!conta) return { ok: false as const, error: "Conecte a conta do Asaas em Configurações › Pagamentos." };
  return { ok: true as const, conta };
}

// ---------------------------------------------------------------------------
// Conexão da conta
// ---------------------------------------------------------------------------

export type StatusAsaas =
  | { conectado: false }
  | {
      conectado: true;
      ambiente: "producao" | "sandbox";
      contaNome: string | null;
      contaEmail: string | null;
      webhookAtivo: boolean;
      diasVencimento: number;
      conectadoEm: string;
    };

export async function statusAsaas(): Promise<StatusAsaas> {
  const { petshopId } = await petshopAtual();
  const admin = createAdminClient();
  const { data } = await admin
    .from("petshop_asaas")
    .select("ambiente, conta_nome, conta_email, webhook_id, dias_vencimento, conectado_em")
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!data) return { conectado: false };
  return {
    conectado: true,
    ambiente: data.ambiente,
    contaNome: data.conta_nome,
    contaEmail: data.conta_email,
    webhookAtivo: !!data.webhook_id,
    diasVencimento: data.dias_vencimento,
    conectadoEm: data.conectado_em,
  };
}

/**
 * Conecta a conta Asaas do petshop: confere a chave, cadastra o webhook de
 * cobranças apontando pro BubblePet e guarda a chave cifrada.
 */
export async function conectarAsaas(apiKeyBruta: string, diasVencimento: number): Promise<ActionResult> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const apiKey = apiKeyBruta.trim();
  const ambiente = ambienteDaChave(apiKey);
  if (!ambiente) {
    return { error: "Isso não parece uma chave de API do Asaas (começa com $aact_prod_ ou $aact_hmlg_)." };
  }
  const dias = Math.trunc(diasVencimento);
  if (!(dias >= 0 && dias <= 30)) return { error: "Vencimento deve ser de 0 a 30 dias." };

  const { petshopId } = await petshopAtual();
  const conexao: ConexaoAsaas = { ambiente, apiKey };
  const admin = createAdminClient();
  try {
    const info = await asaas<{ name?: string; companyName?: string; email?: string }>(
      conexao,
      "GET",
      "/myAccount/commercialInfo/"
    );
    const { data: anterior } = await admin
      .from("petshop_asaas")
      .select("webhook_id, ambiente, api_key_cifrada")
      .eq("petshop_id", petshopId)
      .maybeSingle();
    const token = tokenAleatorio();
    const webhook = await registrarWebhook(
      conexao,
      petshopId,
      token,
      info.email ?? "",
      // Mesmo ambiente/conta: troca o webhook antigo por um novo.
      anterior?.ambiente === ambiente ? (anterior.webhook_id ?? null) : null
    );
    const { error } = await admin.from("petshop_asaas").upsert({
      petshop_id: petshopId,
      ambiente,
      api_key_cifrada: cifrar(apiKey),
      conta_nome: info.companyName || info.name || null,
      conta_email: info.email ?? null,
      webhook_id: webhook.id,
      webhook_token: token,
      dias_vencimento: dias,
      conectado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString(),
    });
    if (error) return { error: "Não foi possível salvar a conexão." };
    revalidatePath("/configuracoes/pagamentos");
    return { success: true, aviso: webhook.aviso };
  } catch (e) {
    return erroAmigavel(e);
  }
}

export async function atualizarVencimentoAsaas(diasVencimento: number): Promise<ActionResult> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const dias = Math.trunc(diasVencimento);
  if (!(dias >= 0 && dias <= 30)) return { error: "Vencimento deve ser de 0 a 30 dias." };
  const { petshopId } = await petshopAtual();
  const { error } = await createAdminClient()
    .from("petshop_asaas")
    .update({ dias_vencimento: dias, atualizado_em: new Date().toISOString() })
    .eq("petshop_id", petshopId);
  if (error) return { error: "Não foi possível salvar." };
  revalidatePath("/configuracoes/pagamentos");
  return { success: true };
}

export async function desconectarAsaas(): Promise<ActionResult> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  const conta = await contaDoPetshop(petshopId);
  if (conta?.webhookId) {
    await asaas(conta, "DELETE", `/webhooks/${conta.webhookId}`).catch(() => undefined);
  }
  await createAdminClient().from("petshop_asaas").delete().eq("petshop_id", petshopId);
  revalidatePath("/configuracoes/pagamentos");
  return { success: true };
}

// ---------------------------------------------------------------------------
// CPF do tutor (o Asaas exige pra qualquer cobrança)
// ---------------------------------------------------------------------------

async function salvarCpfSePreciso(tutorId: string, cpfBruto?: string): Promise<{ error: string } | null> {
  if (!cpfBruto) return null;
  const cpf = cpfBruto.replace(/\D/g, "");
  if (cpf.length !== 11 && cpf.length !== 14) return { error: "CPF/CNPJ inválido." };
  const supabase = await createClient();
  const { error } = await supabase.from("tutores").update({ cpf }).eq("id", tutorId);
  return error ? { error: "Não foi possível salvar o CPF do tutor." } : null;
}

// ---------------------------------------------------------------------------
// Cobrança do agendamento (avulso)
// ---------------------------------------------------------------------------

export type CobrancaTela = CobrancaCriada & { tutorNome: string; tutorTemTelefone: boolean };

export type ResultadoCobranca = { error: string; precisaCpf?: boolean } | { success: true; cobranca: CobrancaTela };

export async function cobrarAgendamentoAsaas(agendamentoId: string, cpf?: string): Promise<ResultadoCobranca> {
  const bloqueio = await semPermissao("agenda");
  if (bloqueio) return bloqueio;
  const { supabase, petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };

  const { data: ag } = await supabase
    .from("agendamentos")
    .select(
      "id, status, origem_plano, valor_centavos, adicionais, servicos_extras, pago_em, inicio, pets(nome, tutor_id, tutores(nome, telefone, cpf)), servicos(nome)"
    )
    .eq("id", agendamentoId)
    .maybeSingle();
  if (!ag) return { error: "Agendamento não encontrado." };
  if (ag.pago_em) return { error: "Esse atendimento já foi recebido." };
  if (ag.status === "cancelado" || ag.status === "faltou") return { error: "Atendimento cancelado ou com falta não é cobrado." };

  const pet = ag.pets as unknown as {
    nome: string;
    tutor_id: string;
    tutores: { nome: string; telefone: string | null; cpf: string | null } | null;
  } | null;
  if (!pet) return { error: "Pet não encontrado." };
  const erroCpf = await salvarCpfSePreciso(pet.tutor_id, cpf);
  if (erroCpf) return erroCpf;
  if (!cpf && !(pet.tutores?.cpf ?? "").replace(/\D/g, "")) {
    return { error: `Informe o CPF de ${pet.tutores?.nome ?? "tutor"} para gerar a cobrança.`, precisaCpf: true };
  }

  const adic = lerAdicionais(ag.adicionais);
  const total =
    (ag.origem_plano ? 0 : (ag.valor_centavos ?? 0)) +
    (adic.ok ? somaAdicionais(adic.adicionais) : 0) +
    somaServicosExtras(doBanco(ag.servicos_extras));
  if (total <= 0) return { error: "Nada a cobrar neste atendimento." };

  const servico = ag.servicos as unknown as { nome: string } | null;
  const quando = DateTime.fromISO(ag.inicio).setZone("America/Sao_Paulo").toFormat("dd/LL");
  try {
    const cobranca = await criarCobranca(r.conta, {
      origem: "agendamento",
      tutorId: pet.tutor_id,
      valorCentavos: total,
      descricao: `${servico?.nome ?? "Atendimento"} — ${pet.nome} (${quando})`,
      agendamentoId,
    });
    revalidatePath("/agenda");
    return {
      success: true,
      cobranca: { ...cobranca, tutorNome: pet.tutores?.nome ?? "", tutorTemTelefone: !!pet.tutores?.telefone },
    };
  } catch (e) {
    return erroAmigavel(e);
  }
}

export async function cancelarCobrancaAsaas(cobrancaId: string): Promise<ActionResult> {
  const bloqueio = await semPermissao("agenda", "financeiro");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };
  try {
    await cancelarCobranca(r.conta, cobrancaId);
  } catch (e) {
    return erroAmigavel(e);
  }
  revalidatePath("/agenda");
  revalidatePath("/financeiro");
  revalidatePath("/financeiro/cobrancas");
  return { success: true };
}

/** Manda o link (e o Pix copia e cola numa mensagem separada) pro tutor. */
export async function enviarCobrancaWhatsapp(cobrancaId: string): Promise<ActionResult> {
  const bloqueio = await semPermissao("agenda", "financeiro");
  if (bloqueio) return bloqueio;
  const { supabase, petshopId } = await petshopAtual();
  const { data: c } = await supabase
    .from("cobrancas")
    .select("id, tutor_id, descricao, valor_centavos, vencimento, invoice_url, pix_copia_cola, status, tutores(nome, telefone)")
    .eq("id", cobrancaId)
    .maybeSingle();
  if (!c) return { error: "Cobrança não encontrada." };
  if (c.status !== "pendente" && c.status !== "vencido") return { error: "Essa cobrança não está em aberto." };
  const tutor = c.tutores as unknown as { nome: string; telefone: string | null } | null;
  if (!tutor?.telefone) return { error: "O tutor não tem WhatsApp cadastrado." };

  const texto = textoCobranca({
    tutorNome: tutor.nome,
    descricao: c.descricao,
    valorCentavos: c.valor_centavos,
    vencimento: c.vencimento,
    invoiceUrl: c.invoice_url,
    temPix: !!c.pix_copia_cola,
  });
  const envio = await enviarMensagemWhatsapp({
    petshopId,
    tutorId: c.tutor_id,
    numeroE164: tutor.telefone,
    tipo: "fechamento",
    texto,
  });
  if (!envio.ok) return { error: envio.erro };
  if (c.pix_copia_cola) {
    await enviarMensagemWhatsapp({
      petshopId,
      tutorId: c.tutor_id,
      numeroE164: tutor.telefone,
      tipo: "fechamento",
      texto: c.pix_copia_cola,
    });
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Mensalidade recorrente (assinatura no Asaas)
// ---------------------------------------------------------------------------

export async function ativarMensalidadeAsaas(
  assinaturaId: string,
  proximoVencimento: string,
  cpf?: string
): Promise<ResultadoCobranca | { success: true }> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(proximoVencimento) || !DateTime.fromISO(proximoVencimento).isValid) {
    return { error: "Data do primeiro vencimento inválida." };
  }
  if (proximoVencimento < DateTime.now().setZone("America/Sao_Paulo").toISODate()!) {
    return { error: "O primeiro vencimento não pode ser no passado." };
  }
  const { supabase, petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };

  const { data: a } = await supabase
    .from("assinaturas")
    .select(
      "id, status, preco_centavos, asaas_subscription_id, pets(nome, tutor_id, tutores(nome, cpf)), planos(nome, preco_centavos), assinatura_pets_adicionais(preco_centavos)"
    )
    .eq("id", assinaturaId)
    .maybeSingle();
  if (!a) return { error: "Plano do pet não encontrado." };
  if (a.status !== "ativa") return { error: "O plano precisa estar ativo." };
  if (a.asaas_subscription_id) return { error: "A mensalidade desse plano já é cobrada pelo Asaas." };

  const pet = a.pets as unknown as { nome: string; tutor_id: string; tutores: { nome: string; cpf: string | null } | null } | null;
  const plano = a.planos as unknown as { nome: string; preco_centavos: number } | null;
  if (!pet || !plano) return { error: "Plano do pet não encontrado." };
  const erroCpf = await salvarCpfSePreciso(pet.tutor_id, cpf);
  if (erroCpf) return erroCpf;
  if (!cpf && !(pet.tutores?.cpf ?? "").replace(/\D/g, "")) {
    return { error: `Informe o CPF de ${pet.tutores?.nome ?? "tutor"} para cobrar pelo Asaas.`, precisaCpf: true };
  }

  const adicionais = (a.assinatura_pets_adicionais as { preco_centavos: number }[] | null) ?? [];
  const valor = (a.preco_centavos ?? plano.preco_centavos) + adicionais.reduce((s, x) => s + x.preco_centavos, 0);
  if (valor < 500) return { error: "O Asaas só cobra a partir de R$ 5,00." };

  try {
    const customer = await garantirCliente(r.conta, pet.tutor_id);
    const sub = await asaas<{ id: string }>(r.conta, "POST", "/subscriptions", {
      customer,
      billingType: "UNDEFINED",
      value: reais(valor),
      nextDueDate: proximoVencimento,
      cycle: "MONTHLY",
      description: `Mensalidade ${plano.nome} — ${pet.nome}`,
      externalReference: `assinatura:${a.id}`,
    });
    const { error } = await createAdminClient()
      .from("assinaturas")
      .update({ asaas_subscription_id: sub.id, asaas_ambiente: r.conta.ambiente, asaas_desde: proximoVencimento })
      .eq("id", a.id)
      .eq("petshop_id", petshopId);
    if (error) {
      await asaas(r.conta, "DELETE", `/subscriptions/${sub.id}`).catch(() => undefined);
      return { error: "Não foi possível salvar a assinatura." };
    }
  } catch (e) {
    return erroAmigavel(e);
  }
  revalidatePath("/tutores-pets");
  revalidatePath("/financeiro");
  return { success: true };
}

/** Para a cobrança recorrente no Asaas (cobranças em aberto dela somem; as pagas ficam). */
export async function pararMensalidadeAsaas(assinaturaId: string): Promise<ActionResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  try {
    await pararAssinaturaAsaas(petshopId, assinaturaId);
  } catch (e) {
    return erroAmigavel(e);
  }
  revalidatePath("/tutores-pets");
  revalidatePath("/financeiro");
  return { success: true };
}

/** Busca no Asaas o status das cobranças em aberto (plano B do webhook). */
export async function sincronizarCobrancasAsaas(): Promise<
  { error: string } | { success: true; verificadas: number; atualizadas: number }
> {
  const bloqueio = await semPermissao("financeiro");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };
  try {
    const resultado = await sincronizarCobrancas(r.conta);
    revalidatePath("/financeiro");
    revalidatePath("/financeiro/cobrancas");
    revalidatePath("/caixa");
    revalidatePath("/agenda");
    return { success: true, ...resultado };
  } catch (e) {
    return erroAmigavel(e);
  }
}

export type StatusCobranca = "pendente" | "pago" | "vencido" | "cancelado" | "estornado";

/**
 * Status de uma cobrança, para a tela acompanhar o pagamento ao vivo. Com
 * `perguntarAoAsaas`, se aqui ainda estiver em aberto, confere direto no
 * Asaas (cobre o webhook atrasado ou fora do ar).
 */
export async function consultarCobrancaAsaas(
  cobrancaId: string,
  perguntarAoAsaas = false
): Promise<{ error: string } | { status: StatusCobranca }> {
  const { supabase, petshopId } = await petshopAtual();
  const ler = async () =>
    (await supabase.from("cobrancas").select("status").eq("id", cobrancaId).maybeSingle()).data?.status as
      | StatusCobranca
      | undefined;
  const antes = await ler();
  if (!antes) return { error: "Cobrança não encontrada." };
  if (!perguntarAoAsaas || (antes !== "pendente" && antes !== "vencido")) return { status: antes };

  const conta = await contaDoPetshop(petshopId);
  if (!conta) return { status: antes };
  try {
    const { atualizadas } = await sincronizarCobrancas(conta, { cobrancaId });
    if (atualizadas === 0) return { status: antes };
  } catch {
    // Asaas fora do ar: na próxima consulta tenta de novo.
    return { status: antes };
  }
  revalidatePath("/financeiro");
  revalidatePath("/financeiro/cobrancas");
  revalidatePath("/caixa");
  revalidatePath("/agenda");
  return { status: (await ler()) ?? antes };
}

// ---------------------------------------------------------------------------
// Saúde da integração (webhook e eventos parados)
// ---------------------------------------------------------------------------

export type SaudeAsaas = { webhook: SaudeWebhook; eventosComErro: number } | null;

/** Situação do webhook no Asaas e quantos avisos de pagamento ficaram com erro. */
export async function saudeAsaas(): Promise<SaudeAsaas> {
  const { petshopId } = await petshopAtual();
  const conta = await contaDoPetshop(petshopId).catch(() => null);
  if (!conta) return null;
  const [webhook, eventosComErro] = await Promise.all([saudeWebhook(conta), contarEventosComErro(petshopId)]);
  return { webhook, eventosComErro };
}

export async function consertarWebhookAsaas(): Promise<ActionResult> {
  const bloqueio = await semPermissao("configuracoes", "financeiro");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  try {
    const r = await consertarWebhook(petshopId);
    revalidatePath("/configuracoes/pagamentos");
    revalidatePath("/financeiro/cobrancas");
    return { success: true, aviso: r.aviso };
  } catch (e) {
    return erroAmigavel(e);
  }
}

/** Processa de novo os avisos de pagamento que deram erro. */
export async function reprocessarEventosAsaas(): Promise<
  { error: string } | { success: true; reprocessados: number; comErro: number; ultimoErro: string | null }
> {
  const bloqueio = await semPermissao("configuracoes", "financeiro");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };
  const resultado = await reprocessarEventosComErro(r.conta);
  revalidatePath("/financeiro");
  revalidatePath("/financeiro/cobrancas");
  revalidatePath("/caixa");
  revalidatePath("/agenda");
  revalidatePath("/configuracoes/pagamentos");
  return { success: true, ...resultado };
}

// ---------------------------------------------------------------------------
// Links de pagamento
// ---------------------------------------------------------------------------

export async function criarLinkPagamento(dados: {
  nome: string;
  valorCentavos: number | null;
  recorrente: boolean;
}): Promise<ActionResult> {
  const bloqueio = await semPermissao("financeiro");
  if (bloqueio) return bloqueio;
  const nome = dados.nome.trim();
  if (nome.length < 2 || nome.length > 80) return { error: "Dê um nome de 2 a 80 letras ao link." };
  if (dados.valorCentavos != null && (!Number.isInteger(dados.valorCentavos) || dados.valorCentavos < 500)) {
    return { error: "O valor mínimo do Asaas é R$ 5,00 (ou deixe em branco pro cliente digitar)." };
  }
  if (dados.recorrente && dados.valorCentavos == null) return { error: "Link recorrente precisa de valor." };
  const { petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };

  try {
    const link = await asaas<{ id: string; url: string }>(r.conta, "POST", "/paymentLinks", {
      name: nome,
      billingType: "UNDEFINED",
      chargeType: dados.recorrente ? "RECURRENT" : "DETACHED",
      ...(dados.recorrente ? { subscriptionCycle: "MONTHLY" } : {}),
      ...(dados.valorCentavos != null ? { value: reais(dados.valorCentavos) } : {}),
      dueDateLimitDays: Math.max(1, r.conta.diasVencimento),
      notificationEnabled: false,
    });
    const { error } = await createAdminClient().from("asaas_links").insert({
      petshop_id: petshopId,
      asaas_link_id: link.id,
      nome,
      valor_centavos: dados.valorCentavos,
      recorrente: dados.recorrente,
      url: link.url,
    });
    if (error) return { error: "Link criado no Asaas, mas não foi possível guardar aqui." };
  } catch (e) {
    return erroAmigavel(e);
  }
  revalidatePath("/financeiro/cobrancas");
  return { success: true };
}

export async function desativarLinkPagamento(linkId: string): Promise<ActionResult> {
  const bloqueio = await semPermissao("financeiro");
  if (bloqueio) return bloqueio;
  const { petshopId } = await petshopAtual();
  const r = await contaOuErro(petshopId);
  if (!r.ok) return { error: r.error };
  const admin = createAdminClient();
  const { data: link } = await admin
    .from("asaas_links")
    .select("asaas_link_id")
    .eq("id", linkId)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!link) return { error: "Link não encontrado." };
  try {
    await asaas(r.conta, "DELETE", `/paymentLinks/${link.asaas_link_id}`);
  } catch (e) {
    if (!(e instanceof ErroAsaas) || e.status !== 404) return erroAmigavel(e);
  }
  await admin.from("asaas_links").update({ ativo: false }).eq("id", linkId);
  revalidatePath("/financeiro/cobrancas");
  return { success: true };
}
