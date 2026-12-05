"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { mensagemErroBanco } from "@/lib/db-errors";
import { lancarEntrada } from "@/lib/lancamentos-entrada";
import { hojeISO } from "@/lib/lancamentos";

const vendaSchema = z.object({
  itens: z
    .array(
      z.object({
        produtoId: z.string().uuid(),
        quantidade: z.number().positive("Quantidade inválida.").max(9999),
        precoUnitarioCentavos: z.number().int().min(0),
      })
    )
    .min(1, "Adicione pelo menos um produto."),
  tutorId: z.string().uuid().nullable(),
  clienteNome: z.string().trim().max(120),
  clienteDocumento: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .refine((v) => v === "" || v.length === 11 || v.length === 14, "CPF tem 11 dígitos e CNPJ tem 14."),
  descontoCentavos: z.number().int().min(0),
  metodoId: z.string().uuid("Escolha a forma de pagamento."),
  parcelas: z.number().int().min(1).max(12),
  observacao: z.string().trim().max(300),
});

export type FormVenda = z.input<typeof vendaSchema>;

/** Registra a venda (baixa no estoque) e lança a entrada no caixa. */
export async function registrarVenda(form: FormVenda): Promise<{ error: string } | { success: true; vendaId: string; avisoCaixa?: string }> {
  const bloqueio = await semPermissao("vendas");
  if (bloqueio) return bloqueio;
  const parsed = vendaSchema.safeParse(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const d = parsed.data;

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const { data: vendaId, error } = await supabase.rpc("registrar_venda", {
    p_itens: d.itens.map((i) => ({
      produto_id: i.produtoId,
      quantidade: i.quantidade,
      preco_unitario_centavos: i.precoUnitarioCentavos,
    })),
    p_tutor_id: d.tutorId,
    p_cliente_nome: d.clienteNome || null,
    p_cliente_documento: d.clienteDocumento || null,
    p_desconto_centavos: d.descontoCentavos,
    p_metodo_id: d.metodoId,
    p_parcelas: d.parcelas,
    p_observacao: d.observacao || null,
  });
  if (error || !vendaId) return { error: mensagemErroBanco(error, { fallback: "Não foi possível registrar a venda." }) };

  const { data: venda } = await supabase.from("vendas").select("total_centavos").eq("id", vendaId).single();
  let avisoCaixa: string | undefined;
  if (venda && venda.total_centavos > 0) {
    const r = await lancarEntrada(supabase, {
      petshopId,
      valorCentavos: venda.total_centavos,
      metodoId: d.metodoId,
      parcelas: d.parcelas,
      data: hojeISO(),
      descricao: "Venda de produtos",
      categoriaId: null,
      caixaId: null,
      origem: "pdv",
      vendaId: vendaId as string,
    });
    if ("error" in r) avisoCaixa = `Venda registrada, mas não entrou no caixa: ${r.error}`;
  }

  revalidatePath("/vendas");
  revalidatePath("/estoque");
  revalidatePath("/caixa");
  return { success: true, vendaId: vendaId as string, avisoCaixa };
}

/** Cancela a venda: os produtos voltam ao estoque e a entrada sai do caixa. */
export async function cancelarVenda(vendaId: string): Promise<{ error: string } | { success: true }> {
  const bloqueio = await semPermissao("vendas");
  if (bloqueio) return bloqueio;
  if (!z.string().uuid().safeParse(vendaId).success) return { error: "Venda inválida." };
  const supabase = await createClient();
  const { data: nota } = await supabase
    .from("notas_fiscais")
    .select("status")
    .eq("venda_id", vendaId)
    .in("status", ["autorizado", "processando_autorizacao", "enviando"])
    .limit(1);
  if (nota?.length) return { error: "Essa venda tem nota fiscal válida. Cancele a nota antes (em Notas fiscais)." };
  const { error } = await supabase.rpc("cancelar_venda", { p_venda_id: vendaId });
  if (error) return { error: mensagemErroBanco(error) };
  revalidatePath("/vendas");
  revalidatePath("/estoque");
  revalidatePath("/caixa");
  return { success: true };
}
