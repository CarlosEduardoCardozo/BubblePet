import { DateTime } from "luxon";
import { formatCentavos } from "@/lib/currency";
import type { ResumoFechamento } from "@/lib/fechamento/resumo";
import type { Adicional } from "@/lib/adicionais";
import { renderizarModelo, textoDoModelo } from "@/lib/mensagens/modelos";
import { RODAPE_PADRAO } from "@/lib/avisos";

const ZONE = "America/Sao_Paulo";

function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0] ?? nome;
}

function saudacao(): string {
  const hora = DateTime.now().setZone(ZONE).hour;
  return hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";
}

function dataHora(iso: string): { data: string; hora: string; dia_semana: string } {
  const dt = DateTime.fromISO(iso).setZone(ZONE).setLocale("pt-BR");
  return {
    data: dt.toFormat("dd/LL"),
    hora: dt.toFormat("HH:mm"),
    dia_semana: dt.toFormat("cccc"),
  };
}

/** Dados comuns do petshop e do texto personalizado (petshops.modelos_mensagem). */
type Petshop = { nome: string; endereco?: string | null; modelos?: unknown };

function base(petshop: Petshop, tutorNome: string) {
  return {
    saudacao: saudacao(),
    tutor: primeiroNome(tutorNome),
    petshop: petshop.nome,
    endereco: petshop.endereco ?? "",
  };
}

export function templateTeste(petshopNome: string): string {
  return `✅ *${petshopNome}* conectado ao BubblePet!\n\nEsta é uma mensagem de teste. A partir de agora seus clientes receberão lembretes, confirmações e o fechamento do mês por aqui.`;
}

/** Fixo: o código precisa estar sempre lá, do mesmo jeito. */
export function templateOtp(petshopNome: string, codigo: string): string {
  return `Seu código para agendar em *${petshopNome}* é *${codigo}*.\n\nEle vale por 5 minutos. Se você não pediu esse código, ignore esta mensagem.`;
}

/** Linha de rodapé dos botões: funciona mesmo se o celular esconder os botões. */
export const RODAPE_BOTOES = RODAPE_PADRAO;

export function templateConfirmacao(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  servicoNome: string;
  inicioISO: string;
  valorCentavos: number;
  planoNome?: string | null;
  adicionais?: Adicional[];
}): string {
  const extras = args.adicionais ?? [];
  const totalExtras = extras.reduce((s, a) => s + a.valorCentavos, 0);
  let valor: string;
  if (args.planoNome) {
    valor =
      totalExtras > 0
        ? `Banho coberto pelo plano *${args.planoNome}*. Adicionais: *${formatCentavos(totalExtras)}*.`
        : `Coberto pelo plano *${args.planoNome}* — sem custo.`;
  } else {
    valor = `Valor: *${formatCentavos(args.valorCentavos + totalExtras)}*.`;
  }
  return renderizarModelo(textoDoModelo("confirmacao", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    ...dataHora(args.inicioISO),
    pet: args.petNome,
    servico: args.servicoNome,
    valor,
    adicionais: extras.map((a) => `• + ${a.descricao}: ${formatCentavos(a.valorCentavos)}`).join("\n"),
  });
}

/** "hoje", "amanhã" ou "daqui a N dias", pela data do atendimento. */
function quandoEh(iso: string): string {
  const dias = Math.round(
    DateTime.fromISO(iso).setZone(ZONE).startOf("day").diff(DateTime.now().setZone(ZONE).startOf("day"), "days").days
  );
  return dias <= 0 ? "hoje" : dias === 1 ? "amanhã" : `daqui a ${dias} dias`;
}

export function templateLembrete(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  servicoNome: string;
  inicioISO: string;
}): string {
  return renderizarModelo(textoDoModelo("lembrete", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    ...dataHora(args.inicioISO),
    pet: args.petNome,
    servico: args.servicoNome,
    quando: quandoEh(args.inicioISO),
  });
}

export function templateDiaCancelado(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  servicoNome: string;
  inicioISO: string;
  motivo: string;
  linkAgendar: string;
}): string {
  return renderizarModelo(textoDoModelo("dia_cancelado", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    ...dataHora(args.inicioISO),
    pet: args.petNome,
    servico: args.servicoNome,
    motivo: args.motivo,
    link_agendar: args.linkAgendar,
  });
}

export function templateRespostaConfirmado(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  inicioISO: string;
}): string {
  return renderizarModelo(textoDoModelo("resposta_confirmado", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    ...dataHora(args.inicioISO),
    pet: args.petNome,
  });
}

export function templateRespostaCancelado(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  inicioISO: string;
  linkAgendar?: string;
}): string {
  return renderizarModelo(textoDoModelo("resposta_cancelado", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    ...dataHora(args.inicioISO),
    pet: args.petNome,
    link_agendar: args.linkAgendar ?? "é só responder por aqui",
  });
}

function linhaData(
  d: {
    data: string;
    diaSemana: string;
    adicionais: Adicional[];
    servicoNome?: string;
    pagoNoCaixaCentavos?: number;
    agendado?: boolean;
  },
  valor?: string,
  mostrarServico = false
): string {
  const extras = d.adicionais.map((a) => ` + ${a.descricao} ${formatCentavos(a.valorCentavos)}`).join("");
  const servico = mostrarServico && d.servicoNome ? ` ${d.servicoNome}` : "";
  const valorTexto =
    d.pagoNoCaixaCentavos != null
      ? ` — ${formatCentavos(d.pagoNoCaixaCentavos)} (já pago)`
      : valor
        ? ` — ${valor}`
        : "";
  return `• ${d.data} (${d.diaSemana})${servico}${d.agendado ? " — agendado" : ""}${valorTexto}${extras}`;
}

/**
 * Bloco {detalhes} do fechamento: por pet, o plano (mensalidade + as datas
 * dos banhos que ele cobriu) e os banhos cobrados à parte — "a mais" quando o
 * pet tem plano daquele serviço. Tudo num extrato só.
 */
export function detalhesFechamento(resumo: ResumoFechamento): string {
  const blocos: string[] = [];
  const variosPetsOuServicos =
    resumo.pets.length > 1 || resumo.pets.some((p) => p.servicos.length + p.planos.length > 1);

  for (const pet of resumo.pets) {
    const linhas: string[] = [];
    const semPlano = pet.planos.length === 0;

    if (!semPlano) linhas.push(`*${pet.petNome}*`);
    for (const plano of pet.planos) {
      linhas.push(
        plano.mensalidade
          ? `📋 *${plano.nome}* — ${plano.petAdicional ? "pet adicional" : "mensalidade"}: ${formatCentavos(plano.mensalidade.valorCentavos)}`
          : `📋 *${plano.nome}*`
      );
      if (plano.banhos.length > 0) {
        const cota = plano.creditosMes ? ` de ${plano.creditosMes}` : "";
        const palavra = (plano.servicoNome ?? "banho").toLowerCase().includes("banho") ? "Banhos" : "Atendimentos";
        const usados = plano.banhos.filter((d) => !d.agendado).length;
        const agendados = plano.banhos.length - usados;
        linhas.push(
          `${palavra} do plano (${usados}${cota}${agendados > 0 ? `, ${agendados} agendado${agendados === 1 ? "" : "s"}` : ""}):`
        );
        const variosServicos = new Set(plano.banhos.map((d) => d.servicoNome)).size > 1;
        for (const d of plano.banhos) linhas.push(linhaData(d, undefined, variosServicos));
      }
    }

    for (const s of pet.servicos) {
      if (s.alemDoPlano) {
        const n = s.quantidade;
        linhas.push(`${n === 1 ? `${s.nome} a mais` : `${s.nome}s a mais`}, fora do plano:`);
        for (const d of s.datas) linhas.push(linhaData(d, formatCentavos(d.valorCentavos)));
      } else {
        linhas.push(semPlano ? `*${pet.petNome}* — ${s.nome}` : s.nome);
        for (const d of s.datas) linhas.push(linhaData(d));
        if (variosPetsOuServicos) {
          linhas.push(
            s.valorUnitarioCentavos != null
              ? `${s.quantidade} × ${formatCentavos(s.valorUnitarioCentavos)} = ${formatCentavos(s.subtotalCentavos)}`
              : `Subtotal: ${formatCentavos(s.subtotalCentavos)}`
          );
        }
      }
    }
    for (const o of pet.outros) linhas.push(`${o.descricao}: ${formatCentavos(o.valorCentavos)}`);
    blocos.push(linhas.join("\n"));
  }
  if (resumo.saldosAnteriores.length > 0) {
    blocos.push(resumo.saldosAnteriores.map((x) => `↩️ ${x.descricao} (ficou em aberto): ${formatCentavos(x.valorCentavos)}`).join("\n"));
  }
  return blocos.join("\n\n");
}

/** Bloco {resumo}: "Foram 5 banhos: 4 pelo plano e 1 a mais" + adicionais. */
export function resumoFechamentoTexto(resumo: ResumoFechamento): string {
  const grupos = resumo.pets.flatMap((p) => [
    ...p.servicos.map((s) => s.nome),
    ...p.planos.map((pl) => pl.servicoNome ?? "banho"),
  ]);
  const tudoBanho = grupos.every((n) => n.toLowerCase().includes("banho"));
  const palavra = (n: number) =>
    tudoBanho ? `banho${n === 1 ? "" : "s"}` : `atendimento${n === 1 ? "" : "s"}`;

  const linhas: string[] = [];
  if (resumo.totalBanhos > 0) {
    if (resumo.banhosPlano > 0 && resumo.banhosAvulsos > 0) {
      linhas.push(
        `Foram ${resumo.totalBanhos} ${palavra(resumo.totalBanhos)}: ${resumo.banhosPlano} pelo plano e ${resumo.banhosAvulsos} a mais`
      );
    } else if (resumo.banhosPlano > 0) {
      linhas.push(`Foram ${resumo.totalBanhos} ${palavra(resumo.totalBanhos)}, todos pelo plano`);
    } else {
      const unico = resumo.pets.length === 1 && resumo.pets[0].servicos.length === 1 ? resumo.pets[0].servicos[0] : null;
      const cada = unico?.valorUnitarioCentavos != null ? ` · ${formatCentavos(unico.valorUnitarioCentavos)} cada` : "";
      linhas.push(`Foram ${resumo.totalBanhos} ${palavra(resumo.totalBanhos)}${cada}`);
    }
  }
  if (resumo.totalAdicionaisCentavos > 0) {
    linhas.push(`Adicionais: ${formatCentavos(resumo.totalAdicionaisCentavos)}`);
  }
  const saldo = resumo.saldosAnteriores.reduce((t, x) => t + x.valorCentavos, 0);
  if (saldo > 0) linhas.push(`Saldo anterior: ${formatCentavos(saldo)}`);
  return linhas.join("\n");
}

/**
 * Mensagem do fechamento no formato que o petshop já usa ("Segue fechamento /
 * Banhos 04/08 25/08 / Foram 3 banhos / Total"), com o plano explicado.
 */
export function templateFechamento(args: {
  petshop: Petshop;
  tutorNome: string;
  resumo: ResumoFechamento;
  chavePix: string | null;
  /** Página de pagamento do Asaas (Pix, boleto ou cartão); substitui a chave Pix. */
  linkPagamento?: string | null;
}): string {
  const { resumo } = args;
  return renderizarModelo(textoDoModelo("fechamento", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    detalhes: detalhesFechamento(resumo),
    resumo: resumoFechamentoTexto(resumo),
    total: formatCentavos(resumo.totalCentavos),
    pix: args.linkPagamento
      ? `💳 Pague por Pix, boleto ou cartão: ${args.linkPagamento}`
      : args.chavePix
        ? `💳 Pix: ${args.chavePix}`
        : "",
    periodo: resumo.periodo
      ? resumo.periodo.inicio === resumo.periodo.fim
        ? resumo.periodo.inicio
        : `${resumo.periodo.inicio} a ${resumo.periodo.fim}`
      : "",
  });
}

export function templateRelatorio(args: {
  petshopNome: string;
  competencia: string;
  faturamentoCentavos: number;
  atendimentos: number;
  planosAtivos: number;
  /** Mês anterior, pra mostrar se subiu ou caiu. */
  faturamentoAnteriorCentavos?: number;
  clientesAtendidos?: number;
  faltas?: number;
}): string {
  const mes = DateTime.fromISO(args.competencia).setLocale("pt-BR").toFormat("LLLL 'de' yyyy");
  const antes = args.faturamentoAnteriorCentavos ?? 0;
  const pct = antes > 0 ? Math.round(((args.faturamentoCentavos - antes) / antes) * 100) : null;
  const comparacao = pct === null ? "" : pct === 0 ? " (igual ao mês passado)" : ` (${pct > 0 ? "+" : ""}${pct}% sobre o mês passado)`;
  const linhas = [
    `• Movimento do mês: *${formatCentavos(args.faturamentoCentavos)}*${comparacao}`,
    `• Atendimentos realizados: *${args.atendimentos}*`,
    args.clientesAtendidos != null ? `• Clientes atendidos: *${args.clientesAtendidos}*` : "",
    args.faltas ? `• Faltas: *${args.faltas}*` : "",
    `• Planos ativos: *${args.planosAtivos}*`,
  ].filter(Boolean);
  return `📊 *Relatório de ${mes}* — ${args.petshopNome}\n\n${linhas.join("\n")}\n\nO PDF completo segue em anexo.`;
}

export function templateRetorno(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  servicoNome: string;
  dias: number;
  linkAgendar: string;
}): string {
  return renderizarModelo(textoDoModelo("retorno", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    pet: args.petNome,
    servico: args.servicoNome.toLowerCase(),
    dias: String(args.dias),
    link_agendar: args.linkAgendar,
  });
}

export function templatePlanoSobrando(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  planoNome: string;
  saldo: number;
  linkAgendar: string;
}): string {
  return renderizarModelo(textoDoModelo("plano_sobrando", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    pet: args.petNome,
    plano: args.planoNome,
    saldo: String(args.saldo),
    link_agendar: args.linkAgendar,
  });
}

export function templatePetPronto(args: {
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  servicoNome: string;
  /** Linha do cartão fidelidade ("" = programa desligado). */
  fidelidade?: string;
}): string {
  return renderizarModelo(textoDoModelo("pet_pronto", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    pet: args.petNome,
    servico: args.servicoNome.toLowerCase(),
    fidelidade: args.fidelidade ?? "",
  });
}

export function templateFidelidade(args: {
  petshop: Petshop;
  tutorNome: string;
  premio: string;
  meta: number;
  linkAgendar: string;
}): string {
  return renderizarModelo(textoDoModelo("fidelidade", args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    premio: args.premio,
    meta: String(args.meta),
    link_agendar: args.linkAgendar,
  });
}

/** Avisos do leva e traz (tela do motorista). */
export function templateLevaTraz(args: {
  tipo: "leva_traz_a_caminho" | "leva_traz_buscado" | "leva_traz_saiu_entrega" | "leva_traz_entregue";
  petshop: Petshop;
  tutorNome: string;
  petNome: string;
  motoristaNome: string;
  observacao?: string | null;
  recebidoPor?: string | null;
  /** "09:25", quando a rota do dia está organizada no mapa. */
  previsaoHora?: string | null;
  linkAcompanhar?: string | null;
}): string {
  return renderizarModelo(textoDoModelo(args.tipo, args.petshop.modelos), {
    ...base(args.petshop, args.tutorNome),
    pet: args.petNome,
    motorista: primeiroNome(args.motoristaNome) || "motorista",
    observacao: args.observacao?.trim() ? `Obs.: ${args.observacao.trim()}` : "",
    recebido_por: args.recebidoPor?.trim() ? `Recebido por: ${args.recebidoPor.trim()}` : "",
    previsao: args.previsaoHora ? `Chegada prevista: por volta das *${args.previsaoHora}*.` : "",
    link_rota: args.linkAcompanhar ? `Acompanhe no mapa: ${args.linkAcompanhar}` : "",
  });
}
