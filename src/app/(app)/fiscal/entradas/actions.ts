"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { acessoAtual, semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  carregarCompleta,
  manifestar,
  sincronizarRecebidas,
  type DuplicataRecebida,
  type ItemRecebido,
} from "@/lib/fiscal/recebidas";
import { CATEGORIA_VALORES, UNIDADE_VALORES } from "@/lib/estoque";

const idSchema = z.string().uuid();

function revalidar() {
  revalidatePath("/fiscal/entradas");
  revalidatePath("/estoque");
  revalidatePath("/financeiro");
}

async function petshopDoUsuario(): Promise<string | { error: string }> {
  const bloqueio = await semPermissao("estoque", "financeiro");
  if (bloqueio) return bloqueio;
  const acesso = await acessoAtual();
  return acesso ? acesso.petshopId : { error: "Sessão expirada. Entre de novo." };
}

export async function buscarNotasRecebidas(): Promise<{ error: string } | { success: true; novas: number }> {
  const petshopId = await petshopDoUsuario();
  if (typeof petshopId !== "string") return petshopId;
  const r = await sincronizarRecebidas(petshopId);
  revalidar();
  return "error" in r ? r : { success: true, novas: r.novas };
}

export type ItemComSugestao = ItemRecebido & { produto_id: string | null; fator: number };

export type DetalheNota =
  | { error: string; precisaCiencia?: boolean }
  | { success: true; itens: ItemComSugestao[]; duplicatas: DuplicataRecebida[] };

/** Itens da nota já com o produto sugerido (de-para do fornecedor ou código de barras). */
export async function abrirNotaRecebida(notaId: string): Promise<DetalheNota> {
  const petshopId = await petshopDoUsuario();
  if (typeof petshopId !== "string") return petshopId;
  if (!idSchema.safeParse(notaId).success) return { error: "Nota inválida." };
  const r = await carregarCompleta(petshopId, notaId);
  if ("error" in r) return r;

  const admin = createAdminClient();
  const { data: nota } = await admin.from("notas_recebidas").select("emitente_documento").eq("id", notaId).single();
  const codigos = r.itens.map((i) => i.codigo);
  const gtins = r.itens.map((i) => i.gtin).filter((g): g is string => !!g);
  const [{ data: depara }, { data: porGtin }] = await Promise.all([
    nota?.emitente_documento
      ? admin
          .from("produto_codigos_fornecedor")
          .select("codigo, produto_id, fator")
          .eq("petshop_id", petshopId)
          .eq("fornecedor_documento", nota.emitente_documento)
          .in("codigo", codigos)
      : Promise.resolve({ data: [] as { codigo: string; produto_id: string; fator: number }[] }),
    gtins.length
      ? admin.from("produtos").select("id, gtin").eq("petshop_id", petshopId).in("gtin", gtins)
      : Promise.resolve({ data: [] as { id: string; gtin: string }[] }),
  ]);

  const itens = r.itens.map((i) => {
    const d = depara?.find((x) => x.codigo === i.codigo);
    if (d) return { ...i, produto_id: d.produto_id, fator: Number(d.fator) || 1 };
    const g = i.gtin ? porGtin?.find((p) => p.gtin === i.gtin) : undefined;
    return { ...i, produto_id: g?.id ?? null, fator: 1 };
  });
  return { success: true, itens, duplicatas: r.duplicatas };
}

/** Ciência da operação: libera o XML completo (itens) na SEFAZ. */
export async function darCiencia(notaId: string): Promise<DetalheNota> {
  const petshopId = await petshopDoUsuario();
  if (typeof petshopId !== "string") return petshopId;
  if (!idSchema.safeParse(notaId).success) return { error: "Nota inválida." };
  const m = await manifestar(petshopId, notaId, "ciencia");
  if ("error" in m) return m;
  revalidar();
  return abrirNotaRecebida(notaId);
}

const recusaSchema = z.object({
  tipo: z.enum(["desconhecimento", "nao_realizada"]),
  justificativa: z.string().trim().max(255),
});

/** "Não reconheço" ou "operação não realizada": vai para a SEFAZ e a nota sai da fila. */
export async function recusarNota(
  notaId: string,
  tipo: "desconhecimento" | "nao_realizada",
  justificativa: string
): Promise<{ error: string } | { success: true }> {
  const petshopId = await petshopDoUsuario();
  if (typeof petshopId !== "string") return petshopId;
  const p = recusaSchema.safeParse({ tipo, justificativa });
  if (!idSchema.safeParse(notaId).success || !p.success) return { error: "Dados inválidos." };
  if (p.data.tipo === "nao_realizada" && p.data.justificativa.length < 15) {
    return { error: "Explique o motivo com pelo menos 15 letras." };
  }
  const r = await manifestar(petshopId, notaId, p.data.tipo, p.data.justificativa);
  revalidar();
  return r;
}

/** Tira a nota da fila sem mandar nada para a SEFAZ (ex.: compra de uso e consumo). */
export async function ignorarNota(notaId: string, voltar = false): Promise<{ error: string } | { success: true }> {
  const petshopId = await petshopDoUsuario();
  if (typeof petshopId !== "string") return petshopId;
  if (!idSchema.safeParse(notaId).success) return { error: "Nota inválida." };
  const { error } = await createAdminClient()
    .from("notas_recebidas")
    .update({ status_entrada: voltar ? "pendente" : "ignorada", atualizado_em: new Date().toISOString() })
    .eq("id", notaId)
    .eq("petshop_id", petshopId)
    .neq("status_entrada", "lancada");
  if (error) return { error: "Não foi possível atualizar a nota." };
  revalidar();
  return { success: true };
}

const entradaSchema = z.object({
  itens: z
    .array(
      z.object({
        numero_item: z.number().int(),
        codigo: z.string().max(60),
        descricao: z.string().max(200),
        destino: z.enum(["produto", "novo", "fora"]),
        produto_id: z.string().uuid().nullable(),
        novo: z
          .object({
            nome: z.string().trim().min(2, "Dê um nome ao produto novo.").max(120),
            categoria: z.enum(CATEGORIA_VALORES as [string, ...string[]]),
            unidade: z.enum(UNIDADE_VALORES as [string, ...string[]]),
            ncm: z.string().nullable(),
            gtin: z.string().nullable(),
          })
          .nullable(),
        quantidade: z.number().positive("Quantidade precisa ser maior que zero.").max(1_000_000),
        fator: z.number().positive().max(100_000),
        total_centavos: z.number().int().min(0),
      })
    )
    .min(1)
    .max(500),
  parcelas: z
    .array(z.object({ vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), valor_centavos: z.number().int().positive() }))
    .max(12, "No máximo 12 parcelas."),
  confirmar: z.boolean(),
});

export type EntradaForm = z.input<typeof entradaSchema>;

export async function darEntradaNota(
  notaId: string,
  form: EntradaForm
): Promise<{ error: string } | { success: true; aviso: string | null }> {
  const bloqueio = await semPermissao("estoque");
  if (bloqueio) return bloqueio;
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };
  if (!idSchema.safeParse(notaId).success) return { error: "Nota inválida." };
  const p = entradaSchema.safeParse(form);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Dados inválidos." };
  const d = p.data;
  for (const i of d.itens) {
    if (i.destino === "produto" && !i.produto_id) return { error: `Escolha o produto para "${i.descricao}".` };
    if (i.destino === "novo" && !i.novo) return { error: `Preencha o produto novo de "${i.descricao}".` };
  }

  const itens = d.itens.map((i) => ({
    numero_item: i.numero_item,
    codigo: i.codigo,
    descricao: i.descricao,
    produto_id: i.destino === "produto" ? i.produto_id : null,
    novo: i.destino === "novo" ? i.novo : null,
    quantidade: Math.round(i.quantidade * 100) / 100,
    fator: i.fator,
    total_centavos: i.total_centavos,
  }));

  const supabase = await createClient();
  const { error } = await supabase.rpc("dar_entrada_nota_recebida", {
    p_nota_id: notaId,
    p_itens: itens,
    p_parcelas: d.parcelas,
  });
  if (error) return { error: error.message || "Não foi possível dar entrada na nota." };

  let aviso: string | null = null;
  if (d.confirmar) {
    const m = await manifestar(acesso.petshopId, notaId, "confirmacao");
    if ("error" in m) aviso = `Entrada feita, mas a confirmação na SEFAZ falhou: ${m.error}`;
  }
  revalidar();
  return { success: true, aviso };
}
