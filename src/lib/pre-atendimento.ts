import { z } from "zod";

/** Ficha de pré-atendimento: opções e validação usadas no formulário e no servidor. */

export const VALIDADE_DIAS = 7;
export const MAX_PETS_FICHA = 5;

export const ESPECIES = [
  { value: "cachorro", label: "Cachorro" },
  { value: "gato", label: "Gato" },
  { value: "outro", label: "Outro" },
] as const;

export const PORTES = [
  { value: "pequeno", label: "Pequeno (até 10 kg)" },
  { value: "medio", label: "Médio (10 a 25 kg)" },
  { value: "grande", label: "Grande (mais de 25 kg)" },
] as const;

export const SEXOS = [
  { value: "macho", label: "Macho" },
  { value: "femea", label: "Fêmea" },
] as const;

export const SIM_NAO = [
  { value: "sim", label: "Sim" },
  { value: "nao", label: "Não" },
  { value: "nao_sei", label: "Não sei" },
] as const;

export const TEMPERAMENTOS = [
  { value: "calmo", label: "Calmo" },
  { value: "agitado", label: "Agitado" },
  { value: "medroso", label: "Medroso" },
  { value: "bravo", label: "Pode morder / bravo" },
] as const;

export const COMO_CONHECEU = [
  { value: "indicacao", label: "Indicação de amigo" },
  { value: "instagram", label: "Instagram" },
  { value: "google", label: "Google" },
  { value: "passando", label: "Passei em frente" },
  { value: "outro", label: "Outro" },
] as const;

type Opcao = { readonly value: string; readonly label: string };
export function rotulo(opcoes: readonly Opcao[], valor: string | null | undefined): string | null {
  if (!valor) return null;
  return opcoes.find((o) => o.value === valor)?.label ?? null;
}

const texto = (max: number, msg: string) => z.string().trim().max(max, msg);
const opcional = <T extends readonly [string, ...string[]]>(valores: T) => z.enum([...valores, ""] as [string, ...string[]]);

export const petSchema = z.object({
  nome: z.string().trim().min(1, "Informe o nome do pet.").max(60, "Nome do pet muito longo."),
  especie: z.enum(["cachorro", "gato", "outro"]),
  raca: texto(60, "Raça muito longa."),
  porte: opcional(["pequeno", "medio", "grande"]),
  sexo: opcional(["macho", "femea"]),
  nascimento: z
    .string()
    .trim()
    .refine((v) => v === "" || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && Date.parse(v) <= Date.now()), "Data de nascimento inválida."),
  castrado: opcional(["sim", "nao", "nao_sei"]),
  vacinas: opcional(["sim", "nao", "nao_sei"]),
  temperamento: opcional(["calmo", "agitado", "medroso", "bravo"]),
  saude: texto(400, "Use até 400 letras em saúde e alergias."),
});

export const fichaSchema = z.object({
  tutor: z.object({
    nome: z.string().trim().min(2, "Informe seu nome completo.").max(80, "Nome muito longo."),
    telefone: z.string().trim().min(1, "Informe seu WhatsApp."),
    email: texto(120, "E-mail muito longo.").refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "E-mail inválido."),
    cpf: texto(20, "CPF inválido.").refine((v) => v === "" || v.replace(/\D/g, "").length === 11, "CPF inválido."),
    endereco: texto(200, "Endereço muito longo."),
    bairro: texto(80, "Bairro muito longo."),
    cidade: texto(80, "Cidade muito longa."),
    complemento: texto(80, "Complemento muito longo."),
    referencia: texto(200, "Ponto de referência muito longo."),
  }),
  pets: z.array(petSchema).min(1, "Cadastre pelo menos um pet.").max(MAX_PETS_FICHA, `Até ${MAX_PETS_FICHA} pets por ficha.`),
  como_conheceu: opcional(["indicacao", "instagram", "google", "passando", "outro"]),
  autoriza_fotos: z.boolean(),
  observacoes: texto(500, "Use até 500 letras nas observações."),
});

export type FichaPet = z.infer<typeof petSchema>;
export type Ficha = z.infer<typeof fichaSchema>;

/** Resumo do pré-atendimento que vai para as observações do pet. */
export function observacoesDoPet(pet: FichaPet, ficha: Pick<Ficha, "autoriza_fotos">): string {
  const linhas = ["Pré-atendimento:"];
  const sexo = rotulo(SEXOS, pet.sexo);
  if (sexo) linhas.push(`Sexo: ${sexo}`);
  const castrado = rotulo(SIM_NAO, pet.castrado);
  if (castrado) linhas.push(`Castrado: ${castrado}`);
  const vacinas = rotulo(SIM_NAO, pet.vacinas);
  if (vacinas) linhas.push(`Vacinas em dia: ${vacinas}`);
  const temperamento = rotulo(TEMPERAMENTOS, pet.temperamento);
  if (temperamento) linhas.push(`Temperamento: ${temperamento}`);
  if (pet.saude) linhas.push(`Saúde/alergias: ${pet.saude}`);
  linhas.push(`Autoriza fotos nas redes: ${ficha.autoriza_fotos ? "Sim" : "Não"}`);
  return linhas.join("\n");
}
