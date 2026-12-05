import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  baseFocus,
  cancelarNota,
  consultarNota,
  emitirNota,
  FocusError,
  type Ambiente,
  type TipoNota,
} from "./focus";
import { COLUNAS_CONFIG, lerResposta, novaRef, type ConfigFiscal, type StatusNota } from "./montar";

/**
 * Emissão e acompanhamento das notas. Tudo pelo client admin (os tokens da
 * Focus não podem chegar ao navegador); quem chama já conferiu a permissão
 * e passa o petshop do usuário logado.
 */

export type Fiscal = {
  liberado: boolean;
  config: ConfigFiscal;
  focusEmpresaId: string | null;
  token: string | null;
};

export async function carregarFiscal(petshopId: string): Promise<Fiscal | null> {
  const admin = createAdminClient();
  const [{ data: cfg }, { data: seg }] = await Promise.all([
    admin.from("petshop_fiscal").select(`liberado, focus_empresa_id, ${COLUNAS_CONFIG}`).eq("petshop_id", petshopId).maybeSingle(),
    admin.from("petshop_fiscal_segredos").select("token_producao, token_homologacao").eq("petshop_id", petshopId).maybeSingle(),
  ]);
  if (!cfg) return null;
  const config = cfg as unknown as ConfigFiscal & { liberado: boolean; focus_empresa_id: string | null };
  return {
    liberado: config.liberado,
    config,
    focusEmpresaId: config.focus_empresa_id,
    token: (config.ambiente === "producao" ? seg?.token_producao : seg?.token_homologacao) ?? null,
  };
}

export type NotaCriada = { id: string; status: StatusNota; mensagem: string | null };

/** Grava a nota, manda para a Focus e guarda a resposta. Nunca lança. */
export async function emitir(args: {
  petshopId: string;
  fiscal: Fiscal;
  tipo: TipoNota;
  corpo: Record<string, unknown>;
  valorCentavos: number;
  tomador: { nome: string | null; documento: string | null };
  origem: { agendamentoId?: string | null; fechamentoId?: string | null; vendaId?: string | null; tutorId?: string | null };
  criadoPor: string | null;
}): Promise<NotaCriada | { error: string }> {
  const { fiscal } = args;
  if (!fiscal.token) return { error: "O petshop ainda não está cadastrado na Focus. Salve a configuração fiscal primeiro." };
  const ambiente = fiscal.config.ambiente;
  const admin = createAdminClient();
  const ref = novaRef(args.tipo, args.petshopId);

  const { data: nota, error } = await admin
    .from("notas_fiscais")
    .insert({
      petshop_id: args.petshopId,
      tipo: args.tipo,
      ref,
      ambiente,
      status: "enviando",
      agendamento_id: args.origem.agendamentoId ?? null,
      fechamento_id: args.origem.fechamentoId ?? null,
      venda_id: args.origem.vendaId ?? null,
      tutor_id: args.origem.tutorId ?? null,
      tomador_nome: args.tomador.nome,
      tomador_documento: args.tomador.documento,
      valor_centavos: args.valorCentavos,
      payload: args.corpo,
      criado_por: args.criadoPor,
    })
    .select("id")
    .single();
  if (error || !nota) return { error: "Não foi possível registrar a nota." };

  try {
    const r = await emitirNota(ambiente, fiscal.token, args.tipo, ref, args.corpo);
    const campos = lerResposta(args.tipo, r.corpo, baseFocus(ambiente));
    const status = campos.status ?? "processando_autorizacao";
    await admin
      .from("notas_fiscais")
      .update({ ...campos, status, resposta: r.corpo, atualizado_em: new Date().toISOString() })
      .eq("id", nota.id);
    return { id: nota.id, status, mensagem: campos.mensagem };
  } catch (e) {
    const mensagem = e instanceof FocusError ? e.message : "A Focus não respondeu. Tente de novo.";
    await admin
      .from("notas_fiscais")
      .update({
        status: "falha_envio",
        mensagem,
        resposta: e instanceof FocusError ? (e.corpo as object) : null,
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", nota.id);
    return { id: nota.id, status: "falha_envio", mensagem };
  }
}

type NotaRow = { id: string; petshop_id: string; tipo: TipoNota; ref: string; ambiente: Ambiente; status: StatusNota };

async function tokenDo(petshopId: string, ambiente: Ambiente): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("petshop_fiscal_segredos")
    .select("token_producao, token_homologacao")
    .eq("petshop_id", petshopId)
    .maybeSingle();
  return (ambiente === "producao" ? data?.token_producao : data?.token_homologacao) ?? null;
}

/** Pergunta à Focus como está a nota e atualiza. */
export async function reconsultar(nota: NotaRow): Promise<{ status: StatusNota; mensagem: string | null } | { error: string }> {
  const token = await tokenDo(nota.petshop_id, nota.ambiente);
  if (!token) return { error: "Petshop sem token da Focus." };
  try {
    const r = await consultarNota(nota.ambiente, token, nota.tipo, nota.ref);
    const campos = lerResposta(nota.tipo, r.corpo, baseFocus(nota.ambiente));
    const status = campos.status ?? nota.status;
    await createAdminClient()
      .from("notas_fiscais")
      .update({ ...campos, status, resposta: r.corpo, atualizado_em: new Date().toISOString() })
      .eq("id", nota.id);
    return { status, mensagem: campos.mensagem };
  } catch (e) {
    if (e instanceof FocusError && e.status === 404 && nota.status === "falha_envio") {
      return { status: nota.status, mensagem: "A nota não chegou à Focus. Emita de novo." };
    }
    return { error: e instanceof FocusError ? e.message : "A Focus não respondeu." };
  }
}

export async function cancelar(
  nota: NotaRow,
  justificativa: string,
  canceladoPor: string | null
): Promise<{ status: StatusNota; mensagem: string | null } | { error: string }> {
  const texto = justificativa.trim();
  if (texto.length < 15 || texto.length > 255) return { error: "A justificativa precisa ter de 15 a 255 letras." };
  if (nota.status !== "autorizado") return { error: "Só dá para cancelar nota autorizada." };
  const token = await tokenDo(nota.petshop_id, nota.ambiente);
  if (!token) return { error: "Petshop sem token da Focus." };
  try {
    const r = await cancelarNota(nota.ambiente, token, nota.tipo, nota.ref, texto);
    const campos = lerResposta(nota.tipo, r.corpo, baseFocus(nota.ambiente));
    const status: StatusNota = campos.status === "cancelado" ? "cancelado" : "erro_cancelamento";
    await createAdminClient()
      .from("notas_fiscais")
      .update({
        status: status === "cancelado" ? "cancelado" : "autorizado",
        mensagem: campos.mensagem,
        justificativa_cancelamento: texto,
        cancelada_em: status === "cancelado" ? new Date().toISOString() : null,
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", nota.id);
    void canceladoPor;
    return { status, mensagem: campos.mensagem };
  } catch (e) {
    return { error: e instanceof FocusError ? e.message : "A Focus não respondeu." };
  }
}
