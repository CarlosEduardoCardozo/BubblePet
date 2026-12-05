/** Áreas do painel que o dono libera por usuário da equipe. */
export type Modulo =
  | "agenda"
  | "motorista"
  | "clientes"
  | "planos"
  | "servicos"
  | "estoque"
  | "vendas"
  | "financeiro"
  | "configuracoes";

export const MODULOS: { valor: Modulo; label: string; descricao: string; href: string }[] = [
  { valor: "agenda", label: "Agenda", descricao: "Marcar, remarcar e concluir atendimentos", href: "/agenda" },
  { valor: "motorista", label: "Leva e traz (beta)", descricao: "Tela do motorista: buscar e entregar os pets do dia", href: "/motorista" },
  { valor: "clientes", label: "Clientes e pets", descricao: "Cadastro de clientes, pets e plano do pet", href: "/tutores-pets" },
  { valor: "planos", label: "Planos", descricao: "Criar e editar planos", href: "/planos" },
  { valor: "servicos", label: "Serviços", descricao: "Serviços e preços", href: "/servicos" },
  { valor: "estoque", label: "Estoque", descricao: "Produtos, entradas e saídas (com cadastro pela foto)", href: "/estoque" },
  { valor: "vendas", label: "Vendas", descricao: "Vender produtos no balcão e emitir o cupom fiscal", href: "/vendas" },
  { valor: "financeiro", label: "Financeiro", descricao: "Fechamentos, extratos e valores", href: "/financeiro" },
  { valor: "configuracoes", label: "Configurações", descricao: "Dados do petshop, WhatsApp e mensagens", href: "/configuracoes" },
];

export const TODOS_MODULOS = MODULOS.map((m) => m.valor);

export const PERFIS_PRONTOS: { nome: string; modulos: Modulo[] }[] = [
  { nome: "Recepção", modulos: ["agenda", "clientes", "vendas"] },
  { nome: "Motorista", modulos: ["motorista"] },
  { nome: "Gerente", modulos: ["agenda", "clientes", "planos", "servicos", "estoque", "financeiro"] },
  { nome: "Acesso total", modulos: TODOS_MODULOS },
];

/** Módulo que protege uma rota do painel (null = liberada pra todos). */
/** Telas que não são um módulo próprio, mas ficam com o acesso de um. */
const ROTAS_DE_MODULO: { href: string; modulo: Modulo }[] = [
  { href: "/oportunidades", modulo: "clientes" },
  { href: "/fidelidade", modulo: "clientes" },
  { href: "/hoje", modulo: "agenda" },
  { href: "/relatorios", modulo: "financeiro" },
  { href: "/caixa", modulo: "financeiro" },
  { href: "/fiscal", modulo: "financeiro" },
];

export function moduloDaRota(pathname: string): Modulo | null {
  const extra = ROTAS_DE_MODULO.find((r) => pathname === r.href || pathname.startsWith(`${r.href}/`));
  if (extra) return extra.modulo;
  return MODULOS.find((m) => pathname === m.href || pathname.startsWith(`${m.href}/`))?.valor ?? null;
}

export function lerModulos(raw: unknown): Modulo[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((m): m is Modulo => TODOS_MODULOS.includes(m as Modulo));
}
