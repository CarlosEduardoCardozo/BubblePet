import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Cliente mínimo da API v3 do Asaas. Cada petshop usa a própria conta (chave
// de API colada em Configurações › Pagamentos); a chave fica cifrada no banco.

export type AmbienteAsaas = "producao" | "sandbox";

const BASE: Record<AmbienteAsaas, string> = {
  producao: "https://api.asaas.com/v3",
  sandbox: "https://api-sandbox.asaas.com/v3",
};

export type ConexaoAsaas = { ambiente: AmbienteAsaas; apiKey: string };

export class ErroAsaas extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Ambiente pela própria chave: $aact_prod_… ou $aact_hmlg_… */
export function ambienteDaChave(apiKey: string): AmbienteAsaas | null {
  if (apiKey.startsWith("$aact_prod_")) return "producao";
  if (apiKey.startsWith("$aact_hmlg_")) return "sandbox";
  return null;
}

export async function asaas<T>(
  conexao: ConexaoAsaas,
  metodo: "GET" | "POST" | "PUT" | "DELETE",
  caminho: string,
  corpo?: unknown
): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(`${BASE[conexao.ambiente]}${caminho}`, {
      method: metodo,
      headers: {
        access_token: conexao.apiKey,
        "Content-Type": "application/json",
        "User-Agent": "BubblePet",
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      cache: "no-store",
    });
  } catch {
    throw new ErroAsaas("Não foi possível falar com o Asaas. Tente de novo em instantes.", 0);
  }

  const texto = await resposta.text();
  let json: unknown = null;
  try {
    json = texto ? JSON.parse(texto) : null;
  } catch {
    json = null;
  }
  if (!resposta.ok) {
    const erros = (json as { errors?: { description?: string; code?: string }[] } | null)?.errors ?? [];
    const descricao = erros.map((e) => e.description).filter(Boolean).join(" ");
    if (resposta.status === 401) {
      throw new ErroAsaas(
        erros.some((e) => e.code === "invalid_environment")
          ? "Essa chave é de outro ambiente (produção x sandbox)."
          : "Chave de API do Asaas inválida ou revogada.",
        401
      );
    }
    throw new ErroAsaas(descricao || `O Asaas recusou a operação (erro ${resposta.status}).`, resposta.status);
  }
  return json as T;
}

// --- Cifra da chave -----------------------------------------------------------

function chaveCifra(): Buffer {
  const segredo = process.env.ASAAS_CHAVE_CRIPTO || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!segredo) throw new Error("ASAAS_CHAVE_CRIPTO não configurada.");
  return createHash("sha256").update(`asaas:${segredo}`).digest();
}

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", chaveCifra(), iv);
  const dados = Buffer.concat([cipher.update(texto, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), dados].map((b) => b.toString("base64")).join(".");
}

export function decifrar(cifrado: string): string {
  const [iv, tag, dados] = cifrado.split(".").map((p) => Buffer.from(p, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", chaveCifra(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(dados), decipher.final()]).toString("utf8");
}

export function tokenAleatorio(): string {
  return randomBytes(32).toString("base64url");
}

// --- Tipos das respostas que usamos ------------------------------------------

export type PagamentoAsaas = {
  id: string;
  customer: string;
  subscription?: string | null;
  paymentLink?: string | null;
  value: number;
  netValue?: number | null;
  billingType: string;
  status: string;
  dueDate: string;
  invoiceUrl?: string | null;
  bankSlipUrl?: string | null;
  externalReference?: string | null;
  description?: string | null;
  paymentDate?: string | null;
  clientPaymentDate?: string | null;
  confirmedDate?: string | null;
};

export type PixQrCode = { encodedImage: string; payload: string; expirationDate?: string };

export function centavos(valor: number | null | undefined): number {
  return Math.round((valor ?? 0) * 100);
}

export function reais(centavosValor: number): number {
  return Math.round(centavosValor) / 100;
}
