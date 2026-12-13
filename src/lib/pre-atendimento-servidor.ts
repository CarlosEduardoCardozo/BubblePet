import "server-only";

import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizePhoneBR } from "@/lib/phone";
import { COMO_CONHECEU, rotulo, observacoesDoPet, type Ficha } from "@/lib/pre-atendimento";

export const ORIGEM_PRE_ATENDIMENTO = "Cadastrado pelo pré-atendimento";

export function novoTokenFicha(): string {
  return randomBytes(18).toString("base64url");
}

/** Formato do token: evita ir ao banco com qualquer lixo da URL. */
function tokenValido(token: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(token);
}

export type FichaPublica =
  | { estado: "aberta"; id: string; petshopId: string; petshopNome: string; nomeCliente: string | null; telefone: string | null }
  | { estado: "respondida" | "vencida" | "inexistente"; petshopNome: string | null };

/** Ficha pelo token do link, com o petshop que a gerou. */
export async function fichaPorToken(token: string): Promise<FichaPublica> {
  if (!tokenValido(token)) return { estado: "inexistente", petshopNome: null };
  const admin = createAdminClient();
  const { data } = await admin
    .from("pre_atendimentos")
    .select("id, petshop_id, nome_cliente, telefone, status, expira_em, petshops!inner(nome, status)")
    .eq("token", token)
    .maybeSingle();
  if (!data) return { estado: "inexistente", petshopNome: null };

  const petshop = (Array.isArray(data.petshops) ? data.petshops[0] : data.petshops) as { nome: string; status: string } | null;
  // Conta congelada: o link sai do ar junto, como o link de agendamento.
  if (!petshop || petshop.status !== "ativo") return { estado: "inexistente", petshopNome: null };
  if (data.status === "respondido") return { estado: "respondida", petshopNome: petshop.nome };
  if (data.status !== "pendente" || new Date(data.expira_em).getTime() < Date.now()) {
    return { estado: "vencida", petshopNome: petshop.nome };
  }
  return {
    estado: "aberta",
    id: data.id,
    petshopId: data.petshop_id,
    petshopNome: petshop.nome,
    nomeCliente: data.nome_cliente,
    telefone: data.telefone,
  };
}

type Resultado = { ok: true; petsCriados: number } | { ok: false; erro: string };

const vazio = (v: string) => (v ? v : null);

/**
 * Grava a resposta: cria o tutor (ou completa o cadastro existente com o mesmo
 * telefone) e os pets no petshop dono da ficha. A ficha é "travada" antes de
 * criar qualquer coisa, então dois envios ao mesmo tempo não duplicam nada.
 */
export async function responderFicha(token: string, ficha: Ficha): Promise<Resultado> {
  const aberta = await fichaPorToken(token);
  if (aberta.estado === "respondida") return { ok: false, erro: "Esta ficha já foi enviada. Obrigado!" };
  if (aberta.estado !== "aberta") return { ok: false, erro: "Este link não está mais disponível. Peça um novo ao petshop." };

  const telefone = normalizePhoneBR(ficha.tutor.telefone);
  if (!telefone) return { ok: false, erro: "WhatsApp inválido. Use DDD + número, ex: (47) 99999-9999." };

  const admin = createAdminClient();
  const petshopId = aberta.petshopId;

  // Trava: só uma resposta passa daqui.
  const { data: travada } = await admin
    .from("pre_atendimentos")
    .update({ status: "respondido", respondido_em: new Date().toISOString() })
    .eq("id", aberta.id)
    .eq("status", "pendente")
    .select("id")
    .maybeSingle();
  if (!travada) return { ok: false, erro: "Esta ficha já foi enviada. Obrigado!" };

  const destravar = () =>
    admin.from("pre_atendimentos").update({ status: "pendente", respondido_em: null }).eq("id", aberta.id);

  const t = ficha.tutor;
  const comoConheceu = rotulo(COMO_CONHECEU, ficha.como_conheceu);
  const notasTutor = [
    ORIGEM_PRE_ATENDIMENTO,
    comoConheceu ? `Conheceu por: ${comoConheceu}` : null,
    ficha.observacoes ? `Observações: ${ficha.observacoes}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  // Tutor: reaproveita o cadastro do mesmo telefone, sem apagar o que o petshop já tem.
  const { data: existente } = await admin
    .from("tutores")
    .select("id, email, cpf, endereco, bairro, cidade, complemento, referencia, observacoes")
    .eq("petshop_id", petshopId)
    .eq("telefone", telefone)
    .eq("ativo", true)
    .limit(1)
    .maybeSingle();

  let tutorId: string;
  const tutorNovo = !existente;
  if (existente) {
    tutorId = existente.id;
    const completar: Record<string, string> = {};
    for (const campo of ["email", "cpf", "endereco", "bairro", "cidade", "complemento", "referencia"] as const) {
      if (!existente[campo] && t[campo]) completar[campo] = t[campo];
    }
    completar.observacoes = existente.observacoes ? `${existente.observacoes}\n\n${notasTutor}` : notasTutor;
    const { error } = await admin.from("tutores").update(completar).eq("id", tutorId).eq("petshop_id", petshopId);
    if (error) {
      await destravar();
      return { ok: false, erro: "Não foi possível salvar seus dados. Tente de novo." };
    }
  } else {
    const { data, error } = await admin
      .from("tutores")
      .insert({
        petshop_id: petshopId,
        nome: t.nome,
        telefone,
        email: vazio(t.email),
        cpf: vazio(t.cpf.replace(/\D/g, "")),
        endereco: vazio(t.endereco),
        bairro: vazio(t.bairro),
        cidade: vazio(t.cidade),
        complemento: vazio(t.complemento),
        referencia: vazio(t.referencia),
        observacoes: notasTutor,
      })
      .select("id")
      .single();
    if (error || !data) {
      await destravar();
      return { ok: false, erro: "Não foi possível salvar seus dados. Tente de novo." };
    }
    tutorId = data.id;
  }

  // Pets: o mesmo nome no mesmo tutor é o mesmo pet (completa em vez de duplicar).
  const { data: petsAtuais } = await admin
    .from("pets")
    .select("id, nome, raca, porte, nascimento, observacoes")
    .eq("petshop_id", petshopId)
    .eq("tutor_id", tutorId)
    .eq("ativo", true);
  const porNome = new Map((petsAtuais ?? []).map((p) => [p.nome.trim().toLowerCase(), p]));

  const criados: string[] = [];
  let falhou = false;
  for (const pet of ficha.pets) {
    const obs = observacoesDoPet(pet, ficha);
    const atual = porNome.get(pet.nome.trim().toLowerCase());
    if (atual) {
      const { error } = await admin
        .from("pets")
        .update({
          raca: atual.raca ?? vazio(pet.raca),
          porte: atual.porte ?? vazio(pet.porte),
          nascimento: atual.nascimento ?? vazio(pet.nascimento),
          observacoes: atual.observacoes ? `${atual.observacoes}\n\n${obs}` : obs,
        })
        .eq("id", atual.id)
        .eq("petshop_id", petshopId);
      if (error) falhou = true;
      continue;
    }
    const { data, error } = await admin
      .from("pets")
      .insert({
        petshop_id: petshopId,
        tutor_id: tutorId,
        nome: pet.nome,
        especie: pet.especie,
        raca: vazio(pet.raca),
        porte: vazio(pet.porte),
        nascimento: vazio(pet.nascimento),
        observacoes: obs,
      })
      .select("id")
      .single();
    if (error || !data) {
      falhou = true;
      break;
    }
    criados.push(data.id);
  }

  if (falhou) {
    // Desfaz o que foi criado agora para o cliente poder enviar de novo.
    if (criados.length) await admin.from("pets").delete().in("id", criados);
    if (tutorNovo) await admin.from("tutores").delete().eq("id", tutorId);
    await destravar();
    return { ok: false, erro: "Não foi possível salvar os pets. Tente de novo." };
  }

  await admin
    .from("pre_atendimentos")
    .update({ respostas: { ...ficha, tutor: { ...t, telefone } }, tutor_id: tutorId, tutor_novo: tutorNovo })
    .eq("id", aberta.id);

  return { ok: true, petsCriados: criados.length };
}
