import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  consultarNfeRecebida,
  FocusError,
  listarNfesRecebidas,
  manifestarNfeRecebida,
  type TipoManifesto,
} from "./focus";

/**
 * NF-e dos fornecedores (manifestação do destinatário). Tudo pelo client
 * admin: o token de produção da empresa não pode chegar ao navegador. Quem
 * chama já conferiu a permissão e passa o petshop do usuário logado.
 */

export type ItemRecebido = {
  numero_item: number;
  codigo: string;
  descricao: string;
  ncm: string | null;
  gtin: string | null;
  cfop: string | null;
  unidade: string;
  quantidade: number;
  total_centavos: number;
};

export type DuplicataRecebida = { numero: string | null; vencimento: string; valor_centavos: number };

const so = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const centavos = (v: unknown) => {
  const n = Number(String(v ?? "0").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const numero = (v: unknown) => {
  const n = Number(String(v ?? "0").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

/** Série e número saem da própria chave de acesso (posições fixas). */
function serieNumero(chave: string): { serie: string; numero: string } {
  return { serie: String(Number(chave.slice(22, 25))), numero: String(Number(chave.slice(25, 34))) };
}

const MANIFESTOS = ["ciencia", "confirmacao", "desconhecimento", "nao_realizada"];

function linhaDoResumo(petshopId: string, n: Record<string, unknown>) {
  const chave = so(n.chave_nfe);
  const manifestacao = typeof n.manifestacao_destinatario === "string" && MANIFESTOS.includes(n.manifestacao_destinatario)
    ? n.manifestacao_destinatario
    : null;
  return {
    petshop_id: petshopId,
    chave,
    ...serieNumero(chave),
    emitente_nome: texto(n.nome_emitente),
    emitente_documento: so(n.documento_emitente) || null,
    valor_centavos: centavos(n.valor_total),
    data_emissao: texto(n.data_emissao),
    situacao: texto(n.situacao) ?? "autorizada",
    manifestacao,
    tipo_nfe: n.tipo_nfe === undefined || n.tipo_nfe === null ? null : Number(n.tipo_nfe),
    versao: Number(n.versao) || 0,
    completa: n.nfe_completa === true || n.nfe_completa === "true",
    atualizado_em: new Date().toISOString(),
  };
}

export function lerItens(req: Record<string, unknown>): ItemRecebido[] {
  const itens = Array.isArray(req.itens) ? (req.itens as Record<string, unknown>[]) : [];
  return itens.map((i, idx) => {
    const gtin = so(i.codigo_barras_comercial) || so(i.codigo_barras_tributavel);
    return {
      numero_item: Number(i.numero_item) || idx + 1,
      codigo: texto(i.codigo_produto) ?? String(idx + 1),
      descricao: texto(i.descricao) ?? "Item sem descrição",
      ncm: so(i.codigo_ncm).length === 8 ? so(i.codigo_ncm) : null,
      gtin: gtin.length >= 8 && gtin.length <= 14 ? gtin : null,
      cfop: so(i.cfop) || null,
      unidade: texto(i.unidade_comercial) ?? "UN",
      quantidade: numero(i.quantidade_comercial),
      total_centavos: Math.max(centavos(i.valor_bruto) - centavos(i.valor_desconto), 0),
    };
  });
}

export function lerDuplicatas(req: Record<string, unknown>): DuplicataRecebida[] {
  const dups = Array.isArray(req.duplicatas) ? (req.duplicatas as Record<string, unknown>[]) : [];
  return dups
    .map((d) => ({ numero: texto(d.numero), vencimento: String(d.data_vencimento ?? "").slice(0, 10), valor_centavos: centavos(d.valor) }))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.vencimento) && d.valor_centavos > 0);
}

type Contexto = { cnpj: string; token: string; versao: number };

async function contexto(petshopId: string): Promise<Contexto | { error: string }> {
  const admin = createAdminClient();
  const [{ data: cfg }, { data: seg }] = await Promise.all([
    admin.from("petshop_fiscal").select("liberado, cnpj, recebe_nfe, nfe_recebidas_versao").eq("petshop_id", petshopId).maybeSingle(),
    admin.from("petshop_fiscal_segredos").select("token_producao").eq("petshop_id", petshopId).maybeSingle(),
  ]);
  if (!cfg?.liberado) return { error: "O módulo fiscal não está ativo para este petshop." };
  if (!cfg.recebe_nfe) return { error: "Ligue \"Receber NF-e de compras\" na configuração fiscal." };
  if (!cfg.cnpj || !seg?.token_producao) return { error: "Salve a configuração fiscal (com o certificado) para cadastrar a empresa na Focus." };
  return { cnpj: cfg.cnpj, token: seg.token_producao, versao: Number(cfg.nfe_recebidas_versao) || 0 };
}

function erroFocus(e: unknown): string {
  if (e instanceof FocusError) {
    if (e.status === 404) return "A Focus ainda não tem notas recebidas para esse CNPJ.";
    return e.message;
  }
  return "A Focus não respondeu. Tente de novo em instantes.";
}

/** Traz da Focus as notas novas ou alteradas desde a última busca. */
export async function sincronizarRecebidas(petshopId: string): Promise<{ novas: number } | { error: string }> {
  const ctx = await contexto(petshopId);
  if ("error" in ctx) return ctx;
  const admin = createAdminClient();
  let versao = ctx.versao;
  let lidas = 0;
  try {
    // 100 por página; 20 páginas bastam para qualquer petshop.
    for (let pagina = 0; pagina < 20; pagina++) {
      const { notas, maxVersao } = await listarNfesRecebidas(ctx.token, ctx.cnpj, versao);
      const linhas = notas.map((n) => linhaDoResumo(petshopId, n)).filter((l) => l.chave.length === 44);
      if (linhas.length) {
        const { error } = await admin.from("notas_recebidas").upsert(linhas, { onConflict: "petshop_id,chave" });
        if (error) return { error: "Não foi possível guardar as notas recebidas." };
      }
      lidas += linhas.length;
      if (!notas.length || maxVersao <= versao) break;
      versao = maxVersao;
      if (notas.length < 100) break;
    }
  } catch (e) {
    return { error: erroFocus(e) };
  }
  await admin
    .from("petshop_fiscal")
    .update({ nfe_recebidas_versao: versao, nfe_recebidas_sincronizado_em: new Date().toISOString() })
    .eq("petshop_id", petshopId);
  return { novas: lidas };
}

/** Baixa itens e duplicatas da nota (a SEFAZ só libera depois da ciência). */
export async function carregarCompleta(
  petshopId: string,
  notaId: string
): Promise<{ itens: ItemRecebido[]; duplicatas: DuplicataRecebida[] } | { error: string; precisaCiencia?: boolean }> {
  const admin = createAdminClient();
  const { data: nota } = await admin
    .from("notas_recebidas")
    .select("id, chave, itens, duplicatas, manifestacao")
    .eq("id", notaId)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!nota) return { error: "Nota não encontrada." };
  if (Array.isArray(nota.itens) && nota.itens.length) {
    return { itens: nota.itens as ItemRecebido[], duplicatas: (nota.duplicatas as DuplicataRecebida[]) ?? [] };
  }
  const ctx = await contexto(petshopId);
  if ("error" in ctx) return ctx;
  let corpo: Record<string, unknown>;
  try {
    corpo = await consultarNfeRecebida(ctx.token, nota.chave);
  } catch (e) {
    return { error: erroFocus(e) };
  }
  const req = (corpo.requisicao_nota_fiscal as Record<string, unknown> | undefined) ?? null;
  const itens = req ? lerItens(req) : [];
  if (!itens.length) {
    return nota.manifestacao
      ? { error: "A SEFAZ ainda não liberou os itens dessa nota. Tente de novo em alguns minutos." }
      : { error: "Para ver os itens, dê ciência da nota primeiro.", precisaCiencia: true };
  }
  const duplicatas = lerDuplicatas(req!);
  await admin
    .from("notas_recebidas")
    .update({
      ...linhaDoResumo(petshopId, corpo),
      ...(req?.numero ? { numero: String(req.numero) } : {}),
      ...(req?.serie ? { serie: String(req.serie) } : {}),
      completa: true,
      itens,
      duplicatas,
    })
    .eq("id", notaId);
  return { itens, duplicatas };
}

/** Registra a manifestação na SEFAZ e guarda o resultado. */
export async function manifestar(
  petshopId: string,
  notaId: string,
  tipo: TipoManifesto,
  justificativa?: string
): Promise<{ success: true } | { error: string }> {
  const admin = createAdminClient();
  const { data: nota } = await admin
    .from("notas_recebidas")
    .select("id, chave, manifestacao")
    .eq("id", notaId)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!nota) return { error: "Nota não encontrada." };
  if (nota.manifestacao === tipo) return { success: true };
  const ctx = await contexto(petshopId);
  if ("error" in ctx) return ctx;
  try {
    const r = await manifestarNfeRecebida(ctx.token, nota.chave, tipo, justificativa);
    // 573: a SEFAZ já tinha esse evento (duplicidade). Vale como registrado.
    if (r.status === "erro" && String(r.status_sefaz) !== "573") {
      return { error: String(r.mensagem_sefaz ?? "A SEFAZ recusou a manifestação.") };
    }
  } catch (e) {
    return { error: erroFocus(e) };
  }
  await admin
    .from("notas_recebidas")
    .update({
      manifestacao: tipo,
      manifestado_em: new Date().toISOString(),
      ...(tipo === "desconhecimento" || tipo === "nao_realizada" ? { status_entrada: "ignorada" } : {}),
      atualizado_em: new Date().toISOString(),
    })
    .eq("id", notaId);
  return { success: true };
}

/** Busca se a última busca tem mais de meia hora (para quem não recebe o retorno da Focus). */
export async function sincronizarSeAntiga(petshopId: string, ultima: string | null): Promise<string | null> {
  if (ultima && Date.now() - Date.parse(ultima) < 30 * 60_000) return ultima;
  const r = await sincronizarRecebidas(petshopId);
  return "error" in r ? ultima : new Date().toISOString();
}
