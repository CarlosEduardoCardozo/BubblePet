"use server";

import { z } from "zod";
import { DateTime } from "luxon";
import { revalidatePath } from "next/cache";
import { acessoAtual, semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { formatCentavos } from "@/lib/currency";
import { doBanco, somaServicosExtras } from "@/lib/servicos-extras";
import { lerAdicionais, somaAdicionais } from "@/lib/adicionais";
import { cancelar, carregarFiscal, emitir, reconsultar, type Fiscal } from "@/lib/fiscal/notas";
import {
  montarNfce,
  montarNfe,
  montarNfse,
  montarNfsen,
  pendenciasConfig,
  pendenciasDestinatario,
  pendenciasItens,
  ROTULO_STATUS,
  type Destinatario,
  type ItemVenda,
  type StatusNota,
} from "@/lib/fiscal/montar";
import type { Ambiente, TipoNota } from "@/lib/fiscal/focus-tipos";

export type ResultadoNota = { error: string } | { success: true; status: StatusNota; mensagem: string | null; notaId: string };

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

const idSchema = z.string().uuid();
const ZONE = "America/Sao_Paulo";

async function fiscalDoUsuario(): Promise<{ petshopId: string; userId: string; fiscal: Fiscal } | { error: string }> {
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };
  const fiscal = await carregarFiscal(acesso.petshopId);
  if (!fiscal?.liberado) return { error: "O módulo fiscal não está ativo para este petshop." };
  return { petshopId: acesso.petshopId, userId: acesso.userId, fiscal };
}

function revalidar() {
  revalidatePath("/fiscal");
  revalidatePath("/vendas");
  revalidatePath("/agenda");
  revalidatePath("/financeiro");
}

function resultado(r: Awaited<ReturnType<typeof emitir>>): ResultadoNota {
  if ("error" in r) return r;
  return { success: true, status: r.status, mensagem: r.mensagem, notaId: r.id };
}

/** Já tem nota viva (autorizada ou em andamento) para essa origem? */
async function notaAtiva(campo: "agendamento_id" | "fechamento_id" | "venda_id", id: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("notas_fiscais")
    .select("status")
    .eq(campo, id)
    .in("status", ["enviando", "processando_autorizacao", "autorizado"])
    .limit(1);
  const s = data?.[0]?.status as StatusNota | undefined;
  return s ? ROTULO_STATUS[s] : null;
}

// ---------- Nota de serviço ----------

function tipoServico(f: Fiscal): TipoNota {
  return f.config.nfse_nacional ? "nfsen" : "nfse";
}

function corpoServico(f: Fiscal, tomador: { nome: string | null; documento: string | null; email: string | null }, valor: number, texto: string) {
  const discriminacao = [f.config.discriminacao_padrao, texto].filter(Boolean).join("\n");
  return f.config.nfse_nacional
    ? montarNfsen({ config: f.config, tomador, valorCentavos: valor, discriminacao })
    : montarNfse({ config: f.config, tomador, valorCentavos: valor, discriminacao });
}

/** NFS-e de um atendimento avulso (botão no agendamento). */
export async function emitirNotaAtendimento(agendamentoId: string): Promise<ResultadoNota> {
  const bloqueio = await semPermissao("agenda", "financeiro");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(agendamentoId).success) return { error: "Atendimento inválido." };
  const ctx = await fiscalDoUsuario();
  if ("error" in ctx) return ctx;
  const tipo = tipoServico(ctx.fiscal);
  const falta = pendenciasConfig(ctx.fiscal.config, tipo);
  if (falta.length) return { error: `Complete a configuração fiscal: ${falta.join(", ")}.` };

  const supabase = await createClient();
  const { data: ag } = await supabase
    .from("agendamentos")
    .select("id, inicio, status, origem_plano, valor_centavos, adicionais, servicos_extras, servicos(nome), pets(nome, tutores(id, nome, cpf, email))")
    .eq("id", agendamentoId)
    .maybeSingle();
  if (!ag) return { error: "Atendimento não encontrado." };
  if (ag.status === "cancelado" || ag.status === "faltou") return { error: "Atendimento cancelado não tem nota." };
  const jaTem = await notaAtiva("agendamento_id", agendamentoId);
  if (jaTem) return { error: `Esse atendimento já tem nota (${jaTem.toLowerCase()}).` };

  const extras = doBanco(ag.servicos_extras);
  const adicionais = lerAdicionais(ag.adicionais);
  const valor =
    (ag.origem_plano ? 0 : (ag.valor_centavos ?? 0)) +
    somaServicosExtras(extras.filter((e) => !e.assinaturaId)) +
    (adicionais.ok ? somaAdicionais(adicionais.adicionais) : 0);
  if (valor <= 0) return { error: "Esse atendimento foi coberto pelo plano. Emita a nota pelo extrato do mês." };

  const pet = um(ag.pets as Um<{ nome: string; tutores: Um<{ id: string; nome: string; cpf: string | null; email: string | null }> }>);
  const tutor = um(pet?.tutores);
  const servico = um(ag.servicos as Um<{ nome: string }>)?.nome ?? "Serviço";
  const data = DateTime.fromISO(ag.inicio).setZone(ZONE).toFormat("dd/LL/yyyy");
  const linhas = [
    `${ag.origem_plano ? "" : `${servico} - ${formatCentavos(ag.valor_centavos ?? 0)}`}`,
    ...extras.filter((e) => !e.assinaturaId).map((e) => `${e.nome} - ${formatCentavos(e.valorCentavos)}`),
    ...(adicionais.ok ? adicionais.adicionais.map((a) => `${a.descricao} - ${formatCentavos(a.valorCentavos)}`) : []),
  ].filter(Boolean);
  const texto = `Pet: ${pet?.nome ?? ""} - atendimento em ${data}\n${linhas.join("\n")}`;
  const tomador = { nome: tutor?.nome ?? null, documento: tutor?.cpf?.replace(/\D/g, "") || null, email: tutor?.email ?? null };

  const r = await emitir({
    petshopId: ctx.petshopId,
    fiscal: ctx.fiscal,
    tipo,
    corpo: corpoServico(ctx.fiscal, tomador, valor, texto),
    valorCentavos: valor,
    tomador,
    origem: { agendamentoId, tutorId: tutor?.id ?? null },
    criadoPor: ctx.userId,
  });
  revalidar();
  return resultado(r);
}

/** NFS-e do extrato do mês (planos e atendimentos do tutor). */
export async function emitirNotaExtrato(fechamentoId: string): Promise<ResultadoNota> {
  const bloqueio = await semPermissao("financeiro");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(fechamentoId).success) return { error: "Extrato inválido." };
  const ctx = await fiscalDoUsuario();
  if ("error" in ctx) return ctx;
  const tipo = tipoServico(ctx.fiscal);
  const falta = pendenciasConfig(ctx.fiscal.config, tipo);
  if (falta.length) return { error: `Complete a configuração fiscal: ${falta.join(", ")}.` };

  const supabase = await createClient();
  const { data: f } = await supabase
    .from("fechamentos")
    .select("id, competencia, itens, total_centavos, tutores(id, nome, cpf, email)")
    .eq("id", fechamentoId)
    .maybeSingle();
  if (!f) return { error: "Extrato não encontrado." };
  if (f.total_centavos <= 0) return { error: "Extrato sem valor a cobrar." };
  const jaTem = await notaAtiva("fechamento_id", fechamentoId);
  if (jaTem) return { error: `Esse extrato já tem nota (${jaTem.toLowerCase()}).` };

  const tutor = um(f.tutores as Um<{ id: string; nome: string; cpf: string | null; email: string | null }>);
  const itens = (Array.isArray(f.itens) ? f.itens : []) as { descricao?: string; petNome?: string; valorCentavos?: number }[];
  const linhas = itens
    .filter((i) => (i.valorCentavos ?? 0) > 0)
    .map((i) => `${i.petNome ? `${i.petNome}: ` : ""}${i.descricao ?? "Serviço"} - ${formatCentavos(i.valorCentavos ?? 0)}`);
  const mes = DateTime.fromISO(f.competencia).setLocale("pt-BR").toFormat("LLLL/yyyy");
  const texto = `Serviços de ${mes}\n${linhas.join("\n")}`;
  const tomador = { nome: tutor?.nome ?? null, documento: tutor?.cpf?.replace(/\D/g, "") || null, email: tutor?.email ?? null };

  const r = await emitir({
    petshopId: ctx.petshopId,
    fiscal: ctx.fiscal,
    tipo,
    corpo: corpoServico(ctx.fiscal, tomador, f.total_centavos, texto),
    valorCentavos: f.total_centavos,
    tomador,
    origem: { fechamentoId, tutorId: tutor?.id ?? null },
    criadoPor: ctx.userId,
  });
  revalidar();
  return resultado(r);
}

// ---------- Produto ----------

const destinatarioSchema = z.object({
  nome: z.string().trim().max(60),
  documento: z.string().transform((v) => v.replace(/\D/g, "")),
  inscricaoEstadual: z.string().trim().max(20).optional(),
  logradouro: z.string().trim().max(60),
  numero: z.string().trim().max(60),
  bairro: z.string().trim().max(60),
  municipio: z.string().trim().max(60),
  uf: z.string().trim().toUpperCase(),
  cep: z.string().transform((v) => v.replace(/\D/g, "")),
  email: z.string().trim().max(120).optional(),
});

/** Cupom (NFC-e) ou NF-e de uma venda de produtos. */
export async function emitirNotaVenda(
  vendaId: string,
  tipo: "nfce" | "nfe",
  destinatarioRaw?: Partial<Destinatario> | null
): Promise<ResultadoNota> {
  const bloqueio = await semPermissao("vendas", "financeiro");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(vendaId).success) return { error: "Venda inválida." };
  if (tipo !== "nfce" && tipo !== "nfe") return { error: "Tipo de nota inválido." };
  const ctx = await fiscalDoUsuario();
  if ("error" in ctx) return ctx;
  const falta = pendenciasConfig(ctx.fiscal.config, tipo);
  if (falta.length) return { error: `Complete a configuração fiscal: ${falta.join(", ")}.` };

  const admin = createAdminClient();
  const { data: venda } = await admin
    .from("vendas")
    .select(
      "id, status, tutor_id, cliente_nome, cliente_documento, desconto_centavos, total_centavos, metodos_pagamento(tipo, descricao), tutores(nome, cpf), venda_itens(produto_id, descricao, quantidade, preco_unitario_centavos, total_centavos, produtos(unidade, ncm, cfop, gtin, cest, icms_origem, icms_situacao))"
    )
    .eq("id", vendaId)
    .eq("petshop_id", ctx.petshopId)
    .maybeSingle();
  if (!venda) return { error: "Venda não encontrada." };
  if (venda.status !== "concluida") return { error: "Venda cancelada não tem nota." };
  const jaTem = await notaAtiva("venda_id", vendaId);
  if (jaTem) return { error: `Essa venda já tem nota (${jaTem.toLowerCase()}).` };

  type LinhaItem = {
    produto_id: string | null;
    descricao: string;
    quantidade: number | string;
    preco_unitario_centavos: number;
    total_centavos: number;
    produtos: Um<{ unidade: string; ncm: string | null; cfop: string | null; gtin: string | null; cest: string | null; icms_origem: number | null; icms_situacao: string | null }>;
  };
  const itens: ItemVenda[] = ((venda.venda_itens as unknown as LinhaItem[]) ?? []).map((i) => {
    const p = um(i.produtos);
    return {
      produtoId: i.produto_id,
      descricao: i.descricao,
      quantidade: Number(i.quantidade),
      precoUnitarioCentavos: i.preco_unitario_centavos,
      totalCentavos: i.total_centavos,
      unidade: p?.unidade ?? "un",
      ncm: p?.ncm ?? null,
      cfop: p?.cfop ?? null,
      gtin: p?.gtin ?? null,
      cest: p?.cest ?? null,
      icmsOrigem: p?.icms_origem ?? null,
      icmsSituacao: p?.icms_situacao ?? null,
    };
  });
  const semNcm = pendenciasItens(itens);
  if (semNcm.length) return { error: `Cadastre o NCM no estoque: ${semNcm.join("; ")}.` };

  const metodo = um(venda.metodos_pagamento as Um<{ tipo: string; descricao: string }>);
  const pagamentos = [{ tipo: metodo?.tipo ?? "dinheiro", descricao: metodo?.descricao ?? null, valorCentavos: venda.total_centavos }];
  const tutor = um(venda.tutores as Um<{ nome: string; cpf: string | null }>);
  const documento = venda.cliente_documento || tutor?.cpf?.replace(/\D/g, "") || null;
  const nome = venda.cliente_nome || tutor?.nome || null;

  let corpo: Record<string, unknown>;
  let tomador = { nome, documento };
  if (tipo === "nfce") {
    corpo = montarNfce({
      config: ctx.fiscal.config,
      itens,
      descontoCentavos: venda.desconto_centavos,
      pagamentos,
      consumidor: documento ? { nome, documento } : null,
    });
  } else {
    const parsed = destinatarioSchema.safeParse({ nome: nome ?? "", documento: documento ?? "", ...destinatarioRaw });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados do cliente inválidos." };
    const faltaDest = pendenciasDestinatario(parsed.data);
    if (faltaDest.length) return { error: `Para a NF-e, informe: ${faltaDest.join(", ")}.` };
    corpo = montarNfe({
      config: ctx.fiscal.config,
      itens,
      descontoCentavos: venda.desconto_centavos,
      pagamentos,
      destinatario: parsed.data as Destinatario,
    });
    tomador = { nome: parsed.data.nome, documento: parsed.data.documento };
  }

  const r = await emitir({
    petshopId: ctx.petshopId,
    fiscal: ctx.fiscal,
    tipo,
    corpo,
    valorCentavos: venda.total_centavos,
    tomador,
    origem: { vendaId, tutorId: venda.tutor_id },
    criadoPor: ctx.userId,
  });
  revalidar();
  return resultado(r);
}

// ---------- Acompanhar ----------

async function notaDoPetshop(notaId: string) {
  const acesso = await acessoAtual();
  if (!acesso) return null;
  const { data } = await createAdminClient()
    .from("notas_fiscais")
    .select("id, petshop_id, tipo, ref, ambiente, status")
    .eq("id", notaId)
    .eq("petshop_id", acesso.petshopId)
    .maybeSingle();
  return data
    ? { nota: data as { id: string; petshop_id: string; tipo: TipoNota; ref: string; ambiente: Ambiente; status: StatusNota }, userId: acesso.userId }
    : null;
}

/** Pergunta à Focus como está a nota (botão "Atualizar"). */
export async function atualizarNota(notaId: string): Promise<ResultadoNota> {
  const bloqueio = await semPermissao("financeiro", "vendas", "agenda");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(notaId).success) return { error: "Nota inválida." };
  const alvo = await notaDoPetshop(notaId);
  if (!alvo) return { error: "Nota não encontrada." };
  const r = await reconsultar(alvo.nota);
  revalidar();
  if ("error" in r) return r;
  return { success: true, status: r.status, mensagem: r.mensagem, notaId };
}

export async function cancelarNotaFiscal(notaId: string, justificativa: string): Promise<ResultadoNota> {
  const bloqueio = await semPermissao("financeiro");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(notaId).success) return { error: "Nota inválida." };
  const alvo = await notaDoPetshop(notaId);
  if (!alvo) return { error: "Nota não encontrada." };
  const r = await cancelar(alvo.nota, justificativa, alvo.userId);
  revalidar();
  if ("error" in r) return r;
  if (r.status !== "cancelado") return { error: `A nota não foi cancelada: ${r.mensagem ?? "erro na prefeitura/SEFAZ"}` };
  return { success: true, status: r.status, mensagem: r.mensagem, notaId };
}

/** Getter usado nas telas para saber se mostra os botões fiscais. */
export async function petshopTemFiscal(): Promise<boolean> {
  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase).catch(() => null);
  if (!petshopId) return false;
  const { data } = await supabase.from("petshop_fiscal").select("liberado").maybeSingle();
  return !!data?.liberado;
}
