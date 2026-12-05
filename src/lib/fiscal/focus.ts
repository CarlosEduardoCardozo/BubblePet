import "server-only";

/**
 * Cliente da API v2 da Focus NFe. Autenticação HTTP Basic: o token é o
 * usuário e a senha fica vazia. O cadastro de empresas só existe no endereço
 * de produção e usa o token principal da conta da plataforma
 * (FOCUS_NFE_TOKEN); as notas usam o token da empresa no ambiente dela.
 */

import type { Ambiente, TipoNota } from "./focus-tipos";
export type { Ambiente, TipoNota };

const BASE: Record<Ambiente, string> = {
  producao: "https://api.focusnfe.com.br",
  homologacao: "https://homologacao.focusnfe.com.br",
};

export function baseFocus(ambiente: Ambiente): string {
  return BASE[ambiente];
}

export function tokenDaConta(): string | null {
  return process.env.FOCUS_NFE_TOKEN?.trim() || null;
}

export class FocusError extends Error {
  constructor(
    message: string,
    public status: number,
    public corpo: unknown
  ) {
    super(message);
    this.name = "FocusError";
  }
}

type Resposta = { status: number; corpo: Record<string, unknown>; headers: Headers };

/** Texto legível do erro da Focus: mensagem + lista de erros (campo, correção). */
export function mensagemFocus(corpo: unknown, status?: number): string {
  if (status === 401) return "Token da Focus recusado (401). Confira o token e o ambiente.";
  if (status === 429) return "Muitas requisições para a Focus agora. Tente de novo em um minuto.";
  if (!corpo || typeof corpo !== "object") return typeof corpo === "string" && corpo ? corpo : "Erro na Focus NFe.";
  const c = corpo as Record<string, unknown>;
  const partes: string[] = [];
  if (typeof c.mensagem === "string") partes.push(c.mensagem);
  if (typeof c.mensagem_sefaz === "string" && c.mensagem_sefaz !== c.mensagem) partes.push(c.mensagem_sefaz);
  if (Array.isArray(c.erros)) {
    for (const e of c.erros as Record<string, unknown>[]) {
      const texto = [e.campo ? `${e.campo}:` : null, e.mensagem, e.correcao ? `(${e.correcao})` : null]
        .filter(Boolean)
        .join(" ");
      if (texto) partes.push(texto);
    }
  }
  return partes.join(" · ") || "Erro na Focus NFe.";
}

async function pedir(
  base: string,
  token: string,
  metodo: "GET" | "POST" | "PUT" | "DELETE",
  caminho: string,
  corpo?: unknown
): Promise<Resposta> {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}`,
      ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  const texto = await res.text();
  let json: unknown = {};
  try {
    json = texto ? JSON.parse(texto) : {};
  } catch {
    json = { mensagem: texto.slice(0, 300) };
  }
  if (res.status >= 400) throw new FocusError(mensagemFocus(json, res.status), res.status, json);
  return { status: res.status, corpo: (Array.isArray(json) ? { lista: json } : json) as Record<string, unknown>, headers: res.headers };
}

// ---------- Empresas (token da conta, sempre em produção) ----------

function exigirTokenConta(): string {
  const t = tokenDaConta();
  if (!t) throw new FocusError("FOCUS_NFE_TOKEN não configurado no servidor.", 0, null);
  return t;
}

export async function criarEmpresa(dados: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await pedir(BASE.producao, exigirTokenConta(), "POST", "/v2/empresas", dados)).corpo;
}

export async function atualizarEmpresa(id: string, dados: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await pedir(BASE.producao, exigirTokenConta(), "PUT", `/v2/empresas/${encodeURIComponent(id)}`, dados)).corpo;
}

export async function buscarEmpresaPorCnpj(cnpj: string): Promise<Record<string, unknown> | null> {
  const r = await pedir(BASE.producao, exigirTokenConta(), "GET", `/v2/empresas?cnpj=${cnpj}`);
  const lista = (r.corpo.lista as Record<string, unknown>[] | undefined) ?? [];
  return lista[0] ?? null;
}

// ---------- Notas (token da empresa, no ambiente dela) ----------

export async function emitirNota(
  ambiente: Ambiente,
  token: string,
  tipo: TipoNota,
  ref: string,
  corpo: Record<string, unknown>
): Promise<Resposta> {
  return pedir(BASE[ambiente], token, "POST", `/v2/${tipo}?ref=${encodeURIComponent(ref)}`, corpo);
}

export async function consultarNota(ambiente: Ambiente, token: string, tipo: TipoNota, ref: string): Promise<Resposta> {
  return pedir(BASE[ambiente], token, "GET", `/v2/${tipo}/${encodeURIComponent(ref)}`);
}

export async function cancelarNota(
  ambiente: Ambiente,
  token: string,
  tipo: TipoNota,
  ref: string,
  justificativa: string
): Promise<Resposta> {
  return pedir(BASE[ambiente], token, "DELETE", `/v2/${tipo}/${encodeURIComponent(ref)}`, { justificativa });
}

// ---------- Gatilhos (webhooks) ----------

export async function criarGatilho(
  ambiente: Ambiente,
  token: string,
  dados: { cnpj: string; event: string; url: string; authorization: string }
): Promise<Record<string, unknown>> {
  return (
    await pedir(BASE[ambiente], token, "POST", "/v2/hooks", {
      ...dados,
      authorization_header: "Authorization",
    })
  ).corpo;
}

export async function apagarGatilho(ambiente: Ambiente, token: string, id: string): Promise<void> {
  await pedir(BASE[ambiente], token, "DELETE", `/v2/hooks/${encodeURIComponent(id)}`);
}

// ---------- NF-e recebidas (manifestação do destinatário) ----------
// Sempre em produção: as notas dos fornecedores são documentos reais.

export type TipoManifesto = "ciencia" | "confirmacao" | "desconhecimento" | "nao_realizada";

/** Até 100 notas com versão maior que `versao`; `maxVersao` vai na próxima chamada. */
export async function listarNfesRecebidas(
  token: string,
  cnpj: string,
  versao: number
): Promise<{ notas: Record<string, unknown>[]; maxVersao: number; total: number }> {
  const r = await pedir(BASE.producao, token, "GET", `/v2/nfes_recebidas?cnpj=${cnpj}&versao=${versao}`);
  const notas = (r.corpo.lista as Record<string, unknown>[] | undefined) ?? [];
  const maxVersao = Number(r.headers.get("x-max-version")) || Math.max(versao, ...notas.map((n) => Number(n.versao) || 0));
  const total = Number(r.headers.get("x-total-count")) || notas.length;
  return { notas, maxVersao, total };
}

export async function consultarNfeRecebida(token: string, chave: string): Promise<Record<string, unknown>> {
  return (await pedir(BASE.producao, token, "GET", `/v2/nfes_recebidas/${chave}.json?completa=1`)).corpo;
}

export async function manifestarNfeRecebida(
  token: string,
  chave: string,
  tipo: TipoManifesto,
  justificativa?: string
): Promise<Record<string, unknown>> {
  return (
    await pedir(BASE.producao, token, "POST", `/v2/nfes_recebidas/${chave}/manifesto`, {
      tipo,
      ...(tipo === "nao_realizada" ? { justificativa } : {}),
    })
  ).corpo;
}

