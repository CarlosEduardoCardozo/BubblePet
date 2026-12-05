"use server";

import { semPermissao } from "@/lib/acesso";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { normalizePhoneBR } from "@/lib/phone";
import { mensagemErroBanco } from "@/lib/db-errors";
import { lerAvisosPet, lerLevaTraz } from "@/lib/leva-traz";

type ActionResult = { error: string } | { success: true };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const tutorFields = z.object({
  nome: z.string().trim().min(2, "Nome muito curto"),
  telefone: z.string().trim().min(1, "Telefone é obrigatório"),
  email: z.string().trim(),
  cpf: z.string().trim(),
  observacoes: z.string().trim(),
  endereco: z.string().trim().max(200, "Endereço muito longo (até 200 letras)."),
  bairro: z.string().trim().max(80, "Bairro muito longo."),
  cidade: z.string().trim().max(80, "Cidade muito longa."),
  complemento: z.string().trim().max(80, "Complemento muito longo."),
  referencia: z.string().trim().max(200, "Ponto de referência muito longo."),
  leva_traz_padrao: z.string().trim(),
});

type TutorFormResult =
  | { error: string }
  | {
      data: {
        nome: string;
        telefone: string;
        email: string | null;
        cpf: string | null;
        observacoes: string | null;
        endereco?: string | null;
        bairro?: string | null;
        cidade?: string | null;
        complemento?: string | null;
        referencia?: string | null;
        leva_traz_padrao?: string | null;
        rota_id?: string | null;
      };
    };

function readTutorForm(formData: FormData): TutorFormResult {
  const parsed = tutorFields.safeParse({
    nome: formData.get("nome"),
    telefone: formData.get("telefone"),
    email: formData.get("email") ?? "",
    cpf: formData.get("cpf") ?? "",
    observacoes: formData.get("observacoes") ?? "",
    endereco: formData.get("endereco") ?? "",
    bairro: formData.get("bairro") ?? "",
    cidade: formData.get("cidade") ?? "",
    complemento: formData.get("complemento") ?? "",
    referencia: formData.get("referencia") ?? "",
    leva_traz_padrao: formData.get("leva_traz_padrao") ?? "",
  });

  if (!parsed.success) {
    const message: string = parsed.error.issues[0]?.message ?? "Dados inválidos";
    return { error: message };
  }

  if (parsed.data.email && !EMAIL_RE.test(parsed.data.email)) {
    return { error: "E-mail inválido" };
  }

  const telefone = normalizePhoneBR(parsed.data.telefone);
  if (!telefone) {
    return { error: "Telefone inválido. Use DDD + número, ex: (47) 99999-9999." };
  }

  return {
    data: {
      nome: parsed.data.nome,
      telefone,
      email: parsed.data.email || null,
      cpf: parsed.data.cpf || null,
      observacoes: parsed.data.observacoes || null,
      // O formulário só manda o endereço quando mostra os campos dele.
      ...(formData.has("endereco")
        ? {
            endereco: parsed.data.endereco || null,
            bairro: parsed.data.bairro || null,
            cidade: parsed.data.cidade || null,
            complemento: parsed.data.complemento || null,
            referencia: parsed.data.referencia || null,
            leva_traz_padrao: lerLevaTraz(parsed.data.leva_traz_padrao),
            // "auto" (ou sem o campo) = segue a rota do bairro.
            ...(formData.has("rota_id")
              ? { rota_id: /^[0-9a-f-]{36}$/i.test(String(formData.get("rota_id"))) ? String(formData.get("rota_id")) : null }
              : {}),
          }
        : {}),
    },
  };
}

const ERROS_TUTOR = {
  duplicado: "Já existe um cliente com esse telefone.",
};

export async function createTutor(formData: FormData): Promise<ActionResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const parsed = readTutorForm(formData);
  if ("error" in parsed) return { error: parsed.error };

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);

  const { error } = await supabase
    .from("tutores")
    .insert({ ...parsed.data, petshop_id: petshopId });
  if (error) return { error: mensagemErroBanco(error, ERROS_TUTOR) };

  revalidatePath("/tutores-pets");
  return { success: true };
}

export async function updateTutor(
  id: string,
  formData: FormData
): Promise<ActionResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const parsed = readTutorForm(formData);
  if ("error" in parsed) return { error: parsed.error };

  const supabase = await createClient();
  const { error } = await supabase.from("tutores").update(parsed.data).eq("id", id);
  if (error) return { error: mensagemErroBanco(error, ERROS_TUTOR) };

  revalidatePath("/tutores-pets");
  return { success: true };
}

// Soft-delete: o histórico de agendamentos e fechamentos continua íntegro.
// Delete físico estourava a FK de agendamentos na frente do usuário.
export async function deleteTutor(id: string): Promise<ActionResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  const { error } = await supabase.from("tutores").update({ ativo: false }).eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };

  // Pets do cliente saem junto das listas (e do link público).
  await supabase.from("pets").update({ ativo: false }).eq("tutor_id", id);

  revalidatePath("/tutores-pets");
  revalidatePath("/agenda");
  return { success: true };
}

const petFields = z.object({
  nome: z.string().trim().min(1, "Nome do pet é obrigatório"),
  especie: z.string().trim().min(1, "Espécie é obrigatória"),
  raca: z.string().trim(),
  porte: z.enum(["pequeno", "medio", "grande", ""]),
  nascimento: z.string().trim(),
  observacoes: z.string().trim(),
});

type PetFormResult =
  | { error: string }
  | {
      data: {
        nome: string;
        especie: string;
        raca: string | null;
        porte: string | null;
        nascimento: string | null;
        observacoes: string | null;
        avisos_leva_traz?: string[];
      };
    };

function readPetForm(formData: FormData): PetFormResult {
  const parsed = petFields.safeParse({
    nome: formData.get("nome"),
    especie: formData.get("especie") || "cachorro",
    raca: formData.get("raca") ?? "",
    porte: formData.get("porte") ?? "",
    nascimento: formData.get("nascimento") ?? "",
    observacoes: formData.get("observacoes") ?? "",
  });
  if (!parsed.success) {
    const message: string = parsed.error.issues[0]?.message ?? "Dados inválidos";
    return { error: message };
  }
  if (parsed.data.nascimento && Number.isNaN(Date.parse(parsed.data.nascimento))) {
    return { error: "Data de nascimento inválida" };
  }
  return {
    data: {
      nome: parsed.data.nome,
      especie: parsed.data.especie,
      raca: parsed.data.raca || null,
      porte: parsed.data.porte || null,
      nascimento: parsed.data.nascimento || null,
      observacoes: parsed.data.observacoes || null,
      // Caixinhas de aviso do leva e traz: só vêm quando o formulário mostra.
      ...(formData.has("avisos_leva_traz_form")
        ? { avisos_leva_traz: lerAvisosPet(formData.getAll("avisos_leva_traz")) }
        : {}),
    },
  };
}

type CreatePetResult = { error: string } | { success: true; petId: string };

export async function createPet(
  tutorId: string,
  formData: FormData
): Promise<CreatePetResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const parsed = readPetForm(formData);
  if ("error" in parsed) return { error: parsed.error };

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);

  const { data, error } = await supabase
    .from("pets")
    .insert({ petshop_id: petshopId, tutor_id: tutorId, ...parsed.data })
    .select("id")
    .single();
  if (error || !data) return { error: mensagemErroBanco(error, { fallback: "Erro ao cadastrar pet." }) };

  revalidatePath("/tutores-pets");
  revalidatePath("/agenda");
  return { success: true, petId: data.id };
}

export async function updatePet(id: string, formData: FormData): Promise<ActionResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const parsed = readPetForm(formData);
  if ("error" in parsed) return { error: parsed.error };

  const supabase = await createClient();
  const { error } = await supabase.from("pets").update(parsed.data).eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };

  revalidatePath("/tutores-pets");
  revalidatePath("/agenda");
  return { success: true };
}

export async function deletePet(id: string): Promise<ActionResult> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  const { error } = await supabase.from("pets").update({ ativo: false }).eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };

  revalidatePath("/tutores-pets");
  revalidatePath("/agenda");
  return { success: true };
}
