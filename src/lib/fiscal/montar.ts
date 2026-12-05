/**
 * Monta o corpo de cada tipo de nota no formato da Focus NFe e lê as
 * respostas. Puro: sem banco, sem rede (testável).
 */

import type { Ambiente, TipoNota } from "./focus-tipos";

export type ConfigFiscal = {
  ambiente: Ambiente;
  cnpj: string | null;
  razao_social: string | null;
  nome_fantasia: string | null;
  inscricao_estadual: string | null;
  inscricao_municipal: string | null;
  regime_tributario: number | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  codigo_municipio: string | null;
  uf: string | null;
  cep: string | null;
  email: string | null;
  telefone: string | null;
  habilita_nfse: boolean;
  nfse_nacional: boolean;
  habilita_nfce: boolean;
  habilita_nfe: boolean;
  item_lista_servico: string | null;
  codigo_tributario_municipio: string | null;
  codigo_tributacao_nacional_iss: string | null;
  codigo_cnae: string | null;
  aliquota_iss: number | string | null;
  iss_retido: boolean;
  natureza_operacao_nfse: string;
  discriminacao_padrao: string | null;
  cfop_padrao: string;
  icms_situacao_padrao: string;
  icms_origem_padrao: number;
  pis_cofins_situacao_padrao: string;
  recebe_nfe: boolean;
  nfe_recebimento_desde: string | null;
};

export const COLUNAS_CONFIG =
  "ambiente, cnpj, razao_social, nome_fantasia, inscricao_estadual, inscricao_municipal, regime_tributario, logradouro, numero, complemento, bairro, municipio, codigo_municipio, uf, cep, email, telefone, habilita_nfse, nfse_nacional, habilita_nfce, habilita_nfe, item_lista_servico, codigo_tributario_municipio, codigo_tributacao_nacional_iss, codigo_cnae, aliquota_iss, iss_retido, natureza_operacao_nfse, discriminacao_padrao, cfop_padrao, icms_situacao_padrao, icms_origem_padrao, pis_cofins_situacao_padrao, recebe_nfe, nfe_recebimento_desde";

const so = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
const reais = (centavos: number) => Math.round(centavos) / 100;

/** Data no fuso de Brasília com offset (a Focus aceita até 5 min de diferença). */
export function agoraBrasilia(agora: Date = new Date()): string {
  const local = new Date(agora.getTime() - 3 * 3600_000);
  return `${local.toISOString().slice(0, 19)}-03:00`;
}

/** Referência única para a Focus: letras, números e hífen. */
export function novaRef(tipo: TipoNota, petshopId: string, agora: number = Date.now()): string {
  const aleatorio = Math.random().toString(36).slice(2, 7);
  return `bp-${petshopId.slice(0, 8)}-${tipo}-${agora.toString(36)}-${aleatorio}`;
}

export type Tomador = {
  nome: string | null;
  documento: string | null; // CPF (11) ou CNPJ (14), só dígitos
  email?: string | null;
};

/** O que falta na configuração para emitir esse tipo de nota. */
export function pendenciasConfig(c: ConfigFiscal, tipo: TipoNota): string[] {
  const falta: string[] = [];
  if (!c.cnpj) falta.push("CNPJ");
  if (!c.razao_social) falta.push("razão social");
  if (!c.regime_tributario) falta.push("regime tributário");
  if (tipo === "nfse" || tipo === "nfsen") {
    if (!c.habilita_nfse) falta.push("nota de serviço ligada");
    if (!c.codigo_municipio) falta.push("código IBGE do município");
    if (tipo === "nfse") {
      if (!c.inscricao_municipal) falta.push("inscrição municipal");
      if (!c.item_lista_servico) falta.push("item da lista de serviço");
    } else if (!c.codigo_tributacao_nacional_iss) {
      falta.push("código de tributação nacional do ISS");
    }
  } else {
    if (tipo === "nfce" && !c.habilita_nfce) falta.push("cupom fiscal ligado");
    if (tipo === "nfe" && !c.habilita_nfe) falta.push("NF-e ligada");
    if (!c.inscricao_estadual) falta.push("inscrição estadual");
    if (!c.uf) falta.push("UF");
  }
  return falta;
}

// ---------- Serviço ----------

export function montarNfse(args: {
  config: ConfigFiscal;
  tomador: Tomador;
  valorCentavos: number;
  discriminacao: string;
  dataEmissao?: string;
}): Record<string, unknown> {
  const { config: c, tomador: t } = args;
  const doc = so(t.documento);
  const aliquota = c.aliquota_iss === null || c.aliquota_iss === "" ? null : Number(c.aliquota_iss);
  const tomador: Record<string, unknown> = {};
  if (doc.length === 11) tomador.cpf = doc;
  if (doc.length === 14) tomador.cnpj = doc;
  if (t.nome) tomador.razao_social = t.nome.slice(0, 115);
  if (t.email) tomador.email = t.email.slice(0, 80);

  const servico: Record<string, unknown> = {
    valor_servicos: reais(args.valorCentavos),
    iss_retido: c.iss_retido,
    item_lista_servico: c.item_lista_servico,
    discriminacao: args.discriminacao.slice(0, 2000),
    codigo_municipio: c.codigo_municipio,
  };
  // Simples Nacional normalmente não informa alíquota (vem da faixa do DAS).
  if (aliquota !== null && !Number.isNaN(aliquota) && aliquota > 0) servico.aliquota = aliquota;
  if (c.codigo_tributario_municipio) servico.codigo_tributario_municipio = c.codigo_tributario_municipio;
  if (c.codigo_cnae) servico.codigo_cnae = c.codigo_cnae;

  return {
    data_emissao: args.dataEmissao ?? agoraBrasilia(),
    natureza_operacao: c.natureza_operacao_nfse || "1",
    optante_simples_nacional: c.regime_tributario === 1 || c.regime_tributario === 2 || c.regime_tributario === 4,
    prestador: {
      cnpj: c.cnpj,
      inscricao_municipal: c.inscricao_municipal,
      codigo_municipio: c.codigo_municipio,
    },
    ...(Object.keys(tomador).length > 0 ? { tomador } : {}),
    servico,
  };
}

/** Opção do Simples na NFS-e nacional: 1 não optante, 2 MEI, 3 ME/EPP. */
function opcaoSimples(regime: number | null): string {
  if (regime === 4) return "2";
  if (regime === 1 || regime === 2) return "3";
  return "1";
}

export function montarNfsen(args: {
  config: ConfigFiscal;
  tomador: Tomador;
  valorCentavos: number;
  discriminacao: string;
  dataEmissao?: string;
}): Record<string, unknown> {
  const { config: c, tomador: t } = args;
  const doc = so(t.documento);
  const data = args.dataEmissao ?? agoraBrasilia();
  return {
    data_emissao: data,
    data_competencia: data.slice(0, 10),
    emitente_dps: 1,
    codigo_municipio_emissora: Number(c.codigo_municipio),
    cnpj_prestador: c.cnpj,
    ...(c.inscricao_municipal ? { inscricao_municipal_prestador: c.inscricao_municipal } : {}),
    codigo_opcao_simples_nacional: opcaoSimples(c.regime_tributario),
    regime_especial_tributacao: "0",
    ...(doc.length === 11 ? { cpf_tomador: doc } : doc.length === 14 ? { cnpj_tomador: doc } : {}),
    ...(t.nome ? { razao_social_tomador: t.nome.slice(0, 115) } : {}),
    ...(t.email ? { email_tomador: t.email.slice(0, 80) } : {}),
    codigo_municipio_prestacao: Number(c.codigo_municipio),
    codigo_tributacao_nacional_iss: c.codigo_tributacao_nacional_iss,
    ...(c.codigo_tributario_municipio ? { codigo_tributacao_municipal_iss: c.codigo_tributario_municipio } : {}),
    descricao_servico: args.discriminacao.slice(0, 2000),
    valor_servico: reais(args.valorCentavos),
    tributacao_iss: 1,
    tipo_retencao_iss: c.iss_retido ? 2 : 1,
  };
}

// ---------- Produto ----------

export type ItemVenda = {
  produtoId: string | null;
  descricao: string;
  quantidade: number;
  precoUnitarioCentavos: number;
  totalCentavos: number;
  unidade: string | null;
  ncm: string | null;
  cfop: string | null;
  gtin: string | null;
  cest: string | null;
  icmsOrigem: number | null;
  icmsSituacao: string | null;
};

export type PagamentoVenda = {
  tipo: string | null; // metodos_pagamento.tipo
  descricao: string | null;
  valorCentavos: number;
};

const UNIDADES: Record<string, string> = {
  un: "UN",
  frasco: "FR",
  pacote: "PCT",
  caixa: "CX",
  litro: "L",
  kg: "KG",
};

/** Forma de pagamento da NF-e/NFC-e a partir do método do caixa. */
export function formaPagamento(p: PagamentoVenda): { forma: string; descricao?: string; cartao: boolean } {
  const desc = (p.descricao ?? "").toLowerCase();
  switch (p.tipo) {
    case "dinheiro":
      return { forma: "01", cartao: false };
    case "pix":
      return { forma: "17", cartao: false };
    case "cartao_credito":
      return { forma: "03", cartao: true };
    case "boleto":
      return { forma: "15", cartao: false };
    case "maquina_cartao":
      if (desc.includes("déb") || desc.includes("deb")) return { forma: "04", cartao: true };
      return { forma: "03", cartao: true };
    default:
      return { forma: "99", descricao: p.descricao || "Outros", cartao: false };
  }
}

/** Reparte o desconto da venda entre os itens (a soma fecha certinho). */
export function repartirDesconto(itens: { totalCentavos: number }[], descontoCentavos: number): number[] {
  const total = itens.reduce((s, i) => s + i.totalCentavos, 0);
  if (descontoCentavos <= 0 || total <= 0) return itens.map(() => 0);
  const partes = itens.map((i) => Math.floor((i.totalCentavos * descontoCentavos) / total));
  let resto = descontoCentavos - partes.reduce((s, x) => s + x, 0);
  for (let k = 0; resto > 0 && k < partes.length; k++, resto--) partes[k] += 1;
  return partes;
}

/** O que falta nos produtos para emitir nota (NCM é obrigatório). */
export function pendenciasItens(itens: ItemVenda[]): string[] {
  return itens.filter((i) => !i.ncm).map((i) => `${i.descricao}: sem NCM`);
}

function itemFiscal(c: ConfigFiscal, i: ItemVenda, n: number, desconto: number, modelo: "nfce" | "nfe") {
  const unidade = UNIDADES[i.unidade ?? "un"] ?? "UN";
  const comum = {
    numero_item: modelo === "nfce" ? String(n) : n,
    codigo_produto: (i.produtoId ?? `item${n}`).slice(0, 60),
    descricao: i.descricao.slice(0, 120),
    cfop: i.cfop || c.cfop_padrao,
    codigo_ncm: i.ncm,
    unidade_comercial: unidade,
    unidade_tributavel: unidade,
    quantidade_comercial: i.quantidade,
    quantidade_tributavel: i.quantidade,
    valor_unitario_comercial: reais(i.precoUnitarioCentavos),
    valor_unitario_tributavel: reais(i.precoUnitarioCentavos),
    valor_bruto: reais(i.totalCentavos),
    icms_origem: modelo === "nfce" ? String(i.icmsOrigem ?? c.icms_origem_padrao) : (i.icmsOrigem ?? c.icms_origem_padrao),
    icms_situacao_tributaria: i.icmsSituacao || c.icms_situacao_padrao,
    pis_situacao_tributaria: c.pis_cofins_situacao_padrao,
    cofins_situacao_tributaria: c.pis_cofins_situacao_padrao,
    ...(desconto > 0 ? { valor_desconto: reais(desconto) } : {}),
    ...(i.gtin ? { codigo_barras_comercial: i.gtin, codigo_barras_tributavel: i.gtin } : {}),
    ...(i.cest ? { cest: i.cest } : {}),
  };
  return comum;
}

function pagamentosFiscais(pagamentos: PagamentoVenda[], modelo: "nfce" | "nfe") {
  return pagamentos.map((p) => {
    const f = formaPagamento(p);
    return {
      forma_pagamento: f.forma,
      valor_pagamento: reais(p.valorCentavos),
      ...(f.descricao ? { descricao_pagamento: f.descricao } : {}),
      // Maquininha fora do sistema: pagamento "não integrado".
      ...(f.cartao ? { tipo_integracao: modelo === "nfce" ? "2" : 2 } : {}),
    };
  });
}

export function montarNfce(args: {
  config: ConfigFiscal;
  itens: ItemVenda[];
  descontoCentavos: number;
  pagamentos: PagamentoVenda[];
  consumidor?: Tomador | null;
  dataEmissao?: string;
}): Record<string, unknown> {
  const { config: c } = args;
  const descontos = repartirDesconto(args.itens, args.descontoCentavos);
  const doc = so(args.consumidor?.documento);
  return {
    cnpj_emitente: c.cnpj,
    data_emissao: args.dataEmissao ?? agoraBrasilia(),
    natureza_operacao: "VENDA AO CONSUMIDOR",
    presenca_comprador: "1",
    modalidade_frete: "9",
    local_destino: "1",
    ...(doc.length === 11 ? { cpf_destinatario: doc } : doc.length === 14 ? { cnpj_destinatario: doc } : {}),
    ...(doc && args.consumidor?.nome ? { nome_destinatario: args.consumidor.nome.slice(0, 60) } : {}),
    items: args.itens.map((i, k) => itemFiscal(c, i, k + 1, descontos[k] ?? 0, "nfce")),
    formas_pagamento: pagamentosFiscais(args.pagamentos, "nfce"),
  };
}

export type Destinatario = {
  nome: string;
  documento: string;
  inscricaoEstadual?: string | null;
  logradouro: string;
  numero: string;
  bairro: string;
  municipio: string;
  uf: string;
  cep: string;
  telefone?: string | null;
  email?: string | null;
};

export function pendenciasDestinatario(d: Partial<Destinatario> | null | undefined): string[] {
  const falta: string[] = [];
  if (!d?.nome?.trim()) falta.push("nome do cliente");
  const doc = so(d?.documento);
  if (doc.length !== 11 && doc.length !== 14) falta.push("CPF ou CNPJ do cliente");
  if (!d?.logradouro?.trim()) falta.push("rua");
  if (!d?.numero?.trim()) falta.push("número");
  if (!d?.bairro?.trim()) falta.push("bairro");
  if (!d?.municipio?.trim()) falta.push("cidade");
  if (!/^[A-Za-z]{2}$/.test(d?.uf ?? "")) falta.push("UF");
  if (so(d?.cep).length !== 8) falta.push("CEP");
  return falta;
}

export function montarNfe(args: {
  config: ConfigFiscal;
  itens: ItemVenda[];
  descontoCentavos: number;
  pagamentos: PagamentoVenda[];
  destinatario: Destinatario;
  dataEmissao?: string;
}): Record<string, unknown> {
  const { config: c, destinatario: d } = args;
  const descontos = repartirDesconto(args.itens, args.descontoCentavos);
  const doc = so(d.documento);
  const ie = so(d.inscricaoEstadual);
  const ufDest = d.uf.toUpperCase();
  const totalProdutos = args.itens.reduce((s, i) => s + i.totalCentavos, 0);
  const interestadual = !!c.uf && ufDest !== c.uf;
  return {
    natureza_operacao: "Venda de mercadoria",
    data_emissao: args.dataEmissao ?? agoraBrasilia(),
    tipo_documento: 1,
    finalidade_emissao: 1,
    local_destino: interestadual ? 2 : 1,
    consumidor_final: doc.length === 11 || !ie ? 1 : 0,
    presenca_comprador: 1,
    modalidade_frete: 9,
    cnpj_emitente: c.cnpj,
    nome_emitente: c.razao_social,
    ...(c.nome_fantasia ? { nome_fantasia_emitente: c.nome_fantasia } : {}),
    logradouro_emitente: c.logradouro,
    numero_emitente: c.numero,
    bairro_emitente: c.bairro,
    municipio_emitente: c.municipio,
    uf_emitente: c.uf,
    cep_emitente: c.cep,
    inscricao_estadual_emitente: c.inscricao_estadual,
    regime_tributario_emitente: c.regime_tributario === 4 ? 1 : c.regime_tributario,
    nome_destinatario: d.nome.slice(0, 60),
    ...(doc.length === 14 ? { cnpj_destinatario: doc } : { cpf_destinatario: doc }),
    ...(ie ? { inscricao_estadual_destinatario: ie } : {}),
    indicador_inscricao_estadual_destinatario: ie ? 1 : 9,
    logradouro_destinatario: d.logradouro.slice(0, 60),
    numero_destinatario: d.numero.slice(0, 60),
    bairro_destinatario: d.bairro.slice(0, 60),
    municipio_destinatario: d.municipio.slice(0, 60),
    uf_destinatario: ufDest,
    cep_destinatario: so(d.cep),
    pais_destinatario: "Brasil",
    ...(d.telefone ? { telefone_destinatario: so(d.telefone) } : {}),
    ...(d.email ? { email_destinatario: d.email } : {}),
    valor_produtos: reais(totalProdutos),
    valor_desconto: reais(args.descontoCentavos),
    valor_total: reais(totalProdutos - args.descontoCentavos),
    items: args.itens.map((i, k) => {
      const item = itemFiscal(c, i, k + 1, descontos[k] ?? 0, "nfe");
      // Venda para outro estado troca o CFOP 5xxx pelo 6xxx.
      if (interestadual && /^5/.test(String(item.cfop))) item.cfop = `6${String(item.cfop).slice(1)}`;
      return item;
    }),
    formas_pagamento: pagamentosFiscais(args.pagamentos, "nfe"),
  };
}

// ---------- Respostas ----------

export const STATUS_NOTA = [
  "enviando",
  "processando_autorizacao",
  "autorizado",
  "erro_autorizacao",
  "negado",
  "denegado",
  "cancelado",
  "erro_cancelamento",
  "falha_envio",
] as const;
export type StatusNota = (typeof STATUS_NOTA)[number];

export const ROTULO_STATUS: Record<StatusNota, string> = {
  enviando: "Enviando",
  processando_autorizacao: "Processando",
  autorizado: "Autorizada",
  erro_autorizacao: "Erro na autorização",
  negado: "Negada",
  denegado: "Denegada",
  cancelado: "Cancelada",
  erro_cancelamento: "Erro ao cancelar",
  falha_envio: "Não enviada",
};

export const ROTULO_TIPO: Record<TipoNota, string> = {
  nfse: "NFS-e",
  nfsen: "NFS-e",
  nfce: "Cupom (NFC-e)",
  nfe: "NF-e",
};

function abs(base: string, caminho: unknown): string | null {
  if (typeof caminho !== "string" || !caminho) return null;
  return /^https?:\/\//.test(caminho) ? caminho : `${base}${caminho.startsWith("/") ? "" : "/"}${caminho}`;
}

const txt = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

export type CamposNota = {
  status: StatusNota | null;
  numero: string | null;
  serie: string | null;
  chave: string | null;
  codigo_verificacao: string | null;
  url_pdf: string | null;
  url_xml: string | null;
  url_consulta: string | null;
  mensagem: string | null;
};

/** Lê a resposta (emissão, consulta, retorno) e traz só o que muda na nota. */
export function lerResposta(tipo: TipoNota, corpo: Record<string, unknown>, baseUrl: string): CamposNota {
  const status = STATUS_NOTA.includes(corpo.status as StatusNota) ? (corpo.status as StatusNota) : null;
  const erros = Array.isArray(corpo.erros)
    ? (corpo.erros as Record<string, unknown>[])
        .map((e) => [e.mensagem, e.correcao ? `(${e.correcao})` : null].filter(Boolean).join(" "))
        .filter(Boolean)
        .join(" · ")
    : "";
  const servico = tipo === "nfse" || tipo === "nfsen";
  return {
    status,
    numero: txt(corpo.numero),
    serie: txt(corpo.serie ?? corpo.serie_rps),
    chave: txt(corpo.chave_nfe),
    codigo_verificacao: txt(corpo.codigo_verificacao),
    url_pdf: servico ? abs(baseUrl, corpo.url_danfse) ?? abs(baseUrl, corpo.url) : abs(baseUrl, corpo.caminho_danfe),
    url_xml: abs(baseUrl, corpo.caminho_xml_nota_fiscal),
    url_consulta: servico ? txt(corpo.url) : txt(corpo.url_consulta_nf) ?? txt(corpo.qrcode_url),
    mensagem: erros || txt(corpo.mensagem_sefaz) || txt(corpo.mensagem),
  };
}
