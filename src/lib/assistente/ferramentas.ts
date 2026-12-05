import "server-only";

import { DateTime } from "luxon";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pode, type Acesso } from "@/lib/acesso";
import { formatCentavos } from "@/lib/currency";
import { precoParaPorte } from "@/lib/servico-preco";
import { normalizePhoneBR } from "@/lib/phone";
import {
  ZONE,
  calcularHorariosLivres,
  diaAberto,
  horarioCabe,
  horarioDoPetshop,
  type HorarioFuncionamento,
} from "@/lib/agenda/slots";
import { nomeFeriado } from "@/lib/feriados-br";
import type { Etapa, Proposta } from "./tipos";

/**
 * Ferramentas que o modelo pode chamar. As de consulta respondem na hora; as
 * "propor_*" conferem tudo (pet, serviço, horário livre, plano) e devolvem
 * uma proposta que o usuário confirma na tela — nada é gravado aqui.
 */

export type Contexto = {
  supabase: SupabaseClient;
  acesso: Acesso;
  horario: HorarioFuncionamento;
  whatsappConectado: boolean;
};

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Todas as palavras procuradas aparecem no texto (em qualquer ordem). */
function bate(alvo: string, busca: string): boolean {
  const a = normalizar(alvo);
  return normalizar(busca)
    .split(" ")
    .filter(Boolean)
    .every((palavra) => a.includes(palavra));
}

const fmt = (iso: string) => DateTime.fromISO(iso).setZone(ZONE).setLocale("pt-BR").toFormat("cccc dd/LL 'às' HH:mm");

// ---------- Esquemas (formato de ferramentas da OpenAI) ----------

const str = (descricao: string) => ({ type: "string", description: descricao });

function ferramenta(name: string, description: string, properties: Record<string, unknown>, required: string[]) {
  return {
    type: "function" as const,
    function: {
      name,
      description,
      strict: true,
      parameters: {
        type: "object",
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
    },
    obrigatorios: required,
  };
}

const DEFINICOES = [
  ferramenta(
    "buscar_pet",
    "Procura pets ativos pelo nome do pet e/ou do tutor. Use sempre antes de agendar ou mexer num pet. Devolve até 10 resultados com pet_id.",
    { nome_pet: str("Nome do pet (pode ser vazio)"), nome_tutor: str("Nome do tutor/cliente (pode ser vazio)") },
    []
  ),
  ferramenta(
    "buscar_cliente",
    "Procura clientes (tutores) pelo nome ou telefone, com os pets de cada um.",
    { texto: str("Nome ou parte do telefone") },
    ["texto"]
  ),
  ferramenta("listar_servicos", "Lista os serviços ativos com duração e preço por porte.", {}, []),
  ferramenta(
    "ver_agenda",
    "Lista os atendimentos entre duas datas (inclusive). Use para 'quem vem hoje', achar o agendamento de um pet para remarcar/cancelar etc.",
    {
      data_inicio: str("Data inicial yyyy-mm-dd"),
      data_fim: str("Data final yyyy-mm-dd (igual à inicial para um dia só)"),
      pet_id: str("Filtrar por um pet (id) ou vazio"),
    },
    ["data_inicio", "data_fim"]
  ),
  ferramenta(
    "horarios_livres",
    "Horários livres de um dia para um serviço (considera expediente, pausa, feriado e lotação).",
    { data: str("yyyy-mm-dd"), servico_id: str("id do serviço"), pet_id: str("id do pet (para a duração pelo porte) ou vazio") },
    ["data", "servico_id"]
  ),
  ferramenta(
    "historico_pet",
    "Últimos atendimentos e próximos agendamentos de um pet, e o plano dele.",
    { pet_id: str("id do pet") },
    ["pet_id"]
  ),
  ferramenta(
    "propor_agendamento",
    "Monta um novo agendamento para o usuário confirmar. Só chame com pet, serviço, data e hora já definidos sem dúvida.",
    {
      pet_id: str("id do pet"),
      servico_id: str("id do serviço"),
      data: str("yyyy-mm-dd"),
      hora: str("HH:mm"),
      observacoes: str("Observações (ou vazio)"),
      avisar_tutor: { type: "boolean", description: "Mandar a confirmação no WhatsApp do tutor (padrão true)" },
    },
    ["pet_id", "servico_id", "data", "hora"]
  ),
  ferramenta(
    "propor_remarcacao",
    "Monta a troca de dia/horário de um agendamento existente para o usuário confirmar.",
    { agendamento_id: str("id do agendamento"), data: str("nova data yyyy-mm-dd"), hora: str("novo horário HH:mm") },
    ["agendamento_id", "data", "hora"]
  ),
  ferramenta(
    "propor_cancelamento",
    "Monta o cancelamento de um agendamento para o usuário confirmar.",
    { agendamento_id: str("id do agendamento") },
    ["agendamento_id"]
  ),
  ferramenta(
    "propor_cadastro",
    "Monta o cadastro de um pet novo (e do cliente, se ele ainda não existe) para o usuário confirmar. Confira antes com buscar_cliente se o cliente já existe.",
    {
      tutor_id: str("id do cliente existente, ou vazio para cliente novo"),
      tutor_nome: str("Nome do cliente novo (ou vazio se tutor_id)"),
      tutor_telefone: str("WhatsApp do cliente novo com DDD (ou vazio se tutor_id)"),
      pet_nome: str("Nome do pet"),
      especie: { type: "string", enum: ["cachorro", "gato", "outro"] },
      porte: { type: "string", enum: ["pequeno", "medio", "grande", ""], description: "Vazio se não souber" },
    },
    ["pet_nome", "especie"]
  ),
  ferramenta(
    "propor_etapa",
    "Monta a mudança de etapa de um atendimento de HOJE (chegou, banho, secagem, pronto, entregue) para o usuário confirmar.",
    {
      agendamento_id: str("id do agendamento de hoje"),
      etapa: { type: "string", enum: ["chegou", "banho", "secagem", "pronto", "entregue"] },
      avisar_tutor: { type: "boolean", description: "Em 'pronto', avisa o tutor no WhatsApp (padrão true)" },
    },
    ["agendamento_id", "etapa"]
  ),
];

/** Esquemas no formato da API (strict: todo campo vai, vazio quando não se aplica). */
export function definicoesParaModelo(acesso: Acesso) {
  const agenda = pode(acesso, "agenda");
  const clientes = pode(acesso, "clientes");
  return DEFINICOES.filter((d) => {
    const n = d.function.name;
    if (n === "propor_cadastro") return agenda || clientes;
    if (n === "buscar_pet" || n === "buscar_cliente") return agenda || clientes;
    return agenda;
  }).map(({ type, function: f }) => ({ type, function: f }));
}

// ---------- Execução ----------

export type ResultadoFerramenta = { conteudo: unknown; proposta?: Proposta };

const UUID = /^[0-9a-f-]{36}$/i;
const vazio = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function carregarServico(ctx: Contexto, servicoId: string) {
  const { data } = await ctx.supabase
    .from("servicos")
    .select("id, nome, duracao_min, preco_centavos, preco_pequeno_centavos, preco_medio_centavos, preco_grande_centavos, ativo")
    .eq("id", servicoId)
    .maybeSingle();
  return data && data.ativo ? data : null;
}

async function carregarPet(ctx: Contexto, petId: string) {
  const { data } = await ctx.supabase
    .from("pets")
    .select("id, nome, porte, ativo, tutores(id, nome)")
    .eq("id", petId)
    .maybeSingle();
  if (!data || !data.ativo) return null;
  return { ...data, tutor: um(data.tutores as Um<{ id: string; nome: string }>) };
}

/** Atendimentos ativos de um dia (para lotação), sem o próprio agendamento. */
async function ocupadosDoDia(ctx: Contexto, dataISO: string, ignorarId?: string) {
  const dia = DateTime.fromISO(dataISO, { zone: ZONE }).startOf("day");
  const { data } = await ctx.supabase
    .from("agendamentos")
    .select("id, inicio, fim")
    .gte("inicio", dia.toUTC().toISO()!)
    .lt("inicio", dia.plus({ days: 1 }).toUTC().toISO()!)
    .not("status", "in", "(cancelado,faltou)");
  return (data ?? []).filter((o) => o.id !== ignorarId);
}

function lerDataHora(data: string, hora: string): DateTime | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{1,2}:\d{2}$/.test(hora)) return null;
  const dt = DateTime.fromISO(`${data}T${hora.padStart(5, "0")}`, { zone: ZONE });
  return dt.isValid ? dt : null;
}

/** Confere se o horário serve; devolve o motivo quando não serve. */
async function conferirHorario(ctx: Contexto, inicio: DateTime, duracaoMin: number, ignorarId?: string): Promise<string | null> {
  const dataISO = inicio.toISODate()!;
  if (inicio < DateTime.now().setZone(ZONE).minus({ minutes: 5 })) return "Esse horário já passou.";
  if (!diaAberto(dataISO, ctx.horario)) {
    const feriado = nomeFeriado(dataISO);
    return feriado ? `Dia ${inicio.toFormat("dd/LL")} é feriado (${feriado}).` : `O petshop não abre em ${inicio.setLocale("pt-BR").toFormat("cccc dd/LL")}.`;
  }
  const ocupados = await ocupadosDoDia(ctx, dataISO, ignorarId);
  if (!horarioCabe(inicio, duracaoMin, ocupados, ctx.horario.capacidade)) return "Esse horário está lotado.";
  const livres = calcularHorariosLivres({ dataISO, duracaoMin, ocupados, horario: ctx.horario, antecedenciaMin: 0, stepMin: 5 });
  if (!livres.some((l) => l.toMillis() === inicio.toMillis())) return "Esse horário fica fora do expediente (ou na pausa).";
  return null;
}

async function sugestoes(ctx: Contexto, dataISO: string, duracaoMin: number, ignorarId?: string): Promise<string[]> {
  const ocupados = await ocupadosDoDia(ctx, dataISO, ignorarId);
  return calcularHorariosLivres({ dataISO, duracaoMin, ocupados, horario: ctx.horario })
    .slice(0, 8)
    .map((d) => d.toFormat("HH:mm"));
}

export async function executarFerramenta(nome: string, args: Record<string, unknown>, ctx: Contexto): Promise<ResultadoFerramenta> {
  const s = ctx.supabase;

  switch (nome) {
    case "buscar_pet": {
      const nomePet = vazio(args.nome_pet);
      const nomeTutor = vazio(args.nome_tutor);
      if (!nomePet && !nomeTutor) return { conteudo: { erro: "Informe o nome do pet ou do tutor." } };
      const { data } = await s
        .from("pets")
        .select("id, nome, especie, raca, porte, tutores!inner(id, nome, telefone, ativo), assinaturas(status, planos(nome))")
        .eq("ativo", true)
        .limit(3000);
      const lista = (data ?? [])
        .map((p) => ({ p, t: um(p.tutores as Um<{ id: string; nome: string; telefone: string; ativo: boolean }>) }))
        .filter(({ p, t }) => t?.ativo && (!nomePet || bate(p.nome, nomePet)) && (!nomeTutor || bate(t?.nome ?? "", nomeTutor)))
        .slice(0, 10)
        .map(({ p, t }) => ({
          pet_id: p.id,
          pet: p.nome,
          especie: p.especie,
          raca: p.raca,
          porte: p.porte,
          tutor: t?.nome,
          tutor_id: t?.id,
          telefone_final: t?.telefone?.slice(-4),
          plano:
            ((p.assinaturas as { status: string; planos: Um<{ nome: string }> }[]) ?? [])
              .filter((a) => a.status === "ativa")
              .map((a) => um(a.planos)?.nome)
              .filter(Boolean)
              .join(", ") || null,
        }));
      return { conteudo: lista.length ? lista : { nenhum: "Nenhum pet encontrado com esses nomes." } };
    }

    case "buscar_cliente": {
      const texto = vazio(args.texto);
      const digitos = texto.replace(/\D/g, "");
      const { data } = await s.from("tutores").select("id, nome, telefone, pets(nome, ativo)").eq("ativo", true).limit(3000);
      const lista = (data ?? [])
        .filter((t) => (digitos.length >= 4 ? t.telefone?.includes(digitos) : bate(t.nome, texto)))
        .slice(0, 10)
        .map((t) => ({
          tutor_id: t.id,
          nome: t.nome,
          telefone_final: t.telefone?.slice(-4),
          pets: ((t.pets as { nome: string; ativo: boolean }[]) ?? []).filter((p) => p.ativo).map((p) => p.nome),
        }));
      return { conteudo: lista.length ? lista : { nenhum: "Nenhum cliente encontrado." } };
    }

    case "listar_servicos": {
      const { data } = await s
        .from("servicos")
        .select("id, nome, duracao_min, preco_centavos, preco_pequeno_centavos, preco_medio_centavos, preco_grande_centavos")
        .eq("ativo", true)
        .order("nome");
      return {
        conteudo: (data ?? []).map((v) => ({
          servico_id: v.id,
          nome: v.nome,
          duracao_min: v.duracao_min,
          preco: formatCentavos(v.preco_centavos),
          preco_por_porte: {
            pequeno: formatCentavos(precoParaPorte(v, "pequeno")),
            medio: formatCentavos(precoParaPorte(v, "medio")),
            grande: formatCentavos(precoParaPorte(v, "grande")),
          },
        })),
      };
    }

    case "ver_agenda": {
      const ini = DateTime.fromISO(vazio(args.data_inicio), { zone: ZONE });
      const fim = DateTime.fromISO(vazio(args.data_fim) || vazio(args.data_inicio), { zone: ZONE });
      if (!ini.isValid || !fim.isValid) return { conteudo: { erro: "Datas inválidas (use yyyy-mm-dd)." } };
      if (fim.diff(ini, "days").days > 31) return { conteudo: { erro: "Peça no máximo 31 dias de cada vez." } };
      let q = s
        .from("agendamentos")
        .select("id, inicio, fim, status, etapa, origem_plano, observacoes, pets(id, nome, tutores(nome)), servicos(nome)")
        .gte("inicio", ini.startOf("day").toUTC().toISO()!)
        .lt("inicio", fim.plus({ days: 1 }).startOf("day").toUTC().toISO()!)
        .order("inicio")
        .limit(200);
      const petId = vazio(args.pet_id);
      if (UUID.test(petId)) q = q.eq("pet_id", petId);
      const { data } = await q;
      return {
        conteudo: (data ?? []).map((a) => {
          const pet = um(a.pets as Um<{ id: string; nome: string; tutores: Um<{ nome: string }> }>);
          return {
            agendamento_id: a.id,
            quando: fmt(a.inicio),
            pet: pet?.nome,
            pet_id: pet?.id,
            tutor: um(pet?.tutores)?.nome,
            servico: um(a.servicos as Um<{ nome: string }>)?.nome,
            status: a.status,
            etapa: a.etapa,
            plano: a.origem_plano,
            observacoes: a.observacoes,
          };
        }),
      };
    }

    case "horarios_livres": {
      const data = vazio(args.data);
      const servico = await carregarServico(ctx, vazio(args.servico_id));
      if (!servico) return { conteudo: { erro: "Serviço não encontrado. Use listar_servicos." } };
      if (!DateTime.fromISO(data, { zone: ZONE }).isValid) return { conteudo: { erro: "Data inválida." } };
      if (!diaAberto(data, ctx.horario)) return { conteudo: { fechado: `O petshop não abre em ${data}.` } };
      const livres = await sugestoes(ctx, data, servico.duracao_min);
      return { conteudo: { data, servico: servico.nome, duracao_min: servico.duracao_min, livres } };
    }

    case "historico_pet": {
      const pet = await carregarPet(ctx, vazio(args.pet_id));
      if (!pet) return { conteudo: { erro: "Pet não encontrado." } };
      const agora = new Date().toISOString();
      const [{ data: passados }, { data: futuros }, { data: assinaturas }] = await Promise.all([
        s.from("agendamentos").select("inicio, status, servicos(nome)").eq("pet_id", pet.id).lt("inicio", agora).neq("status", "cancelado").order("inicio", { ascending: false }).limit(5),
        s.from("agendamentos").select("id, inicio, status, servicos(nome)").eq("pet_id", pet.id).gte("inicio", agora).neq("status", "cancelado").order("inicio").limit(5),
        s.from("assinaturas").select("status, planos(nome)").eq("pet_id", pet.id).eq("status", "ativa"),
      ]);
      return {
        conteudo: {
          pet: pet.nome,
          tutor: pet.tutor?.nome,
          plano: (assinaturas ?? []).map((a) => um(a.planos as Um<{ nome: string }>)?.nome).filter(Boolean),
          ultimos: (passados ?? []).map((a) => ({ quando: fmt(a.inicio), servico: um(a.servicos as Um<{ nome: string }>)?.nome, status: a.status })),
          proximos: (futuros ?? []).map((a) => ({ agendamento_id: a.id, quando: fmt(a.inicio), servico: um(a.servicos as Um<{ nome: string }>)?.nome })),
        },
      };
    }

    case "propor_agendamento": {
      const pet = await carregarPet(ctx, vazio(args.pet_id));
      if (!pet) return { conteudo: { erro: "Pet não encontrado. Use buscar_pet." } };
      const servico = await carregarServico(ctx, vazio(args.servico_id));
      if (!servico) return { conteudo: { erro: "Serviço não encontrado. Use listar_servicos." } };
      const inicio = lerDataHora(vazio(args.data), vazio(args.hora));
      if (!inicio) return { conteudo: { erro: "Data ou hora inválida." } };
      const problema = await conferirHorario(ctx, inicio, servico.duracao_min);
      if (problema) {
        return { conteudo: { erro: problema, horarios_livres_no_dia: diaAberto(inicio.toISODate()!, ctx.horario) ? await sugestoes(ctx, inicio.toISODate()!, servico.duracao_min) : [] } };
      }
      // Crédito do plano no mês do atendimento.
      const { data: creditos } = await s.rpc("creditos_do_pet", {
        p_pet_id: pet.id,
        p_competencia: inicio.startOf("month").toISODate(),
      });
      const credito = ((creditos ?? []) as { servico_id: string; plano_nome: string; saldo: number }[]).find((c) => c.servico_id === servico.id);
      const usarPlano = !!credito && credito.saldo > 0;
      const proposta: Proposta = {
        tipo: "agendar",
        petId: pet.id,
        petNome: pet.nome,
        tutorNome: pet.tutor?.nome ?? "",
        servicoId: servico.id,
        servicoNome: servico.nome,
        inicioISO: inicio.toISO()!,
        duracaoMin: servico.duracao_min,
        usarPlano,
        planoNome: credito?.plano_nome ?? null,
        valorCentavos: usarPlano ? 0 : precoParaPorte(servico, pet.porte),
        observacoes: vazio(args.observacoes).slice(0, 500),
        avisarTutor: ctx.whatsappConectado && args.avisar_tutor !== false,
      };
      return { conteudo: { ok: "Proposta pronta para o usuário confirmar." }, proposta };
    }

    case "propor_remarcacao":
    case "propor_cancelamento":
    case "propor_etapa": {
      const id = vazio(args.agendamento_id);
      if (!UUID.test(id)) return { conteudo: { erro: "agendamento_id inválido. Use ver_agenda." } };
      const { data: ag } = await s
        .from("agendamentos")
        .select("id, inicio, fim, status, etapa, pets(nome), servicos(nome, duracao_min)")
        .eq("id", id)
        .maybeSingle();
      if (!ag) return { conteudo: { erro: "Agendamento não encontrado." } };
      if (ag.status === "cancelado") return { conteudo: { erro: "Esse agendamento já está cancelado." } };
      const petNome = um(ag.pets as Um<{ nome: string }>)?.nome ?? "pet";
      const serv = um(ag.servicos as Um<{ nome: string; duracao_min: number }>);

      if (nome === "propor_cancelamento") {
        if (ag.status === "concluido") return { conteudo: { erro: "Atendimento já concluído não se cancela." } };
        return {
          conteudo: { ok: "Proposta pronta." },
          proposta: { tipo: "cancelar", agendamentoId: ag.id, petNome, servicoNome: serv?.nome ?? "", inicioISO: ag.inicio },
        };
      }

      if (nome === "propor_remarcacao") {
        if (ag.status === "concluido" || ag.status === "faltou") return { conteudo: { erro: "Só dá para remarcar atendimento em aberto." } };
        const novo = lerDataHora(vazio(args.data), vazio(args.hora));
        if (!novo) return { conteudo: { erro: "Data ou hora inválida." } };
        const duracao = Math.round(DateTime.fromISO(ag.fim).diff(DateTime.fromISO(ag.inicio), "minutes").minutes) || serv?.duracao_min || 60;
        const problema = await conferirHorario(ctx, novo, duracao, ag.id);
        if (problema) return { conteudo: { erro: problema, horarios_livres_no_dia: await sugestoes(ctx, novo.toISODate()!, duracao, ag.id) } };
        return {
          conteudo: { ok: "Proposta pronta." },
          proposta: { tipo: "remarcar", agendamentoId: ag.id, petNome, servicoNome: serv?.nome ?? "", deISO: ag.inicio, paraISO: novo.toISO()! },
        };
      }

      // propor_etapa
      const etapa = vazio(args.etapa) as Etapa;
      if (!["chegou", "banho", "secagem", "pronto", "entregue"].includes(etapa)) return { conteudo: { erro: "Etapa inválida." } };
      if (!DateTime.fromISO(ag.inicio).setZone(ZONE).hasSame(DateTime.now().setZone(ZONE), "day")) {
        return { conteudo: { erro: "Etapas são só para atendimentos de hoje." } };
      }
      return {
        conteudo: { ok: "Proposta pronta." },
        proposta: { tipo: "etapa", agendamentoId: ag.id, petNome, etapa, avisarTutor: etapa === "pronto" && ctx.whatsappConectado && args.avisar_tutor !== false },
      };
    }

    case "propor_cadastro": {
      const petNome = vazio(args.pet_nome);
      if (!petNome) return { conteudo: { erro: "Falta o nome do pet." } };
      const especie = (["cachorro", "gato", "outro"].includes(vazio(args.especie)) ? vazio(args.especie) : "cachorro") as "cachorro" | "gato" | "outro";
      const porte = (["pequeno", "medio", "grande"].includes(vazio(args.porte)) ? vazio(args.porte) : "") as "pequeno" | "medio" | "grande" | "";
      const tutorId = vazio(args.tutor_id);
      if (UUID.test(tutorId)) {
        const { data: t } = await s.from("tutores").select("id, nome").eq("id", tutorId).maybeSingle();
        if (!t) return { conteudo: { erro: "Cliente não encontrado." } };
        return {
          conteudo: { ok: "Proposta pronta." },
          proposta: { tipo: "cadastrar", tutorId: t.id, tutorNome: t.nome, tutorTelefone: "", petNome, especie, porte },
        };
      }
      const tutorNome = vazio(args.tutor_nome);
      const telefone = normalizePhoneBR(vazio(args.tutor_telefone));
      if (tutorNome.length < 2) return { conteudo: { erro: "Falta o nome do cliente." } };
      if (!telefone) return { conteudo: { erro: "Falta o WhatsApp do cliente com DDD (ou ele é inválido)." } };
      const { data: existente } = await s.from("tutores").select("id, nome").eq("telefone", telefone).eq("ativo", true).maybeSingle();
      if (existente) return { conteudo: { erro: `Já existe cliente com esse WhatsApp: ${existente.nome} (tutor_id ${existente.id}). Use o tutor_id.` } };
      return {
        conteudo: { ok: "Proposta pronta." },
        proposta: { tipo: "cadastrar", tutorId: null, tutorNome, tutorTelefone: telefone, petNome, especie, porte },
      };
    }
  }
  return { conteudo: { erro: `Ferramenta desconhecida: ${nome}` } };
}

/** Monta o contexto do usuário logado (horário do petshop e WhatsApp). */
export async function montarContexto(supabase: SupabaseClient, acesso: Acesso): Promise<Contexto> {
  const { data: petshop } = await supabase
    .from("petshops")
    .select("horario_abertura, horario_fechamento, dias_funcionamento, horario_semana, capacidade_por_horario, whatsapp_status")
    .single();
  return { supabase, acesso, horario: horarioDoPetshop(petshop), whatsappConectado: petshop?.whatsapp_status === "conectado" };
}
