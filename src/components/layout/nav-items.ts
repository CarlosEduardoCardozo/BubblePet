import {
  LayoutDashboard,
  CalendarDays,
  Users,
  Wallet,
  Scissors,
  Landmark,
  Banknote,
  Settings,
  ShieldCheck,
  ClipboardList,
  Gift,
  Package,
  TrendingUp,
  UserCog,
  BarChart3,
  CircleHelp,
  ShoppingBag,
  Receipt,
  QrCode,
  Truck,
  Tag,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Modulo } from "@/lib/permissoes";

/** O que o usuário logado pode ver no menu. */
export type MenuAcesso = { admin: boolean; dono: boolean; modulos: Modulo[]; fiscal: boolean };

export type NavItem = {
  href: string;
  label: string;
  /** Usado quando o item aparece sozinho (atalho, rodapé ou área com uma tela só). */
  icon: LucideIcon;
  /** Só o dono do petshop cadastra a equipe e define as permissões. */
  somenteDono?: boolean;
  /** Só aparece pra quem está em ADMIN_EMAILS (dono do BubblePet). */
  somenteAdmin?: boolean;
  /** Só aparece com o módulo fiscal liberado pelo admin. */
  somenteFiscal?: boolean;
};

/** Área por assunto: um ícone no trilho; abre e fecha mostrando as telas, sem ícone. */
export type NavArea = { titulo: string; icon: LucideIcon; itens: NavItem[] };

/** Dia a dia: sempre visível no topo. */
export const NAV_ATALHOS: NavItem[] = [
  { href: "/dashboard", label: "Início", icon: LayoutDashboard },
  { href: "/hoje", label: "Hoje", icon: ClipboardList },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
  { href: "/vendas", label: "Vendas", icon: ShoppingBag },
  { href: "/motorista", label: "Leva e traz", icon: Truck },
];

export const NAV_AREAS: NavArea[] = [
  {
    titulo: "Clientes",
    icon: Users,
    itens: [
      { href: "/tutores-pets", label: "Clientes e pets", icon: Users },
      { href: "/fidelidade", label: "Fidelidade", icon: Gift },
      { href: "/oportunidades", label: "Oportunidades", icon: TrendingUp },
    ],
  },
  {
    titulo: "Financeiro",
    icon: Landmark,
    itens: [
      { href: "/caixa", label: "Caixa", icon: Banknote },
      { href: "/financeiro", label: "Visão geral", icon: Landmark },
      { href: "/financeiro/cobrancas", label: "Cobranças online", icon: QrCode },
      { href: "/fiscal", label: "Notas fiscais", icon: Receipt, somenteFiscal: true },
      { href: "/relatorios", label: "Relatórios", icon: BarChart3 },
    ],
  },
  {
    titulo: "Catálogo",
    icon: Tag,
    itens: [
      { href: "/servicos", label: "Serviços", icon: Scissors },
      { href: "/planos", label: "Planos", icon: Wallet },
      { href: "/estoque", label: "Produtos e estoque", icon: Package },
    ],
  },
];

/** Rodapé fixo, longe do uso diário. */
export const NAV_RODAPE: NavItem[] = [
  { href: "/configuracoes", label: "Configurações", icon: Settings },
  { href: "/equipe", label: "Equipe", icon: UserCog, somenteDono: true },
  { href: "/tutoriais", label: "Ajuda e tutoriais", icon: CircleHelp },
  { href: "/admin", label: "Admin", icon: ShieldCheck, somenteAdmin: true },
];
