import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { appUrl } from "@/lib/app-url";
import {
  atualizarEmpresa,
  buscarEmpresaPorCnpj,
  criarEmpresa,
  criarGatilho,
  FocusError,
  tokenDaConta,
  type Ambiente,
} from "./focus";
import { COLUNAS_CONFIG, type ConfigFiscal } from "./montar";

const so = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/** Inscrição vai como número quando é só dígito; "ISENTO" e afins como texto. */
function inscricao(v: string | null): number | string | undefined {
  if (!v) return undefined;
  return /^\d+$/.test(v) && !v.startsWith("0") ? Number(v) : v;
}

export type ExtrasEmpresa = {
  certificadoBase64?: string | null;
  senhaCertificado?: string | null;
  csc?: string | null;
  idTokenCsc?: string | null;
};

/** Primeiro dia do mês atual (yyyy-mm-dd), no fuso de Brasília. */
function inicioDoMes(): string {
  return new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 8) + "01";
}

function corpoEmpresa(c: ConfigFiscal, extras: ExtrasEmpresa, recebimentoDesde: string | null): Record<string, unknown> {
  const corpo: Record<string, unknown> = {
    nome: c.razao_social,
    nome_fantasia: c.nome_fantasia || c.razao_social,
    cnpj: c.cnpj,
    inscricao_estadual: inscricao(c.inscricao_estadual),
    inscricao_municipal: inscricao(c.inscricao_municipal),
    regime_tributario: c.regime_tributario,
    logradouro: c.logradouro,
    numero: c.numero || "SN",
    complemento: c.complemento || undefined,
    bairro: c.bairro,
    municipio: c.municipio,
    uf: c.uf,
    cep: c.cep ? Number(so(c.cep)) : undefined,
    telefone: c.telefone ? so(c.telefone) : undefined,
    email: c.email || undefined,
    enviar_email_destinatario: true,
    habilita_nfe: c.habilita_nfe,
    habilita_nfce: c.habilita_nfce,
    // Prefeitura (municipal) ou padrão nacional: nunca os dois ligados.
    habilita_nfse: c.habilita_nfse && !c.nfse_nacional,
    habilita_nfsen_producao: c.habilita_nfse && c.nfse_nacional,
    habilita_nfsen_homologacao: c.habilita_nfse && c.nfse_nacional,
    // NF-e dos fornecedores (manifestação do destinatário), sempre em produção.
    habilita_manifestacao: c.recebe_nfe,
    habilita_filtro_mde_destinatario_empresa: c.recebe_nfe || undefined,
  };
  // A Focus não deixa trocar essa data depois: só vai na primeira vez.
  if (recebimentoDesde) corpo.data_inicio_recebimento_nfe = recebimentoDesde;
  if (extras.certificadoBase64 && extras.senhaCertificado) {
    corpo.arquivo_certificado_base64 = extras.certificadoBase64;
    corpo.senha_certificado = extras.senhaCertificado;
  }
  if (extras.csc && extras.idTokenCsc) {
    corpo.csc_nfce_producao = extras.csc;
    corpo.id_token_nfce_producao = Number(extras.idTokenCsc) || extras.idTokenCsc;
  }
  for (const k of Object.keys(corpo)) if (corpo[k] === undefined || corpo[k] === null) delete corpo[k];
  return corpo;
}

/** Eventos que avisam o resultado das notas assíncronas (NFC-e responde na hora). */
function eventos(c: ConfigFiscal): string[] {
  const lista: string[] = [];
  if (c.habilita_nfse) lista.push(c.nfse_nacional ? "nfsen" : "nfse");
  if (c.habilita_nfe) lista.push("nfe");
  return lista;
}

/**
 * Cria ou atualiza a empresa na conta Focus da plataforma, guarda os tokens
 * e registra os gatilhos de retorno no ambiente escolhido.
 */
export async function sincronizarEmpresa(
  petshopId: string,
  extras: ExtrasEmpresa
): Promise<{ success: true; avisos: string[] } | { error: string }> {
  if (!tokenDaConta()) return { error: "A plataforma ainda não tem o token da Focus (FOCUS_NFE_TOKEN). Fale com o suporte." };
  const admin = createAdminClient();
  const { data: cfg } = await admin
    .from("petshop_fiscal")
    .select(`liberado, focus_empresa_id, ${COLUNAS_CONFIG}`)
    .eq("petshop_id", petshopId)
    .maybeSingle();
  if (!cfg) return { error: "Configuração fiscal não encontrada." };
  const c = cfg as unknown as ConfigFiscal & { liberado: boolean; focus_empresa_id: string | null };
  if (!c.liberado) return { error: "O módulo fiscal não está liberado para este petshop." };
  if (!c.cnpj || !c.razao_social || !c.regime_tributario) return { error: "Preencha CNPJ, razão social e regime tributário." };

  const recebimentoDesde = c.recebe_nfe && !c.nfe_recebimento_desde ? inicioDoMes() : null;
  const corpo = corpoEmpresa(c, extras, recebimentoDesde);
  let empresa: Record<string, unknown>;
  try {
    let id = c.focus_empresa_id;
    if (!id) {
      const existente = await buscarEmpresaPorCnpj(c.cnpj);
      id = existente?.id ? String(existente.id) : null;
    }
    empresa = id ? await atualizarEmpresa(id, corpo) : await criarEmpresa(corpo);
  } catch (e) {
    const mensagem = e instanceof FocusError ? e.message : "A Focus não respondeu.";
    await admin
      .from("petshop_fiscal")
      .update({ erro_sincronizacao: mensagem, atualizado_em: new Date().toISOString() })
      .eq("petshop_id", petshopId);
    return { error: mensagem };
  }

  const tokenProd = typeof empresa.token_producao === "string" ? empresa.token_producao : null;
  const tokenHom = typeof empresa.token_homologacao === "string" ? empresa.token_homologacao : null;
  await admin.from("petshop_fiscal_segredos").upsert(
    {
      petshop_id: petshopId,
      ...(tokenProd ? { token_producao: tokenProd } : {}),
      ...(tokenHom ? { token_homologacao: tokenHom } : {}),
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: "petshop_id" }
  );
  await admin
    .from("petshop_fiscal")
    .update({
      focus_empresa_id: empresa.id ? String(empresa.id) : c.focus_empresa_id,
      certificado_valido_ate: typeof empresa.certificado_valido_ate === "string" ? empresa.certificado_valido_ate : null,
      certificado_cnpj: typeof empresa.certificado_cnpj === "string" ? empresa.certificado_cnpj : null,
      csc_configurado: !!(extras.csc && extras.idTokenCsc) || !!empresa.csc_nfce_producao,
      sincronizado_em: new Date().toISOString(),
      erro_sincronizacao: null,
      ...(recebimentoDesde ? { nfe_recebimento_desde: recebimentoDesde } : {}),
      atualizado_em: new Date().toISOString(),
    })
    .eq("petshop_id", petshopId);

  // Na alteração a Focus pode não devolver os tokens: vale o que já está guardado.
  const { data: guardados } = await admin
    .from("petshop_fiscal_segredos")
    .select("token_producao, token_homologacao")
    .eq("petshop_id", petshopId)
    .maybeSingle();
  const prod = tokenProd ?? guardados?.token_producao ?? null;
  const hom = tokenHom ?? guardados?.token_homologacao ?? null;
  const avisos = await registrarGatilhos(petshopId, c, c.ambiente === "producao" ? prod : hom, prod);
  return { success: true, avisos };
}

async function registrarGatilhos(
  petshopId: string,
  c: ConfigFiscal,
  token: string | null,
  tokenProducao: string | null
): Promise<string[]> {
  if (!token || !c.cnpj) return ["Sem token da empresa: o retorno automático das notas não foi ligado."];
  const admin = createAdminClient();
  const { data: seg } = await admin
    .from("petshop_fiscal_segredos")
    .select("webhook_segredo, hooks")
    .eq("petshop_id", petshopId)
    .single();
  if (!seg) return [];
  const base = await appUrl();
  // Em localhost o retorno iria para um endereço que a Focus não alcança.
  if (!base.startsWith("https://")) return ["Endereço sem https: o retorno automático não foi ligado (use o botão Atualizar)."];
  const url = `${base}/api/webhooks/focus/${seg.webhook_segredo}`;
  const hooks = { ...((seg.hooks as Record<string, string>) ?? {}) };
  const avisos: string[] = [];
  // Notas emitidas: no ambiente escolhido. NF-e recebidas: sempre em produção.
  const pedidos: { ambiente: Ambiente; evento: string; token: string }[] = eventos(c).map((evento) => ({
    ambiente: c.ambiente,
    evento,
    token,
  }));
  if (c.recebe_nfe && tokenProducao) pedidos.push({ ambiente: "producao", evento: "nfe_recebida", token: tokenProducao });
  for (const { ambiente, evento, token: tk } of pedidos) {
    const chave = `${ambiente}:${evento}:${url}`;
    if (hooks[chave]) continue;
    try {
      const h = await criarGatilho(ambiente, tk, { cnpj: c.cnpj, event: evento, url, authorization: seg.webhook_segredo });
      if (h.id) hooks[chave] = String(h.id);
    } catch (e) {
      avisos.push(`Retorno de ${evento} não ligado: ${e instanceof FocusError ? e.message : "erro"}`);
    }
  }
  await admin.from("petshop_fiscal_segredos").update({ hooks }).eq("petshop_id", petshopId);
  return avisos;
}
