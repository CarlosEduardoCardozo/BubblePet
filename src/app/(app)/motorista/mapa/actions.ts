"use server";

import { z } from "zod";
import { DateTime } from "luxon";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { acessoAtual, semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { mensagemErroBanco } from "@/lib/db-errors";
import { COLUNAS_TRANSPORTE, enderecoParaMapa, lerLevaTraz, lerTransporte, temBusca, temEntrega, type EnderecoTutor } from "@/lib/leva-traz";
import { MapaIndisponivel, calcularRota, localizar, mapaDisponivel, type CadastroEndereco, type PontoAchado } from "@/lib/google-rotas";
import {
  COLUNAS_VIAGEM,
  chaveEndereco,
  passagemFeita,
  posicaoAtual,
  type Lado,
  type LinhaViagem,
  type ParadaViagem,
  type Passagens,
  type Ponto,
} from "@/lib/rota-mapa";

type Erro = { error: string };
type Resultado = Erro | { success: true };
export type ResultadoOrganizar = Erro | { success: true; foraDaRota: string[]; aproximados: string[] };

const ZONE = "America/Sao_Paulo";
const VALIDADE_PONTO_DIAS = 30;

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

function falha(e: unknown): Erro {
  if (e instanceof MapaIndisponivel) return { error: e.message };
  console.error("Rota no mapa:", e);
  return { error: "Não foi possível calcular a rota. Confira a internet e tente de novo." };
}

type Atendimento = {
  id: string;
  petNome: string;
  endereco: string;
  cadastro?: CadastroEndereco;
  passagem: { feita: boolean; em: string | null };
};

async function lerAtendimentos(supabase: SupabaseClient, ids: string[], dia: string, lado: Lado): Promise<Atendimento[]> {
  const inicio = DateTime.fromISO(dia, { zone: ZONE }).startOf("day");
  const { data, error } = await supabase
    .from("agendamentos")
    .select(
      `id, etapa, leva_traz, pets(nome, tutores(endereco, bairro, cidade, complemento, referencia)), agendamento_transporte(${COLUNAS_TRANSPORTE})`
    )
    .in("id", ids)
    .gte("inicio", inicio.toUTC().toISO()!)
    .lt("inicio", inicio.plus({ days: 1 }).toUTC().toISO()!)
    .not("status", "in", "(cancelado,faltou)");
  if (error) throw error;
  return (data ?? [])
    .filter((a) => (lado === "busca" ? temBusca : temEntrega)(lerLevaTraz(a.leva_traz)))
    .map((a) => {
      const pet = um(a.pets as unknown as Um<{ nome: string; tutores: Um<EnderecoTutor> }>);
      const tutor = um(pet?.tutores);
      const t = lerTransporte(um(a.agendamento_transporte as Um<Record<string, unknown>>));
      return {
        id: a.id,
        petNome: pet?.nome ?? "Pet",
        endereco: tutor || t.enderecoOutro ? enderecoParaMapa(tutor ?? ({} as EnderecoTutor), t.enderecoOutro) : "",
        // Endereço escrito só para este dia é texto livre: vai como está.
        cadastro: !t.enderecoOutro?.trim() && tutor?.endereco?.trim() ? { rua: tutor.endereco, bairro: tutor.bairro, cidade: tutor.cidade } : undefined,
        passagem: passagemFeita(t, a.etapa, lado),
      };
    });
}

/** Pontos guardados há menos de 30 dias; os outros vêm do Google. */
async function localizarTodos(
  supabase: SupabaseClient,
  petshopId: string,
  enderecos: { endereco: string; cadastro?: CadastroEndereco }[],
  perto?: Ponto
): Promise<Map<string, PontoAchado>> {
  const porChave = new Map(enderecos.map((e) => [chaveEndereco(e.endereco), e] as const).filter(([c]) => c));
  const achados = new Map<string, PontoAchado>();
  if (!porChave.size) return achados;
  const { data } = await supabase
    .from("enderecos_mapa")
    .select("chave, lat, lng, aproximado")
    .gte("criado_em", DateTime.now().minus({ days: VALIDADE_PONTO_DIAS }).toISO()!)
    .in("chave", [...porChave.keys()]);
  for (const l of data ?? []) achados.set(l.chave, { lat: l.lat, lng: l.lng, aproximado: l.aproximado });

  const faltam = [...porChave].filter(([c]) => !achados.has(c));
  for (let i = 0; i < faltam.length; i += 10) {
    await Promise.all(
      faltam.slice(i, i + 10).map(async ([chave, e]) => {
        const ponto = await localizar(e.endereco, perto, e.cadastro);
        if (ponto) achados.set(chave, ponto);
      })
    );
  }
  const novos = faltam.flatMap(([chave]) => {
    const p = achados.get(chave);
    return p ? [{ petshop_id: petshopId, chave, ...p, criado_em: new Date().toISOString() }] : [];
  });
  if (novos.length) await supabase.from("enderecos_mapa").upsert(novos, { onConflict: "petshop_id,chave" });
  return achados;
}

/** Os termos do Google não deixam guardar pontos por mais de 30 dias. */
async function apagarVencidos(supabase: SupabaseClient) {
  const limite = DateTime.now().setZone(ZONE).minus({ days: VALIDADE_PONTO_DIAS });
  await Promise.all([
    supabase.from("enderecos_mapa").delete().lt("criado_em", limite.toISO()!),
    supabase.from("rota_viagens").delete().lt("dia", limite.toISODate()!),
  ]);
}

/** Rota em andamento recalcula de onde o motorista está, não da partida. */
function origemDaViagem(v: LinhaViagem, passagens: Passagens): Ponto {
  const partida = { lat: v.partida_lat, lng: v.partida_lng };
  if (!v.iniciada_em || v.finalizada_em) return partida;
  const posicao = posicaoAtual(v, new Date());
  if (posicao) return posicao;
  const ultima = v.paradas.filter((p) => p.agendamento_ids.every((id) => passagens.get(id)?.feita)).at(-1);
  return ultima ? { lat: ultima.lat, lng: ultima.lng } : partida;
}

const organizarSchema = z.object({
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  lado: z.enum(["busca", "entrega"]),
  rotaId: z.string().uuid().nullable(),
  partida: z.string().trim().min(5, "Escreva o endereço de partida.").max(300),
  chegada: z.string().trim().min(5, "Escreva o endereço de volta.").max(300),
  agendamentoIds: z.array(z.string().uuid()).min(1, "Escolha pelo menos um pet.").max(100, "Até 100 pets por rota."),
});

/** Põe as paradas na ordem do menor caminho, saindo da partida e terminando na volta. */
export async function organizarRota(dadosRaw: z.input<typeof organizarSchema>): Promise<ResultadoOrganizar> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  const parsed = organizarSchema.safeParse(dadosRaw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const d = parsed.data;
  if (!mapaDisponivel()) return { error: "O Google Maps ainda não está configurado no BubblePet." };

  try {
    const supabase = await createClient();
    const petshopId = await getCurrentPetshopId(supabase);
    await apagarVencidos(supabase);

    const pontas = await localizarTodos(supabase, petshopId, [{ endereco: d.partida }, { endereco: d.chegada }]);
    const partida = pontas.get(chaveEndereco(d.partida));
    const chegada = pontas.get(chaveEndereco(d.chegada));
    if (!partida) return { error: "Não achei o endereço de partida no mapa. Escreva com rua, número e cidade." };
    if (!chegada) return { error: "Não achei o endereço de volta no mapa. Escreva com rua, número e cidade." };

    const atendimentos = (await lerAtendimentos(supabase, d.agendamentoIds, d.dia, d.lado)).filter((a) => !a.passagem.feita);
    if (!atendimentos.length) return { error: "Os pets escolhidos já foram concluídos ou saíram deste dia." };
    const pontos = await localizarTodos(supabase, petshopId, atendimentos, partida);

    const foraDaRota: string[] = [];
    const paradas = new Map<string, Omit<ParadaViagem, "distancia_m" | "duracao_s">>();
    for (const a of atendimentos) {
      const chave = chaveEndereco(a.endereco);
      const ponto = pontos.get(chave);
      if (!ponto) {
        foraDaRota.push(a.petNome);
        continue;
      }
      const existente = paradas.get(chave);
      if (existente) existente.agendamento_ids.push(a.id);
      else paradas.set(chave, { chave, agendamento_ids: [a.id], endereco: a.endereco, ...ponto });
    }
    if (!paradas.size) return { error: "Nenhum endereço foi achado no mapa. Confira o cadastro dos clientes." };

    let consulta = supabase.from("rota_viagens").select(COLUNAS_VIAGEM).eq("dia", d.dia).eq("lado", d.lado);
    consulta = d.rotaId ? consulta.eq("rota_id", d.rotaId) : consulta.is("rota_id", null);
    const { data: anterior } = await consulta.maybeSingle();
    const atual = anterior as unknown as LinhaViagem | null;
    const emAndamento = !!atual?.iniciada_em && !atual.finalizada_em;
    let origem: Ponto = partida;
    if (atual && emAndamento) {
      const idsAntes = atual.paradas.flatMap((p) => p.agendamento_ids);
      const antes = idsAntes.length ? await lerAtendimentos(supabase, idsAntes, d.dia, d.lado) : [];
      origem = origemDaViagem(
        { ...atual, partida_lat: partida.lat, partida_lng: partida.lng },
        new Map(antes.map((a) => [a.id, a.passagem]))
      );
    }

    const rota = await calcularRota(origem, chegada, [...paradas.values()], true);
    const { error } = await supabase.from("rota_viagens").upsert(
      {
        petshop_id: petshopId,
        dia: d.dia,
        lado: d.lado,
        rota_id: d.rotaId,
        partida: d.partida,
        partida_lat: partida.lat,
        partida_lng: partida.lng,
        chegada: d.chegada,
        chegada_lat: chegada.lat,
        chegada_lng: chegada.lng,
        paradas: rota.paradas,
        volta_distancia_m: rota.volta.distancia_m,
        volta_duracao_s: rota.volta.duracao_s,
        trajeto: rota.trajeto,
        calculada_em: new Date().toISOString(),
        ...(emAndamento ? {} : { iniciada_em: null, finalizada_em: null, motorista_id: null, posicao_lat: null, posicao_lng: null, posicao_em: null }),
      },
      { onConflict: "petshop_id,dia,lado,rota_id" }
    );
    if (error) return { error: mensagemErroBanco(error) };

    revalidatePath("/motorista");
    const nomes = new Map(atendimentos.map((a) => [a.id, a.petNome]));
    return {
      success: true,
      foraDaRota,
      aproximados: rota.paradas.filter((p) => p.aproximado).flatMap((p) => p.agendamento_ids.map((id) => nomes.get(id) ?? "Pet")),
    };
  } catch (e) {
    return falha(e);
  }
}

async function lerViagem(supabase: SupabaseClient, id: string): Promise<LinhaViagem | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const { data } = await supabase.from("rota_viagens").select(COLUNAS_VIAGEM).eq("id", id).maybeSingle();
  return data as unknown as LinhaViagem | null;
}

/** Ordem escolhida à mão: mantém como veio e refaz distâncias e previsões. */
export async function reordenarRota(viagemId: string, chaves: string[]): Promise<Resultado> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  if (!z.array(z.string().max(300)).min(1).max(100).safeParse(chaves).success) return { error: "Ordem inválida." };
  try {
    const supabase = await createClient();
    const viagem = await lerViagem(supabase, viagemId);
    if (!viagem) return { error: "Essa rota não existe mais. Atualize a tela." };
    const atendimentos = await lerAtendimentos(supabase, viagem.paradas.flatMap((p) => p.agendamento_ids), viagem.dia, viagem.lado);
    const passagens: Passagens = new Map(atendimentos.map((a) => [a.id, a.passagem]));
    const pendentes = viagem.paradas.filter((p) => p.agendamento_ids.some((id) => passagens.get(id)?.feita === false));
    const porChave = new Map(pendentes.map((p) => [p.chave, p]));
    const ordenadas = [...new Set(chaves)].flatMap((c) => porChave.get(c) ?? []);
    if (!pendentes.length || ordenadas.length !== pendentes.length) {
      return { error: "A rota mudou enquanto você arrumava. Atualize a tela e tente de novo." };
    }
    const rota = await calcularRota(
      origemDaViagem(viagem, passagens),
      { lat: viagem.chegada_lat, lng: viagem.chegada_lng },
      ordenadas,
      false
    );
    const { error } = await supabase
      .from("rota_viagens")
      .update({
        paradas: rota.paradas,
        volta_distancia_m: rota.volta.distancia_m,
        volta_duracao_s: rota.volta.duracao_s,
        trajeto: rota.trajeto,
        calculada_em: new Date().toISOString(),
      })
      .eq("id", viagem.id);
    if (error) return { error: mensagemErroBanco(error) };
    revalidatePath("/motorista");
    return { success: true };
  } catch (e) {
    return falha(e);
  }
}

/** Quem toca em Iniciar vira o motorista da rota (a posição vem do celular dele). */
export async function iniciarRota(viagemId: string): Promise<Resultado> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };
  const supabase = await createClient();
  const viagem = await lerViagem(supabase, viagemId);
  if (!viagem) return { error: "Essa rota não existe mais. Atualize a tela." };
  if (viagem.dia !== DateTime.now().setZone(ZONE).toISODate()) return { error: "Só dá para iniciar a rota de hoje." };
  if (viagem.iniciada_em && !viagem.finalizada_em) {
    return viagem.motorista_id === acesso.userId ? { success: true } : { error: "Outra pessoa já iniciou esta rota." };
  }
  const { data, error } = await supabase
    .from("rota_viagens")
    .update({
      iniciada_em: new Date().toISOString(),
      finalizada_em: null,
      motorista_id: acesso.userId,
      posicao_lat: null,
      posicao_lng: null,
      posicao_em: null,
    })
    .eq("id", viagem.id)
    // Dois toques ao mesmo tempo: só o primeiro vale.
    .or("iniciada_em.is.null,finalizada_em.not.is.null")
    .select("id");
  if (error) return { error: mensagemErroBanco(error) };
  if (!data?.length) return { error: "Outra pessoa acabou de iniciar esta rota." };
  revalidatePath("/motorista");
  return { success: true };
}

export async function finalizarRota(viagemId: string): Promise<Resultado> {
  const bloqueio = await semPermissao("motorista", "agenda");
  if (bloqueio) return bloqueio;
  if (!z.string().uuid().safeParse(viagemId).success) return { error: "Rota inválida." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("rota_viagens")
    .update({ finalizada_em: new Date().toISOString(), posicao_lat: null, posicao_lng: null, posicao_em: null })
    .eq("id", viagemId);
  if (error) return { error: mensagemErroBanco(error) };
  revalidatePath("/motorista");
  return { success: true };
}
