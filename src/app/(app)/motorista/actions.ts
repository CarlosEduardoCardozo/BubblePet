"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { acessoAtual, semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { mensagemErroBanco } from "@/lib/db-errors";
import { enviarMensagemWhatsapp } from "@/lib/whatsapp";
import { templateLevaTraz } from "@/lib/whatsapp-templates";
import { previsaoParaAviso } from "@/lib/rota-viagem-servidor";
import { BALDE_REGISTROS } from "@/lib/chegada";
import { DateTime } from "luxon";
import { normalizePhoneBR } from "@/lib/phone";
import { precoParaPorte } from "@/lib/servico-preco";
import { lerAdicionais, type Adicional } from "@/lib/adicionais";
import {
  CHECKLIST_VALORES,
  lerAvisosPet,
  lerLevaTraz,
  lerTransporte,
  COLUNAS_TRANSPORTE,
  temBusca,
  temEntrega,
  type AvisoLevaTraz,
  type PassoBusca,
  type PassoEntrega,
} from "@/lib/leva-traz";

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

export type ResultadoPasso =
  | { error: string }
  | { success: true; aviso: "enviado" | "ja_avisado" | "whatsapp_off" | "desligado" | null; erroAviso?: string };

const idSchema = z.string().uuid();
const textoCurto = (max: number) => z.string().trim().max(max, `Escreva em até ${max} caracteres.`);

const MODELO_DO_AVISO: Record<AvisoLevaTraz, Parameters<typeof templateLevaTraz>[0]["tipo"]> = {
  a_caminho: "leva_traz_a_caminho",
  buscado: "leva_traz_buscado",
  saiu_entrega: "leva_traz_saiu_entrega",
  entregue: "leva_traz_entregue",
};

type Contexto = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  petshopId: string;
  usuario: { id: string; nome: string };
  ag: {
    id: string;
    status: string;
    etapa: string | null;
    levaTraz: ReturnType<typeof lerLevaTraz>;
    petNome: string;
    avisosPet: AvisoLevaTraz[];
    tutor: { id: string; nome: string; telefone: string } | null;
  };
  transporte: ReturnType<typeof lerTransporte>;
};

async function carregar(agendamentoId: string): Promise<Contexto | { error: string }> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(agendamentoId).success) return { error: "Atendimento inválido." };
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const { data: ag } = await supabase
    .from("agendamentos")
    .select(
      `id, status, etapa, leva_traz, pets(nome, avisos_leva_traz, tutores(id, nome, telefone)), agendamento_transporte(${COLUNAS_TRANSPORTE})`
    )
    .eq("id", agendamentoId)
    .maybeSingle();
  if (!ag) return { error: "Atendimento não encontrado." };
  if (ag.status === "cancelado" || ag.status === "faltou") return { error: "Esse atendimento foi cancelado." };

  const pet = um(ag.pets as Um<{ nome: string; avisos_leva_traz: string[] | null; tutores: Um<{ id: string; nome: string; telefone: string }> }>);
  return {
    supabase,
    petshopId,
    usuario: { id: acesso.userId, nome: acesso.nome },
    ag: {
      id: ag.id,
      status: ag.status,
      etapa: ag.etapa,
      levaTraz: lerLevaTraz(ag.leva_traz),
      petNome: pet?.nome ?? "seu pet",
      avisosPet: lerAvisosPet(pet?.avisos_leva_traz),
      tutor: um(pet?.tutores) ?? null,
    },
    transporte: lerTransporte(um(ag.agendamento_transporte as Um<Record<string, unknown>>)),
  };
}

async function gravarTransporte(ctx: Contexto, mudanca: Record<string, unknown>): Promise<string | null> {
  const { error } = await ctx.supabase.from("agendamento_transporte").upsert(
    { agendamento_id: ctx.ag.id, petshop_id: ctx.petshopId, ...mudanca, atualizado_em: new Date().toISOString() },
    { onConflict: "agendamento_id" }
  );
  return error ? mensagemErroBanco(error) : null;
}

/** Última foto do motorista nesse momento, com endereço temporário para o WhatsApp baixar. */
async function fotoDoMomento(ctx: Contexto, momento: "busca" | "entrega"): Promise<string | undefined> {
  const { data } = await ctx.supabase
    .from("agendamento_midias")
    .select("caminho")
    .eq("agendamento_id", ctx.ag.id)
    .eq("momento", momento)
    .eq("tipo", "foto")
    .order("criado_em", { ascending: false })
    .limit(1);
  const caminho = data?.[0]?.caminho;
  if (!caminho) return undefined;
  const { data: assinada } = await createAdminClient().storage.from(BALDE_REGISTROS).createSignedUrl(caminho, 3600);
  return assinada?.signedUrl ?? undefined;
}

/** Manda o aviso se o pet recebe esse aviso, o motorista quis e ainda não saiu. */
async function avisar(
  ctx: Contexto,
  aviso: AvisoLevaTraz,
  querAvisar: boolean,
  extras: { observacao?: string | null; recebidoPor?: string | null; foto?: "busca" | "entrega" }
): Promise<{ aviso: "enviado" | "ja_avisado" | "whatsapp_off" | "desligado" | null; erroAviso?: string }> {
  if (!querAvisar) return { aviso: null };
  if (!ctx.ag.avisosPet.includes(aviso)) return { aviso: "desligado" };
  if (ctx.transporte.avisosEnviados[aviso]) return { aviso: "ja_avisado" };
  const tutor = ctx.ag.tutor;
  const { data: petshop } = await ctx.supabase
    .from("petshops")
    .select("nome, endereco, modelos_mensagem, whatsapp_status")
    .eq("id", ctx.petshopId)
    .single();
  if (petshop?.whatsapp_status !== "conectado" || !tutor?.telefone) return { aviso: "whatsapp_off" };

  const rota =
    aviso === "a_caminho" || aviso === "saiu_entrega"
      ? await previsaoParaAviso(ctx.supabase, ctx.petshopId, ctx.ag.id, aviso === "a_caminho" ? "busca" : "entrega")
      : null;

  const r = await enviarMensagemWhatsapp({
    petshopId: ctx.petshopId,
    tutorId: tutor.id,
    numeroE164: tutor.telefone,
    tipo: "leva_traz",
    texto: templateLevaTraz({
      tipo: MODELO_DO_AVISO[aviso],
      petshop: { nome: petshop.nome, endereco: petshop.endereco, modelos: petshop.modelos_mensagem },
      tutorNome: tutor.nome,
      petNome: ctx.ag.petNome,
      motoristaNome: ctx.usuario.nome,
      observacao: extras.observacao,
      recebidoPor: extras.recebidoPor,
      previsaoHora: rota?.hora,
      linkAcompanhar: rota?.link,
    }),
    imagemUrl: extras.foto ? await fotoDoMomento(ctx, extras.foto) : undefined,
  });
  if (!r.ok) return { aviso: null, erroAviso: r.erro };
  await ctx.supabase
    .from("agendamento_transporte")
    .update({ avisos_enviados: { ...ctx.transporte.avisosEnviados, [aviso]: new Date().toISOString() } })
    .eq("agendamento_id", ctx.ag.id);
  return { aviso: "enviado" };
}

function revalidar() {
  revalidatePath("/motorista");
  revalidatePath("/hoje");
  revalidatePath("/agenda");
}

const buscaSchema = z.object({
  checklist: z.array(z.string()).optional(),
  observacao: textoCurto(500).optional(),
  avisar: z.boolean(),
});

/** Um passo da busca: saiu para buscar, pegou o pet, chegou no petshop ou não conseguiu. */
export async function passoBusca(
  agendamentoId: string,
  passo: PassoBusca,
  dadosRaw: { checklist?: string[]; observacao?: string; avisar: boolean }
): Promise<ResultadoPasso> {
  const parsed = buscaSchema.safeParse(dadosRaw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const ctx = await carregar(agendamentoId);
  if ("error" in ctx) return ctx;
  if (!temBusca(ctx.ag.levaTraz)) return { error: "Esse pet não está marcado para buscar." };
  const agora = new Date().toISOString();
  const dados = parsed.data;
  const t = ctx.transporte;

  let mudanca: Record<string, unknown>;
  if (passo === "saiu") {
    mudanca = { busca_saiu_em: agora, busca_motorista_id: ctx.usuario.id, busca_falhou_em: null };
  } else if (passo === "buscado") {
    mudanca = {
      busca_saiu_em: t.buscaSaiuEm ?? agora,
      buscado_em: agora,
      // Pegou o pet: a busca termina aqui, sem precisar dar "Cheguei no petshop".
      no_petshop_em: agora,
      busca_falhou_em: null,
      busca_motorista_id: ctx.usuario.id,
      busca_checklist: Array.from(new Set((dados.checklist ?? []).filter((c) => CHECKLIST_VALORES.includes(c)))),
      busca_observacao: dados.observacao || null,
    };
  } else if (passo === "no_petshop") {
    mudanca = { buscado_em: t.buscadoEm ?? agora, no_petshop_em: agora };
  } else if (passo === "falhou") {
    if (!dados.observacao) return { error: "Conte o que aconteceu (ex.: ninguém em casa)." };
    mudanca = { busca_falhou_em: agora, busca_observacao: dados.observacao, busca_motorista_id: ctx.usuario.id };
  } else {
    return { error: "Passo inválido." };
  }

  const erro = await gravarTransporte(ctx, mudanca);
  if (erro) return { error: erro };

  // Pegou / chegou no petshop: entra no painel do dia como "Chegou".
  if ((passo === "no_petshop" || passo === "buscado") && !ctx.ag.etapa) {
    await ctx.supabase
      .from("agendamentos")
      .update({ etapa: "chegou", etapa_em: agora, ...(ctx.ag.status === "agendado" ? { status: "confirmado" } : {}) })
      .eq("id", ctx.ag.id);
  }

  let resultado: Awaited<ReturnType<typeof avisar>> = { aviso: null };
  if (passo === "saiu") resultado = await avisar(ctx, "a_caminho", dados.avisar, {});
  else if (passo === "buscado")
    resultado = await avisar(ctx, "buscado", dados.avisar, { observacao: dados.observacao, foto: "busca" });

  revalidar();
  return { success: true, ...resultado };
}

const entregaSchema = z.object({
  recebidoPor: textoCurto(80).optional(),
  observacao: textoCurto(500).optional(),
  avisar: z.boolean(),
});

/** Um passo da entrega: saiu para entregar, entregou ou não conseguiu. */
export async function passoEntrega(
  agendamentoId: string,
  passo: PassoEntrega,
  dadosRaw: { recebidoPor?: string; observacao?: string; avisar: boolean }
): Promise<ResultadoPasso> {
  const parsed = entregaSchema.safeParse(dadosRaw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const ctx = await carregar(agendamentoId);
  if ("error" in ctx) return ctx;
  if (!temEntrega(ctx.ag.levaTraz)) return { error: "Esse pet não está marcado para entregar." };
  const agora = new Date().toISOString();
  const dados = parsed.data;
  const t = ctx.transporte;

  let mudanca: Record<string, unknown>;
  if (passo === "saiu") {
    mudanca = { entrega_saiu_em: agora, entrega_motorista_id: ctx.usuario.id, entrega_falhou_em: null };
  } else if (passo === "entregue") {
    mudanca = {
      entrega_saiu_em: t.entregaSaiuEm ?? agora,
      entregue_em: agora,
      entrega_falhou_em: null,
      entrega_motorista_id: ctx.usuario.id,
      recebido_por: dados.recebidoPor || null,
      entrega_observacao: dados.observacao || null,
    };
  } else if (passo === "falhou") {
    if (!dados.observacao) return { error: "Conte o que aconteceu (ex.: ninguém em casa)." };
    mudanca = { entrega_falhou_em: agora, entrega_observacao: dados.observacao, entrega_motorista_id: ctx.usuario.id };
  } else {
    return { error: "Passo inválido." };
  }

  const erro = await gravarTransporte(ctx, mudanca);
  if (erro) return { error: erro };

  // Entregue em casa = atendimento concluído, como o "Entregue" do painel do dia.
  if (passo === "entregue") {
    const { error } = await ctx.supabase
      .from("agendamentos")
      .update({ etapa: "entregue", etapa_em: agora, status: "concluido" })
      .eq("id", ctx.ag.id);
    if (error) return { error: mensagemErroBanco(error) };
  }

  let resultado: Awaited<ReturnType<typeof avisar>> = { aviso: null };
  if (passo === "saiu") resultado = await avisar(ctx, "saiu_entrega", dados.avisar, {});
  else if (passo === "entregue")
    resultado = await avisar(ctx, "entregue", dados.avisar, {
      observacao: dados.observacao,
      recebidoPor: dados.recebidoPor,
      foto: "entrega",
    });

  revalidar();
  return { success: true, ...resultado };
}

/** Volta o último passo (toque errado). Avisos que já saíram não voltam. */
export async function desfazerPasso(agendamentoId: string, lado: "busca" | "entrega"): Promise<{ error: string } | { success: true }> {
  const ctx = await carregar(agendamentoId);
  if ("error" in ctx) return ctx;
  const t = ctx.transporte;
  let mudanca: Record<string, unknown> | null = null;
  if (lado === "busca") {
    // "Já peguei" grava as duas horas juntas: desfazer volta as duas.
    if (t.noPetshopEm && t.buscadoEm === t.noPetshopEm) mudanca = { no_petshop_em: null, buscado_em: null };
    else if (t.noPetshopEm) mudanca = { no_petshop_em: null };
    else if (t.buscaFalhouEm) mudanca = { busca_falhou_em: null };
    else if (t.buscadoEm) mudanca = { buscado_em: null };
    else if (t.buscaSaiuEm) mudanca = { busca_saiu_em: null };
  } else {
    if (t.entregueEm) mudanca = { entregue_em: null };
    else if (t.entregaFalhouEm) mudanca = { entrega_falhou_em: null };
    else if (t.entregaSaiuEm) mudanca = { entrega_saiu_em: null };
  }
  if (!mudanca) return { success: true };
  const erro = await gravarTransporte(ctx, mudanca);
  if (erro) return { error: erro };

  if (lado === "busca" && t.noPetshopEm && ctx.ag.etapa === "chegou") {
    await ctx.supabase.from("agendamentos").update({ etapa: null, etapa_em: null }).eq("id", ctx.ag.id);
  }
  if (lado === "entrega" && t.entregueEm && ctx.ag.etapa === "entregue") {
    await ctx.supabase
      .from("agendamentos")
      .update({ etapa: "pronto", etapa_em: new Date().toISOString(), status: "confirmado" })
      .eq("id", ctx.ag.id);
  }
  revalidar();
  return { success: true };
}

/** Chamada depois que a foto já subiu para o armazenamento pelo celular do motorista. */
export async function registrarMidiaMotorista(
  agendamentoId: string,
  arquivo: { caminho: string; tipo: "foto" | "video"; tamanhoBytes: number; momento: "busca" | "entrega" }
): Promise<{ error: string } | { success: true; id: string }> {
  const ctx = await carregar(agendamentoId);
  if ("error" in ctx) return ctx;
  if (arquivo.tipo !== "foto" && arquivo.tipo !== "video") return { error: "Tipo de arquivo inválido." };
  if (arquivo.momento !== "busca" && arquivo.momento !== "entrega") return { error: "Momento inválido." };
  if (!arquivo.caminho.startsWith(`${ctx.petshopId}/${agendamentoId}/`) || arquivo.caminho.includes("..")) {
    return { error: "Arquivo inválido." };
  }
  const { data, error } = await ctx.supabase
    .from("agendamento_midias")
    .insert({
      petshop_id: ctx.petshopId,
      agendamento_id: agendamentoId,
      caminho: arquivo.caminho,
      tipo: arquivo.tipo,
      tamanho_bytes: Math.round(arquivo.tamanhoBytes),
      momento: arquivo.momento,
    })
    .select("id")
    .single();
  if (error || !data) return { error: mensagemErroBanco(error) };
  revalidatePath("/motorista");
  return { success: true, id: data.id };
}

export async function removerMidiaMotorista(midiaId: string): Promise<{ error: string } | { success: true }> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  if (!idSchema.safeParse(midiaId).success) return { error: "Arquivo inválido." };
  const supabase = await createClient();
  const { data: midia } = await supabase
    .from("agendamento_midias")
    .select("id, caminho, momento")
    .eq("id", midiaId)
    .maybeSingle();
  if (!midia || midia.momento === "chegada") return { error: "Arquivo não encontrado." };
  await supabase.storage.from(BALDE_REGISTROS).remove([midia.caminho]);
  const { error } = await supabase.from("agendamento_midias").delete().eq("id", midiaId);
  if (error) return { error: mensagemErroBanco(error) };
  revalidatePath("/motorista");
  return { success: true };
}

const paradaSchema = z.object({
  petId: z.string().uuid().nullable(),
  avulso: z
    .object({
      petNome: textoCurto(60),
      tutorNome: textoCurto(120),
      telefone: textoCurto(30),
      endereco: textoCurto(200),
      bairro: textoCurto(80),
    })
    .nullable(),
  servicoId: z.string().uuid("Escolha o serviço."),
  modo: z.enum(["busca", "entrega", "busca_entrega"]),
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hora: z.string().regex(/^\d{1,2}:\d{2}$/, "Horário inválido."),
  rotaId: z.string().uuid().nullable(),
});

/**
 * O motorista pegou mais um pet na rua: cria o atendimento do dia com leva e
 * traz, para um pet cadastrado ou avulso (sem cadastro, completa depois).
 */
export async function adicionarParada(
  dadosRaw: z.input<typeof paradaSchema>
): Promise<{ error: string } | { success: true; petNome: string }> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  const parsed = paradaSchema.safeParse(dadosRaw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const d = parsed.data;
  if (!d.petId && !d.avulso) return { error: "Escolha o pet ou preencha o avulso." };

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);

  let petId = d.petId;
  let petNome = "";
  let porte: string | null = null;
  if (petId) {
    const { data: pet } = await supabase.from("pets").select("id, nome, porte, ativo").eq("id", petId).maybeSingle();
    if (!pet || !pet.ativo) return { error: "Pet não encontrado." };
    petNome = pet.nome;
    porte = pet.porte;
  } else {
    const a = d.avulso!;
    const { data: tutor, error: erroTutor } = await supabase
      .from("tutores")
      .insert({
        petshop_id: petshopId,
        nome: a.tutorNome.length >= 2 ? a.tutorNome : "Cliente avulso",
        telefone: normalizePhoneBR(a.telefone) ?? "",
        endereco: a.endereco || null,
        bairro: a.bairro || null,
        observacoes: "Cadastro avulso pelo leva e traz: complete os dados quando souber.",
      })
      .select("id")
      .single();
    if (erroTutor || !tutor) return { error: mensagemErroBanco(erroTutor, { fallback: "Não foi possível criar o cliente avulso." }) };
    petNome = a.petNome || "Pet avulso";
    const { data: pet, error: erroPet } = await supabase
      .from("pets")
      .insert({ petshop_id: petshopId, tutor_id: tutor.id, nome: petNome, especie: "cachorro" })
      .select("id")
      .single();
    if (erroPet || !pet) return { error: mensagemErroBanco(erroPet, { fallback: "Não foi possível criar o pet avulso." }) };
    petId = pet.id;
  }

  const { data: servico } = await supabase
    .from("servicos")
    .select("id, duracao_min, preco_centavos, preco_pequeno_centavos, preco_medio_centavos, preco_grande_centavos")
    .eq("id", d.servicoId)
    .maybeSingle();
  if (!servico) return { error: "Serviço não encontrado." };

  const inicio = DateTime.fromISO(`${d.dia}T${d.hora.padStart(5, "0")}`, { zone: "America/Sao_Paulo" });
  if (!inicio.isValid) return { error: "Horário inválido." };
  const { error } = await supabase.from("agendamentos").insert({
    petshop_id: petshopId,
    pet_id: petId,
    servico_id: servico.id,
    inicio: inicio.toISO(),
    fim: inicio.plus({ minutes: servico.duracao_min }).toISO(),
    valor_centavos: precoParaPorte(servico, porte),
    leva_traz: d.modo,
    rota_id: d.rotaId,
    observacoes: d.avulso ? "Adicionado pelo motorista (avulso)." : "Adicionado pelo motorista.",
  });
  if (error) return { error: mensagemErroBanco(error) };

  revalidatePath("/motorista");
  revalidatePath("/agenda");
  revalidatePath("/hoje");
  return { success: true, petNome };
}

/**
 * Venda na porta: o motorista oferece um serviço a mais (tosa, hidratação...)
 * e lança no atendimento do dia como adicional, com o preço combinado. Entra
 * no extrato do cliente como qualquer adicional. A lista enviada substitui a
 * do atendimento (a janela mostra o que já tinha).
 */
export async function salvarVendaMotorista(
  agendamentoId: string,
  adicionaisRaw: Adicional[]
): Promise<{ error: string } | { success: true }> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  const lidos = lerAdicionais(adicionaisRaw);
  if (!lidos.ok) return { error: lidos.erro };

  const supabase = await createClient();
  const { data: atual } = await supabase
    .from("agendamentos")
    .select("id, status, pago_em, fechamentos(status, enviado_em)")
    .eq("id", agendamentoId)
    .maybeSingle();
  if (!atual) return { error: "Atendimento não encontrado." };
  if (atual.status === "cancelado" || atual.status === "faltou") {
    return { error: "Atendimento cancelado não recebe venda." };
  }
  if (atual.pago_em) {
    return { error: "Esse atendimento já foi recebido no caixa. Peça para a recepção lançar a venda." };
  }
  const fechamento = (Array.isArray(atual.fechamentos) ? atual.fechamentos[0] : atual.fechamentos) as
    | { status: string; enviado_em: string | null }
    | null
    | undefined;
  if (fechamento && (fechamento.status === "pago" || fechamento.enviado_em)) {
    return { error: "Esse atendimento já foi cobrado num extrato enviado. Peça para a recepção lançar a venda." };
  }

  const { error } = await supabase.from("agendamentos").update({ adicionais: lidos.adicionais }).eq("id", agendamentoId);
  if (error) return { error: mensagemErroBanco(error) };

  revalidatePath("/motorista");
  revalidatePath("/agenda");
  revalidatePath("/hoje");
  revalidatePath("/financeiro");
  return { success: true };
}
