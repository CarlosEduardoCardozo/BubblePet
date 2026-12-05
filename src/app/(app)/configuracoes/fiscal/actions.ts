"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { sincronizarEmpresa } from "@/lib/fiscal/empresa";

const so = (v: string) => v.replace(/\D/g, "");
const vazioNulo = (v: string) => (v.trim() ? v.trim() : null);

const schema = z.object({
  ambiente: z.enum(["homologacao", "producao"]),
  cnpj: z.string().transform(so).refine((v) => v.length === 14, "CNPJ precisa de 14 dígitos."),
  razao_social: z.string().trim().min(2, "Informe a razão social.").max(120),
  nome_fantasia: z.string().trim().max(120),
  inscricao_estadual: z.string().trim().max(20),
  inscricao_municipal: z.string().trim().max(20),
  regime_tributario: z.coerce.number().int().min(1).max(4),
  logradouro: z.string().trim().min(2, "Informe a rua.").max(120),
  numero: z.string().trim().max(20),
  complemento: z.string().trim().max(60),
  bairro: z.string().trim().min(2, "Informe o bairro.").max(60),
  municipio: z.string().trim().min(2, "Informe a cidade.").max(60),
  codigo_municipio: z.string().transform(so).refine((v) => v.length === 7, "Código IBGE do município tem 7 dígitos."),
  uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "UF inválida."),
  cep: z.string().transform(so).refine((v) => v.length === 8, "CEP precisa de 8 dígitos."),
  email: z.string().trim().max(120),
  telefone: z.string().trim().max(20),
  habilita_nfse: z.boolean(),
  nfse_nacional: z.boolean(),
  habilita_nfce: z.boolean(),
  habilita_nfe: z.boolean(),
  recebe_nfe: z.boolean(),
  item_lista_servico: z.string().trim().max(10),
  codigo_tributario_municipio: z.string().trim().max(30),
  codigo_tributacao_nacional_iss: z.string().trim().max(10),
  codigo_cnae: z.string().transform(so).refine((v) => v === "" || v.length === 7, "CNAE tem 7 dígitos."),
  aliquota_iss: z.string().trim(),
  iss_retido: z.boolean(),
  natureza_operacao_nfse: z.enum(["1", "2", "3", "4", "5", "6"]),
  discriminacao_padrao: z.string().trim().max(500),
  cfop_padrao: z.string().regex(/^\d{4}$/, "CFOP tem 4 dígitos."),
  icms_situacao_padrao: z.string().regex(/^\d{2,3}$/, "Situação do ICMS inválida."),
  icms_origem_padrao: z.coerce.number().int().min(0).max(8),
  pis_cofins_situacao_padrao: z.string().regex(/^\d{2}$/, "CST de PIS/COFINS tem 2 dígitos."),
});

export type FormFiscal = z.input<typeof schema>;

export type ResultadoFiscal = { error: string } | { success: true; avisos: string[] };

export async function salvarFiscal(
  form: FormFiscal,
  extras: { certificadoBase64: string | null; senhaCertificado: string | null; csc: string | null; idTokenCsc: string | null }
): Promise<ResultadoFiscal> {
  const bloqueio = await semPermissao("configuracoes");
  if (bloqueio) return bloqueio;
  const parsed = schema.safeParse(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const d = parsed.data;

  if (d.habilita_nfse && !d.nfse_nacional && (!d.inscricao_municipal || !d.item_lista_servico)) {
    return { error: "Para a nota de serviço da prefeitura, informe a inscrição municipal e o item da lista de serviço." };
  }
  if (d.habilita_nfse && d.nfse_nacional && !d.codigo_tributacao_nacional_iss) {
    return { error: "Para a NFS-e nacional, informe o código de tributação nacional do ISS." };
  }
  if ((d.habilita_nfce || d.habilita_nfe) && !d.inscricao_estadual) {
    return { error: "Para cupom fiscal e NF-e, informe a inscrição estadual." };
  }
  if (extras.certificadoBase64 && !extras.senhaCertificado) return { error: "Informe a senha do certificado." };
  if (!!extras.csc !== !!extras.idTokenCsc) return { error: "Informe o ID e o código do CSC juntos." };
  if (extras.certificadoBase64 && extras.certificadoBase64.length > 200_000) return { error: "Arquivo de certificado grande demais." };

  const aliquota = d.aliquota_iss ? Number(d.aliquota_iss.replace(",", ".")) : null;
  if (aliquota !== null && (Number.isNaN(aliquota) || aliquota < 0 || aliquota > 10)) {
    return { error: "Alíquota do ISS inválida (de 0 a 10%)." };
  }

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const admin = createAdminClient();
  const { data: atual } = await admin.from("petshop_fiscal").select("liberado").eq("petshop_id", petshopId).maybeSingle();
  if (!atual?.liberado) return { error: "O módulo fiscal não está liberado para este petshop." };

  const { error } = await admin
    .from("petshop_fiscal")
    .update({
      ambiente: d.ambiente,
      cnpj: d.cnpj,
      razao_social: d.razao_social,
      nome_fantasia: vazioNulo(d.nome_fantasia),
      inscricao_estadual: vazioNulo(d.inscricao_estadual),
      inscricao_municipal: vazioNulo(d.inscricao_municipal),
      regime_tributario: d.regime_tributario,
      logradouro: d.logradouro,
      numero: vazioNulo(d.numero),
      complemento: vazioNulo(d.complemento),
      bairro: d.bairro,
      municipio: d.municipio,
      codigo_municipio: d.codigo_municipio,
      uf: d.uf,
      cep: d.cep,
      email: vazioNulo(d.email),
      telefone: vazioNulo(d.telefone),
      habilita_nfse: d.habilita_nfse,
      nfse_nacional: d.nfse_nacional,
      habilita_nfce: d.habilita_nfce,
      habilita_nfe: d.habilita_nfe,
      recebe_nfe: d.recebe_nfe,
      item_lista_servico: vazioNulo(d.item_lista_servico),
      codigo_tributario_municipio: vazioNulo(d.codigo_tributario_municipio),
      codigo_tributacao_nacional_iss: vazioNulo(d.codigo_tributacao_nacional_iss),
      codigo_cnae: d.codigo_cnae || null,
      aliquota_iss: aliquota,
      iss_retido: d.iss_retido,
      natureza_operacao_nfse: d.natureza_operacao_nfse,
      discriminacao_padrao: vazioNulo(d.discriminacao_padrao),
      cfop_padrao: d.cfop_padrao,
      icms_situacao_padrao: d.icms_situacao_padrao,
      icms_origem_padrao: d.icms_origem_padrao,
      pis_cofins_situacao_padrao: d.pis_cofins_situacao_padrao,
      atualizado_em: new Date().toISOString(),
    })
    .eq("petshop_id", petshopId);
  if (error) return { error: "Não foi possível salvar os dados fiscais." };

  const r = await sincronizarEmpresa(petshopId, {
    certificadoBase64: extras.certificadoBase64,
    senhaCertificado: extras.senhaCertificado,
    csc: extras.csc,
    idTokenCsc: extras.idTokenCsc,
  });
  revalidatePath("/configuracoes/fiscal");
  if ("error" in r) return { error: `Dados salvos, mas a Focus recusou: ${r.error}` };
  return { success: true, avisos: r.avisos };
}
