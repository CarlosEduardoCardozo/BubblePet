/**
 * O que o assistente propõe e o usuário confirma. Puro: vale no servidor e
 * no navegador. Nada aqui é confiável quando volta do navegador — quem
 * executa revalida tudo (as ações da agenda conferem permissão e dados).
 */

export type Etapa = "chegou" | "banho" | "secagem" | "pronto" | "entregue";

export type Proposta =
  | {
      tipo: "agendar";
      petId: string;
      petNome: string;
      tutorNome: string;
      servicoId: string;
      servicoNome: string;
      inicioISO: string;
      duracaoMin: number;
      usarPlano: boolean;
      planoNome: string | null;
      valorCentavos: number;
      observacoes: string;
      avisarTutor: boolean;
    }
  | {
      tipo: "remarcar";
      agendamentoId: string;
      petNome: string;
      servicoNome: string;
      deISO: string;
      paraISO: string;
    }
  | {
      tipo: "cancelar";
      agendamentoId: string;
      petNome: string;
      servicoNome: string;
      inicioISO: string;
    }
  | {
      tipo: "cadastrar";
      tutorId: string | null;
      tutorNome: string;
      tutorTelefone: string;
      petNome: string;
      especie: "cachorro" | "gato" | "outro";
      porte: "pequeno" | "medio" | "grande" | "";
    }
  | {
      tipo: "etapa";
      agendamentoId: string;
      petNome: string;
      etapa: Etapa;
      avisarTutor: boolean;
    };

/** Uma fala da conversa como o navegador guarda (só texto). */
export type Fala = { papel: "usuario" | "assistente"; texto: string };

export type RespostaAssistente =
  | { error: string }
  | { success: true; texto: string; proposta: Proposta | null };

export const ROTULO_ETAPA: Record<Etapa, string> = {
  chegou: "Chegou",
  banho: "No banho",
  secagem: "Secagem e tosa",
  pronto: "Pronto",
  entregue: "Entregue",
};

/** Uma linha que descreve a proposta (vai na conversa, para o modelo lembrar o que montou). */
export function resumoProposta(p: Proposta, formatar: (iso: string) => string): string {
  switch (p.tipo) {
    case "agendar":
      return `Agendar ${p.petNome} (${p.tutorNome}) · ${p.servicoNome} · ${formatar(p.inicioISO)}${p.usarPlano ? ` · plano ${p.planoNome}` : ""}`;
    case "remarcar":
      return `Remarcar ${p.petNome} · ${p.servicoNome} de ${formatar(p.deISO)} para ${formatar(p.paraISO)}`;
    case "cancelar":
      return `Cancelar ${p.petNome} · ${p.servicoNome} · ${formatar(p.inicioISO)}`;
    case "cadastrar":
      return `Cadastrar ${p.petNome} (${p.especie}) para ${p.tutorNome}${p.tutorId ? "" : " (cliente novo)"}`;
    case "etapa":
      return `${p.petNome} → ${ROTULO_ETAPA[p.etapa]}`;
  }
}
