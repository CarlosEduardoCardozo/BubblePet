import "server-only";

import { DateTime } from "luxon";
import { IaIndisponivel } from "@/lib/ia/openai";
import { ZONE, horarioDoDia } from "@/lib/agenda/slots";
import { definicoesParaModelo, executarFerramenta, type Contexto } from "./ferramentas";
import type { Fala, Proposta } from "./tipos";

/**
 * Laço do assistente: o modelo lê a conversa, chama ferramentas de consulta
 * quantas vezes precisar e, quando tem tudo, chama uma "propor_*". Aí o laço
 * para e a proposta vai para a tela, onde o usuário confirma.
 */

const MODELO_PADRAO = "gpt-4.1-mini";
const MAX_PASSOS = 8;

type MensagemApi =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ChamadaApi[] }
  | { role: "tool"; tool_call_id: string; content: string };
type ChamadaApi = { id: string; type: "function"; function: { name: string; arguments: string } };

const DIAS = ["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

function instrucoes(ctx: Contexto): string {
  const agora = DateTime.now().setZone(ZONE).setLocale("pt-BR");
  const semana = [1, 2, 3, 4, 5, 6, 7]
    .map((d) => {
      const h = horarioDoDia(ctx.horario, d);
      return `${DIAS[d]}: ${h ? `${h.abertura}–${h.fechamento}${h.pausaInicio ? ` (pausa ${h.pausaInicio}–${h.pausaFim})` : ""}` : "fechado"}`;
    })
    .join("; ");
  return `Você é o assistente do BubblePet, sistema de um pet shop (banho e tosa). Fala com a equipe do petshop, em português do Brasil, frases curtas e diretas.

Agora: ${agora.toFormat("cccc, dd/LL/yyyy HH:mm")} (fuso de Brasília). Hoje = ${agora.toISODate()}.
Expediente: ${semana}. Atendimentos ao mesmo tempo: ${ctx.horario.capacidade}.
WhatsApp do petshop: ${ctx.whatsappConectado ? "conectado" : "desconectado (não dá para avisar o tutor)"}.

Como trabalhar:
- Você pode agendar, remarcar, cancelar, cadastrar cliente/pet, mudar a etapa de atendimentos de hoje e responder perguntas sobre agenda, horários e histórico.
- Nunca invente ids, nomes, serviços ou horários. Ache tudo com as ferramentas (buscar_pet, buscar_cliente, listar_servicos, ver_agenda, horarios_livres, historico_pet).
- Para gravar qualquer coisa, chame a ferramenta propor_* correspondente. Ela NÃO grava: mostra um resumo para o usuário confirmar. Não diga que "agendou" ou "cancelou"; diga que montou para ele confirmar.
- Sem dúvida, chame a propor_* direto: o cartão que aparece JÁ É a confirmação. Não pergunte "confirmo?" em texto antes do cartão.
- Pergunte antes de propor só quando houver dúvida: mais de um pet ou cliente com o nome, serviço não dito e sem um óbvio, dia ou horário faltando ou ambíguo ("de manhã" → ofereça horários livres), horário ocupado. Faça uma pergunta por vez e ofereça opções concretas (ex.: os horários livres).
- Serviço não dito: chame historico_pet. Só escolha sozinho se os últimos atendimentos do pet forem TODOS do mesmo serviço. Se variar (ex.: Banho e Banho e Tosa) ou não houver histórico, PERGUNTE qual serviço, citando as opções (as que o pet já fez primeiro) — não chame propor_agendamento antes da resposta.
- Datas relativas ("amanhã", "sexta", "semana que vem") contam a partir de hoje. "Sexta" é a próxima sexta (hoje, se hoje for sexta e ainda houver horário).
- Remarcar/cancelar: ache o agendamento com ver_agenda (filtre pelo pet). Se houver mais de um em aberto, pergunte qual.
- Cadastro: confira com buscar_cliente se o cliente já existe; cliente novo precisa de nome e WhatsApp com DDD.
- Respostas de consulta: liste de forma enxuta (hora · pet · tutor · serviço). Nada de ids na resposta ao usuário.
- Se pedirem algo fora disso (financeiro, configurações), diga que por enquanto você cuida da agenda e dos cadastros.`;
}

function mensagensDaConversa(falas: Fala[]): MensagemApi[] {
  return falas.slice(-20).map((f) => ({ role: f.papel === "usuario" ? "user" : "assistant", content: f.texto.slice(0, 4000) }) as MensagemApi);
}

export async function conversarComAgente(falas: Fala[], ctx: Contexto): Promise<{ texto: string; proposta: Proposta | null }> {
  const chave = process.env.OPENAI_API_KEY;
  if (!chave) throw new IaIndisponivel();
  const ferramentas = definicoesParaModelo(ctx.acesso);
  const mensagens: MensagemApi[] = [{ role: "system", content: instrucoes(ctx) }, ...mensagensDaConversa(falas)];

  for (let passo = 0; passo < MAX_PASSOS; passo++) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL_ASSISTENTE || MODELO_PADRAO,
        temperature: 0.2,
        messages: mensagens,
        tools: ferramentas,
        parallel_tool_calls: false,
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      const corpo = await res.text().catch(() => "");
      console.error("OpenAI (assistente) respondeu", res.status, corpo.slice(0, 500));
      if (res.status === 401) throw new IaIndisponivel("A chave da OpenAI foi recusada. Confira OPENAI_API_KEY.");
      if (res.status === 429) throw new Error(
        /insufficient_quota|credit_balance/.test(corpo)
          ? "A conta da OpenAI está sem crédito. Adicione crédito em platform.openai.com para a IA voltar a funcionar."
          : "A IA está com muitos pedidos agora. Tente de novo em instantes."
      );
      throw new Error("A IA não respondeu. Tente de novo.");
    }
    const json = (await res.json()) as { choices?: { message?: { content: string | null; tool_calls?: ChamadaApi[] } }[] };
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error("A IA não respondeu. Tente de novo.");

    if (!msg.tool_calls?.length) {
      return { texto: msg.content?.trim() || "Não entendi. Pode repetir?", proposta: null };
    }

    mensagens.push({ role: "assistant", content: msg.content, tool_calls: msg.tool_calls });
    for (const chamada of msg.tool_calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(chamada.function.arguments || "{}") as Record<string, unknown>;
      } catch {
        /* argumentos quebrados: a ferramenta responde com erro */
      }
      const r = await executarFerramenta(chamada.function.name, args, ctx).catch((e) => ({
        conteudo: { erro: e instanceof Error ? e.message : "Falha na consulta." },
        proposta: undefined,
      }));
      if (r.proposta) {
        // Proposta pronta: a tela mostra o resumo e o usuário confirma.
        return { texto: msg.content?.trim() || "Montei assim. Confere e confirma?", proposta: r.proposta };
      }
      mensagens.push({ role: "tool", tool_call_id: chamada.id, content: JSON.stringify(r.conteudo).slice(0, 12_000) });
    }
  }
  return { texto: "Me perdi aqui. Pode dizer de outro jeito, com o nome do pet e o dia?", proposta: null };
}

/** Voz → texto (OpenAI). Aceita os formatos que o navegador grava (webm, mp4, ogg). */
export async function transcreverAudio(arquivo: Blob, nome: string): Promise<string> {
  const chave = process.env.OPENAI_API_KEY;
  if (!chave) throw new IaIndisponivel();
  const form = new FormData();
  form.append("file", arquivo, nome);
  form.append("model", process.env.OPENAI_MODELO_TRANSCRICAO || "gpt-4o-mini-transcribe");
  form.append("language", "pt");
  form.append("prompt", "Pedido para a agenda de um pet shop: agendar banho, tosa, nomes de pets e de clientes, dias e horários.");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${chave}` },
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    console.error("Transcrição respondeu", res.status, (await res.text().catch(() => "")).slice(0, 300));
    throw new Error("Não consegui entender o áudio. Tente de novo ou digite.");
  }
  const j = (await res.json()) as { text?: string };
  return (j.text ?? "").trim();
}
