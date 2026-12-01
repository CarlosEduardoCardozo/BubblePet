"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { mensagemErroBanco } from "@/lib/db-errors";

type Resultado = { error: string } | { success: true };

const rotaSchema = z.object({
  nome: z.string().trim().min(1, "Dê um nome para a rota.").max(60),
  cor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

function revalidar() {
  revalidatePath("/motorista");
  revalidatePath("/motorista/rotas");
  revalidatePath("/agenda");
}

export async function criarRota(dados: { nome: string; cor: string }): Promise<Resultado> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const parsed = rotaSchema.safeParse(dados);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const { count } = await supabase.from("rotas").select("id", { count: "exact", head: true });
  const { error } = await supabase.from("rotas").insert({ petshop_id: petshopId, ...parsed.data, ordem: count ?? 0 });
  if (error) return { error: mensagemErroBanco(error) };
  revalidar();
  return { success: true };
}

export async function atualizarRota(id: string, dados: { nome: string; cor: string }): Promise<Resultado> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const parsed = rotaSchema.safeParse(dados);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const supabase = await createClient();
  const { error } = await supabase.from("rotas").update(parsed.data).eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };
  revalidar();
  return { success: true };
}

/** Muda a ordem (a ordem em que o motorista percorre as rotas). */
export async function moverRota(id: string, direcao: -1 | 1): Promise<Resultado> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  const { data } = await supabase.from("rotas").select("id, ordem").order("ordem").order("criado_em");
  const lista = data ?? [];
  const i = lista.findIndex((r) => r.id === id);
  const j = i + direcao;
  if (i < 0 || j < 0 || j >= lista.length) return { success: true };
  [lista[i], lista[j]] = [lista[j], lista[i]];
  for (const [ordem, r] of lista.entries()) {
    await supabase.from("rotas").update({ ordem }).eq("id", r.id);
  }
  revalidar();
  return { success: true };
}

export async function apagarRota(id: string): Promise<Resultado> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  // Bairros e clientes ligados ficam "sem rota" (cascade / set null no banco).
  const { error } = await supabase.from("rotas").delete().eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };
  revalidar();
  return { success: true };
}

/** Liga (ou desliga, com rotaId null) um bairro a uma rota. */
export async function ligarBairro(bairroChave: string, rotaId: string | null): Promise<Resultado> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const chave = bairroChave.trim().slice(0, 80);
  if (!chave) return { error: "Bairro inválido." };
  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const { error } = rotaId
    ? await supabase
        .from("rota_bairros")
        .upsert({ petshop_id: petshopId, bairro_chave: chave, rota_id: rotaId }, { onConflict: "petshop_id,bairro_chave" })
    : await supabase.from("rota_bairros").delete().eq("bairro_chave", chave);
  if (error) return { error: mensagemErroBanco(error) };
  revalidar();
  return { success: true };
}
