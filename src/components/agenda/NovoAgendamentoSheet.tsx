"use client";

import { useEffect, useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { CalendarOff, Plus, Sparkles } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FormSelect } from "@/components/shared/FormSelect";
import { Alternar } from "@/components/shared/Alternar";
import { nomeFeriado } from "@/lib/feriados-br";
import { horasAtivas, rotuloHoras, type AvisosConfig } from "@/lib/avisos";
import { Combobox } from "@/components/shared/Combobox";
import { createClient } from "@/lib/supabase/client";
import { formatCentavos, parseCentavos } from "@/lib/currency";
import { CurrencyInput } from "@/components/shared/CurrencyInput";
import { PORTES, precoParaPorte } from "@/lib/servico-preco";
import {
  calcularHorariosLivres,
  diaAberto,
  horarioCabe,
  proximosDiasAbertos,
  ZONE,
  type HorarioFuncionamento,
  type Ocupado,
} from "@/lib/agenda/slots";
import {
  createAgendamento,
  createAgendamentoComPlano,
  type PetCriado,
} from "@/app/(app)/agenda/actions";
import { NovoClientePet } from "./NovoClientePet";
import { OPCOES_LEVA_TRAZ, servicoEhLevaTraz } from "@/lib/leva-traz";
import { rotasDoDia, type Rota } from "@/lib/rotas";
import {
  AdicionaisEditor,
  adicionaisDasLinhas,
  totalDasLinhas,
  type LinhaAdicional,
} from "./AdicionaisEditor";
import {
  ServicosExtrasEditor,
  duracaoDasLinhas,
  pedidosDasLinhas,
  rotuloCredito,
  useCreditosDoPet,
  valorDaLinha,
  type LinhaServicoExtra,
} from "./ServicosExtrasEditor";
import type { PetOption, ServicoOption, TutorOption } from "./AgendaView";

type PlanoInfo = { saldo: number; creditosMes: number; planoNome: string };

function rotuloPorte(porte: string | null): string {
  return PORTES.find((p) => p.valor === porte)?.label ?? "";
}

export function NovoAgendamentoSheet({
  open,
  onOpenChange,
  slot,
  pets,
  tutores,
  servicos,
  horario,
  ocupados,
  whatsappConectado,
  avisos,
  rotas = [],
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slot: { start: Date } | null;
  pets: PetOption[];
  tutores: TutorOption[];
  servicos: ServicoOption[];
  horario: HorarioFuncionamento;
  ocupados: Ocupado[];
  whatsappConectado: boolean;
  avisos: AvisosConfig;
  rotas?: Rota[];
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [petId, setPetId] = useState("");
  const [servicoId, setServicoId] = useState("");
  const [data, setData] = useState("");
  const [hora, setHora] = useState("");
  const [usarPlano, setUsarPlano] = useState(true);
  // Valor do serviço principal digitado à mão (vazio = preço do serviço).
  const [valorTexto, setValorTexto] = useState("");
  const [servicosExtras, setServicosExtras] = useState<LinhaServicoExtra[]>([]);
  // Já vem como o petshop configurou (confirmação e lembretes pré-ativados);
  // aqui dá para desligar ou ajustar só para este agendamento.
  const [avisar, setAvisar] = useState(avisos.confirmacao_ativa);
  const [lembretesSel, setLembretesSel] = useState<number[]>(horasAtivas(avisos));
  // Atender num dia fechado ou feriado: exceção consciente, só deste agendamento.
  const [excecaoDia, setExcecaoDia] = useState(false);
  const [adicionais, setAdicionais] = useState<LinhaAdicional[]>([]);
  const [mostrarAdicionais, setMostrarAdicionais] = useState(false);
  const [repetir, setRepetir] = useState<"nao" | "semanal" | "quinzenal" | "mensal">("nao");
  const [vezes, setVezes] = useState("4");
  // Cadastro rápido aberto (com o texto que estava na busca) ou fechado.
  const [cadastro, setCadastro] = useState<{ nome: string } | null>(null);
  // Pets cadastrados aqui aparecem na hora, antes da página recarregar os dados.
  const [petsNovos, setPetsNovos] = useState<PetOption[]>([]);
  const [tutoresNovos, setTutoresNovos] = useState<TutorOption[]>([]);
  // Último atendimento do pet escolhido (pra repetir o serviço).
  const [ultimo, setUltimo] = useState<{ servicoNome: string; data: string } | null>(null);
  // Leva e traz: vem do cadastro do tutor ou do plano do pet; dá pra trocar aqui.
  const [levaTraz, setLevaTraz] = useState("nao");
  const [rotaEscolhida, setRotaEscolhida] = useState("auto");
  const [levaTrazInfo, setLevaTrazInfo] = useState<{ origem: "tutor" | "plano" | null; temEndereco: boolean } | null>(null);
  const [buscandoHorario, setBuscandoHorario] = useState(false);

  const todosPets = [...pets, ...petsNovos.filter((n) => !pets.some((p) => p.id === n.id))];
  const todosTutores = [
    ...tutores,
    ...tutoresNovos.filter((n) => !tutores.some((t) => t.id === n.id)),
  ];

  // Pré-preenche data/hora quando o slot muda (clique na grade ou no painel).
  const slotKey = slot ? slot.start.getTime() : 0;
  const [slotAplicado, setSlotAplicado] = useState(0);
  if (slot && slotKey !== slotAplicado) {
    setSlotAplicado(slotKey);
    const dt = DateTime.fromJSDate(slot.start).setZone(ZONE);
    setData(dt.toISODate()!);
    setHora(dt.toFormat("HH:mm"));
  }

  const pet = todosPets.find((p) => p.id === petId) ?? null;
  const servico = servicos.find((s) => s.id === servicoId) ?? null;
  const creditos = useCreditosDoPet(petId, data);
  const planoInfo: PlanoInfo | null | undefined = (() => {
    if (!petId || !servicoId || creditos === undefined) return undefined;
    const c = creditos.get(servicoId);
    return c ? { saldo: c.saldo, creditosMes: c.quantidade, planoNome: c.planoNome } : null;
  })();
  const duracao = (servico?.duracao_min ?? 30) + duracaoDasLinhas(servicosExtras, servicos);
  const precoServico = servico ? precoParaPorte(servico, pet?.porte) : 0;
  const totalAdicionais = totalDasLinhas(adicionais);
  const totalServicosExtras = servicosExtras.reduce(
    (soma, l) => soma + valorDaLinha(l, servicos, pet?.porte ?? null, creditos),
    0
  );

  // Horários que cabem no dia escolhido; a hora do slot clicado entra mesmo
  // fora do passo de 30 min (a grade é de 15 em 15).
  const horariosOpcoes = (() => {
    if (!data) return [] as string[];
    const livres = calcularHorariosLivres({
      dataISO: data,
      duracaoMin: duracao,
      ocupados,
      horario,
      stepMin: 30,
      antecedenciaMin: 0,
    }).map((dt) => dt.toFormat("HH:mm"));
    const set = new Set(livres);
    if (hora) set.add(hora);
    return Array.from(set).sort();
  })();

  const inicioEscolhido =
    data && hora ? DateTime.fromISO(`${data}T${hora}`, { zone: ZONE }) : null;
  const fimEscolhido = inicioEscolhido ? inicioEscolhido.plus({ minutes: duracao }) : null;
  const conflito =
    !!inicioEscolhido?.isValid &&
    !horarioCabe(inicioEscolhido, duracao, ocupados, horario.capacidade);
  const foraDoExpediente = !!data && !diaAberto(data, horario);
  const diaFechado = foraDoExpediente && !excecaoDia;
  const motivoFechado = data ? nomeFeriado(data) : null;

  // Escolheu o pet: traz o serviço da última vez (se nenhum foi escolhido ainda).
  useEffect(() => {
    if (!petId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpa a sugestão do pet anterior
      setUltimo(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data: rows } = await supabase
        .from("agendamentos")
        .select("servico_id, inicio, servicos(nome)")
        .eq("pet_id", petId)
        .neq("status", "cancelado")
        .lt("inicio", new Date().toISOString())
        .order("inicio", { ascending: false })
        .limit(1);
      const row = rows?.[0];
      if (cancelled) return;
      if (!row) {
        setUltimo(null);
        return;
      }
      const nome = (row.servicos as unknown as { nome: string } | null)?.nome ?? "";
      setUltimo({ servicoNome: nome, data: DateTime.fromISO(row.inicio).setZone(ZONE).toFormat("dd/LL") });
      if (servicos.some((s) => s.id === row.servico_id)) {
        setServicoId((atual) => atual || row.servico_id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [petId, servicos]);

  // Escolheu o pet: marca o leva e traz pelo cadastro do tutor ou pelo plano.
  useEffect(() => {
    if (!petId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpa a sugestão do pet anterior
      setLevaTrazInfo(null);
      setLevaTraz("nao");
      return;
    }
    let cancelled = false;
    (async () => {
      const { data: row } = await createClient()
        .from("pets")
        .select("tutores(leva_traz_padrao, endereco), assinaturas(status, planos(plano_itens(servicos(nome))))")
        .eq("id", petId)
        .maybeSingle();
      if (cancelled || !row) return;
      type Linha = {
        tutores: { leva_traz_padrao: string | null; endereco: string | null } | null;
        assinaturas: { status: string; planos: { plano_itens: { servicos: { nome: string } | null }[] } | null }[];
      };
      const r = row as unknown as Linha;
      const padrao = r.tutores?.leva_traz_padrao ?? null;
      const planoTem = (r.assinaturas ?? []).some(
        (a) => a.status === "ativa" && (a.planos?.plano_itens ?? []).some((i) => servicoEhLevaTraz(i.servicos?.nome ?? ""))
      );
      const temEndereco = !!r.tutores?.endereco?.trim();
      if (padrao) {
        setLevaTraz(padrao);
        setLevaTrazInfo({ origem: "tutor", temEndereco });
      } else if (planoTem) {
        setLevaTraz("busca_entrega");
        setLevaTrazInfo({ origem: "plano", temEndereco });
      } else {
        setLevaTraz("nao");
        setLevaTrazInfo({ origem: null, temEndereco });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [petId]);

  /** Acha o primeiro horário livre a partir de agora (até 3 semanas), pelo serviço escolhido. */
  async function proximoHorarioLivre() {
    setBuscandoHorario(true);
    const agora = DateTime.now().setZone(ZONE);
    const dias = proximosDiasAbertos(horario, 18, agora);
    const ate = agora.plus({ days: 22 }).endOf("day");
    const supabase = createClient();
    const { data: rows } = await supabase
      .from("agendamentos")
      .select("id, inicio, fim")
      .gte("inicio", agora.startOf("day").toUTC().toISO()!)
      .lt("inicio", ate.toUTC().toISO()!)
      .not("status", "in", "(cancelado,faltou)");
    const ocupadosFuturos = (rows ?? []).map((r) => ({ id: r.id, inicio: r.inicio, fim: r.fim }));
    setBuscandoHorario(false);
    for (const dia of dias) {
      const livres = calcularHorariosLivres({
        dataISO: dia,
        duracaoMin: duracao,
        ocupados: ocupadosFuturos,
        horario,
        agora,
        stepMin: 30,
        antecedenciaMin: 30,
      });
      if (livres.length) {
        setData(dia);
        setHora(livres[0].toFormat("HH:mm"));
        toast.success(`Próximo horário livre: ${livres[0].setLocale("pt-BR").toFormat("cccc, dd/LL 'às' HH:mm")}.`);
        return;
      }
    }
    toast.error("Nenhum horário livre nas próximas 3 semanas para esse serviço.");
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      setError(null);
      setPetId("");
      setServicoId("");
      setUsarPlano(true);
      setValorTexto("");
      setServicosExtras([]);
      setSlotAplicado(0);
      setAdicionais([]);
      setMostrarAdicionais(false);
      setCadastro(null);
      setRepetir("nao");
      setVezes("4");
      setAvisar(avisos.confirmacao_ativa);
      setLembretesSel(horasAtivas(avisos));
      setExcecaoDia(false);
      setUltimo(null);
      setLevaTraz("nao");
      setLevaTrazInfo(null);
      setRotaEscolhida("auto");
    }
    onOpenChange(next);
  }

  function handlePetCriado(novo: PetCriado) {
    setPetsNovos((atual) => [
      ...atual,
      { id: novo.id, nome: novo.nome, tutorId: novo.tutorId, tutorNome: novo.tutorNome, porte: novo.porte },
    ]);
    setTutoresNovos((atual) =>
      atual.some((t) => t.id === novo.tutorId)
        ? atual
        : [...atual, { id: novo.tutorId, nome: novo.tutorNome, telefone: null }]
    );
    setPetId(novo.id);
    setCadastro(null);
    toast.success(`${novo.nome} cadastrado.`);
  }

  const usandoCredito = usarPlano && !!planoInfo && planoInfo.saldo > 0;
  const semanasEntre = repetir === "semanal" ? 1 : repetir === "quinzenal" ? 2 : repetir === "mensal" ? 4 : 0;
  const nVezes = Math.min(12, Math.max(2, Number(vezes) || 2));
  const datasSerie =
    semanasEntre && inicioEscolhido?.isValid
      ? Array.from({ length: nVezes }, (_, i) => inicioEscolhido.plus({ weeks: i * semanasEntre }))
      : [];
  const valorDigitado = valorTexto.trim() ? parseCentavos(valorTexto) : null;
  const valorBase = usandoCredito ? 0 : (valorDigitado ?? precoServico);
  const total = valorBase + totalServicosExtras + totalAdicionais;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (cadastro) {
      setError("Termine o cadastro do pet (ou clique em Voltar) antes de agendar.");
      return;
    }
    if (!inicioEscolhido?.isValid) {
      setError("Escolha a data e o horário.");
      return;
    }
    if (conflito) {
      setError("Já existe um agendamento nesse horário.");
      return;
    }
    const extras = adicionaisDasLinhas(adicionais);
    if (!extras.ok) {
      setError(extras.erro);
      return;
    }

    const pedidosExtras = pedidosDasLinhas(servicosExtras, creditos);
    if (!pedidosExtras.ok) {
      setError(pedidosExtras.erro);
      return;
    }
    if (valorTexto.trim() && valorDigitado == null) {
      setError("Valor do serviço inválido.");
      return;
    }

    const formData = new FormData(event.currentTarget);
    formData.set("servicos_extras", JSON.stringify(pedidosExtras.pedidos));
    if (!usandoCredito && valorDigitado != null) formData.set("valor", String(valorDigitado));
    formData.set("pet_id", petId);
    formData.set("servico_id", servicoId);
    formData.set("inicio", inicioEscolhido.toISO()!);
    formData.set("adicionais", JSON.stringify(extras.adicionais));
    formData.set("repetir", repetir);
    if (repetir !== "nao") formData.set("vezes", String(nVezes));
    if (whatsappConectado && avisar) formData.set("avisar", "on");
    if (levaTraz !== "nao") formData.set("leva_traz", levaTraz);
    if (levaTraz !== "nao" && rotaEscolhida !== "auto") formData.set("rota_id", rotaEscolhida);
    // Lembretes automáticos escolhidos para este agendamento ("24,4"; vazio = nenhum).
    if (whatsappConectado) formData.set("lembretes", lembretesSel.join(","));

    startTransition(async () => {
      const result = usandoCredito
        ? await createAgendamentoComPlano(formData)
        : await createAgendamento(formData);
      if ("error" in result) {
        setError(result.error);
      } else {
        const aviso = whatsappConectado && avisar ? " O tutor vai receber a confirmação no WhatsApp." : "";
        if (result.criados > 1 || result.avisos.length > 0) {
          toast.success(`${result.criados} agendamentos criados.${aviso}`, {
            description: result.avisos.length ? result.avisos.join(" · ") : undefined,
            duration: result.avisos.length ? 10_000 : 4_000,
          });
        } else {
          toast.success(
            (usandoCredito ? "Agendado com crédito do plano." : "Agendamento criado.") + aviso
          );
        }
        handleOpenChange(false);
        onSaved();
      }
    });
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Novo agendamento</SheetTitle>
          <SheetDescription>
            Se o pet tiver plano com crédito, o banho sai sem custo.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 overflow-y-auto px-4">
          {cadastro ? (
            <NovoClientePet
              tutores={todosTutores}
              nomeInicial={cadastro.nome}
              onCriado={handlePetCriado}
              onCancelar={() => setCadastro(null)}
            />
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="pet_id">Pet</Label>
                <button
                  type="button"
                  onClick={() => setCadastro({ nome: "" })}
                  className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <Plus size={12} /> Novo cliente ou pet
                </button>
              </div>
              <Combobox
                id="pet_id"
                value={petId}
                onValueChange={setPetId}
                placeholder="Buscar pet ou tutor..."
                searchPlaceholder="Nome do pet ou do tutor"
                emptyLabel="Nenhum pet com esse nome"
                createLabel="Cadastrar pet"
                onCreate={(termo) => setCadastro({ nome: termo })}
                options={todosPets.map((p) => ({
                  value: p.id,
                  label: p.nome,
                  hint: [p.tutorNome, rotuloPorte(p.porte)].filter(Boolean).join(" · "),
                }))}
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="servico_id">Serviço</Label>
            <FormSelect
              id="servico_id"
              value={servicoId}
              onValueChange={(id) => {
                setServicoId(id);
                setValorTexto("");
                setServicosExtras((atual) => atual.filter((l) => l.servicoId !== id));
              }}
              placeholder="Selecione um serviço"
              options={servicos.map((s) => ({
                value: s.id,
                label: s.nome,
                hint: `${s.duracao_min} min · ${formatCentavos(precoParaPorte(s, pet?.porte))}${
                  pet?.porte ? ` (${rotuloPorte(pet.porte).toLowerCase()})` : ""
                }${rotuloCredito(creditos?.get(s.id))}`,
              }))}
            />
            {ultimo && (
              <p className="text-xs text-muted-foreground">
                Último: <span className="font-medium text-foreground">{ultimo.servicoNome}</span> em {ultimo.data}
              </p>
            )}
          </div>

          {/* Altura reservada: o bloco do plano não pode empurrar o form
              quando a resposta chega. */}
          <div className="min-h-12 rounded-xl bg-primary/5 px-3 py-2 text-sm">
            {planoInfo === undefined ? (
              <p className="text-muted-foreground">
                {petId && servicoId ? "Verificando plano do pet..." : "Escolha o pet e o serviço para ver se há plano."}
              </p>
            ) : planoInfo === null ? (
              <p className="text-muted-foreground">
                Sem plano para esse serviço — entra como avulso
                {servico ? ` (${formatCentavos(precoServico)}${pet?.porte ? `, porte ${rotuloPorte(pet.porte).toLowerCase()}` : ""})` : ""}.
              </p>
            ) : planoInfo.saldo > 0 ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={usarPlano}
                  onChange={(event) => setUsarPlano(event.target.checked)}
                  className="size-4 accent-primary"
                />
                <span>
                  Usar crédito do <span className="font-medium text-primary">{planoInfo.planoNome}</span>{" "}
                  ({planoInfo.saldo} de {planoInfo.creditosMes} restantes)
                </span>
              </label>
            ) : (
              <p className="text-muted-foreground">
                {planoInfo.planoNome}: créditos do mês esgotados — este atendimento não usará o plano.
              </p>
            )}
          </div>

          {servico && (
            <div className="flex flex-col gap-1.5">
              <Label>Outros serviços no mesmo horário</Label>
              {servicosExtras.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Ex.: Banho + Hidratação. Soma o tempo e o valor; usa crédito do plano quando tiver.
                </p>
              )}
              <ServicosExtrasEditor
                linhas={servicosExtras}
                onChange={setServicosExtras}
                servicos={servicos}
                servicoPrincipalId={servicoId}
                porte={pet?.porte ?? null}
                creditos={creditos}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="data">Data</Label>
                <button
                  type="button"
                  onClick={proximoHorarioLivre}
                  disabled={buscandoHorario}
                  className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                >
                  <Sparkles size={12} /> {buscandoHorario ? "Procurando..." : "Próximo livre"}
                </button>
              </div>
              <Input
                id="data"
                type="date"
                value={data}
                onChange={(event) => {
                  setData(event.target.value);
                  setHora("");
                  setExcecaoDia(false);
                }}
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="hora">Horário</Label>
              {excecaoDia && foraDoExpediente ? (
                <Input
                  id="hora"
                  type="time"
                  step={900}
                  value={hora}
                  onChange={(event) => setHora(event.target.value)}
                  required
                />
              ) : (
                <FormSelect
                  id="hora"
                  value={hora}
                  onValueChange={setHora}
                  placeholder={data ? "Escolha" : "Data primeiro"}
                  disabled={!data || diaFechado}
                  options={horariosOpcoes.map((h) => ({ value: h, label: h }))}
                />
              )}
            </div>
          </div>

          {foraDoExpediente && (
            <div className="flex items-start gap-3 rounded-xl border border-[#e8c45f] bg-sun/25 px-3 py-2.5 text-sm">
              <CalendarOff size={18} className="mt-0.5 shrink-0 text-[#8a5a00]" />
              <div className="flex flex-1 flex-col gap-1.5">
                <span className="font-medium text-[#5c3d00]">
                  {motivoFechado ? `${motivoFechado}: o petshop não abre.` : "O petshop não abre nesse dia."}
                </span>
                <span className="text-xs text-[#5c3d00]/80">
                  {excecaoDia
                    ? "Atendimento de exceção: escolha o horário que quiser. Vale só para este agendamento."
                    : "Se vai atender mesmo assim, libere o dia só para este agendamento."}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setExcecaoDia((v) => !v);
                    setError(null);
                  }}
                  className="self-start text-xs font-semibold text-primary underline"
                >
                  {excecaoDia ? "Voltar ao expediente" : "Atender mesmo assim"}
                </button>
              </div>
            </div>
          )}

          <p className="-mt-2 text-xs text-muted-foreground">
            {diaFechado
              ? "Escolha outro dia ou libere a exceção acima."
              : conflito
                ? "Esse horário já está ocupado — escolha outro."
                : fimEscolhido
                  ? `Termina às ${fimEscolhido.toFormat("HH:mm")} (${duracao} min).`
                  : `Duração de ${duracao} min, conforme o serviço.`}
          </p>

          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="repetir">Repetir</Label>
                <FormSelect
                  id="repetir"
                  value={repetir}
                  onValueChange={(v) => setRepetir((v || "nao") as typeof repetir)}
                  options={[
                    { value: "nao", label: "Não repete" },
                    { value: "semanal", label: "Toda semana" },
                    { value: "quinzenal", label: "A cada 2 semanas" },
                    { value: "mensal", label: "A cada 4 semanas" },
                  ]}
                />
              </div>
              {repetir !== "nao" && (
                <div className="flex w-24 flex-col gap-1.5">
                  <Label htmlFor="vezes">Vezes</Label>
                  <Input
                    id="vezes"
                    type="number"
                    min={2}
                    max={12}
                    value={vezes}
                    onChange={(e) => setVezes(e.target.value)}
                  />
                </div>
              )}
            </div>
            {datasSerie.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {datasSerie.map((d) => d.toFormat("dd/LL")).join(" · ")} às {hora}.
                {usandoCredito || servicosExtras.some((l) => l.usarPlano)
                  ? " Cada data usa os créditos do plano daquele mês; sem crédito, entra como avulso."
                  : ""}
                {" "}Horário lotado em alguma data: ela é pulada e você é avisado.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label>Adicionais</Label>
              {!mostrarAdicionais && adicionais.length === 0 && (
                <button
                  type="button"
                  onClick={() => setMostrarAdicionais(true)}
                  className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <Plus size={12} /> Cobrar um extra
                </button>
              )}
            </div>
            {mostrarAdicionais || adicionais.length > 0 ? (
              <>
                <AdicionaisEditor
                  linhas={adicionais}
                  onChange={setAdicionais}
                  sugestoesExtras={servicos.filter((s) => s.id !== servicoId).map((s) => s.nome)}
                />
                <p className="text-xs text-muted-foreground">
                  Desembolo, procedimento diferente, taxa... Entra no fechamento do cliente, mesmo
                  quando o banho é do plano.{repetir !== "nao" ? " Vale pra todas as datas da série." : ""}
                </p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Nenhum extra. Use pra desembolo, hidratação ou outro procedimento cobrado à parte.
              </p>
            )}
          </div>

          {servico && (
            <div className="flex flex-col gap-1 rounded-xl border border-border px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">{servico.nome}</span>
                {usandoCredito ? (
                  <span className="font-medium text-primary">Plano</span>
                ) : (
                  <div className="w-32">
                    <CurrencyInput
                      aria-label={`Valor de ${servico.nome}`}
                      value={valorTexto}
                      placeholder={formatCentavos(precoServico).replace("R$", "").trim()}
                      onChange={(e) => setValorTexto(e.target.value)}
                      className="h-8 text-right"
                    />
                  </div>
                )}
              </div>
              {servicosExtras.map((l) => {
                const s = servicos.find((x) => x.id === l.servicoId);
                if (!s) return null;
                const v = valorDaLinha(l, servicos, pet?.porte ?? null, creditos);
                return (
                  <div key={l.chave} className="flex justify-between">
                    <span className="text-muted-foreground">+ {s.nome}</span>
                    <span className={v === 0 && l.usarPlano ? "text-primary" : ""}>
                      {v === 0 && l.usarPlano ? "Plano" : formatCentavos(v)}
                    </span>
                  </div>
                );
              })}
              {totalAdicionais > 0 && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Adicionais</span>
                  <span>{formatCentavos(totalAdicionais)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-1 font-semibold">
                <span>Total</span>
                <span>{formatCentavos(total)}</span>
              </div>
            </div>
          )}

          {petId && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="leva_traz">Leva e traz</Label>
              <FormSelect
                id="leva_traz"
                value={levaTraz}
                onValueChange={setLevaTraz}
                options={OPCOES_LEVA_TRAZ.map((o) => ({ value: o.valor || "nao", label: o.label }))}
              />
              {levaTraz !== "nao" && rotas.length > 0 && (
                <FormSelect
                  id="rota_id"
                  value={rotaEscolhida}
                  onValueChange={setRotaEscolhida}
                  options={[
                    { value: "auto", label: "Rota do cliente (pelo bairro)" },
                    ...(data ? rotasDoDia(rotas, DateTime.fromISO(data, { zone: ZONE }).weekday) : rotas).map((r) => ({
                      value: r.id,
                      label: r.nome,
                    })),
                  ]}
                />
              )}
              {levaTraz !== "nao" && levaTrazInfo && (
                <p className={cn("text-xs", levaTrazInfo.temEndereco ? "text-muted-foreground" : "text-amber-600")}>
                  {!levaTrazInfo.temEndereco
                    ? "O cliente está sem endereço no cadastro. Preencha em Clientes e pets para o motorista achar."
                    : levaTrazInfo.origem === "plano"
                      ? "Marcado porque o plano do pet inclui leva e traz."
                      : levaTrazInfo.origem === "tutor"
                        ? "Marcado pelo cadastro do cliente."
                        : "Aparece na tela do motorista no dia."}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="observacoes">Observações</Label>
            <Textarea id="observacoes" name="observacoes" rows={2} placeholder="Ex.: tosa na máquina 5, não usar perfume" />
          </div>

          {whatsappConectado && (
            <div className="flex flex-col gap-3 rounded-xl border border-border px-3 py-3 text-sm">
              <label className="flex items-center justify-between gap-3">
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">Avisar o tutor ao marcar</span>
                  <span className="text-xs text-muted-foreground">
                    Ele recebe os dados do agendamento com os botões de confirmar e cancelar.
                  </span>
                </span>
                <Alternar ligado={avisar} onChange={setAvisar} rotulo="Avisar o tutor ao marcar" />
              </label>
              <div className="flex flex-col gap-1.5 border-t border-border pt-3">
                <span className="font-medium">Lembretes automáticos</span>
                {avisos.lembretes.length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    Nenhum lembrete configurado. Crie em Configurações › Mensagens.
                  </span>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {avisos.lembretes.map((l) => {
                        const ligado = lembretesSel.includes(l.horas);
                        return (
                          <button
                            key={l.horas}
                            type="button"
                            aria-pressed={ligado}
                            onClick={() =>
                              setLembretesSel((atual) =>
                                ligado ? atual.filter((h) => h !== l.horas) : [...atual, l.horas].sort((a, b) => b - a)
                              )
                            }
                            className={cn(
                              "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                              ligado
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-white text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {rotuloHoras(l.horas)}
                          </button>
                        );
                      })}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {lembretesSel.length === 0
                        ? "Este agendamento não recebe lembrete."
                        : "Saem sozinhos nos horários escolhidos, enquanto o atendimento estiver marcado."}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <SheetFooter className="flex-row justify-end px-0">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isPending}>
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isPending || !petId || !servicoId || conflito || diaFechado || !!cadastro}
            >
              {isPending
                ? "Salvando..."
                : datasSerie.length > 1
                  ? `Agendar ${datasSerie.length} datas`
                  : usandoCredito
                    ? "Agendar com plano"
                    : "Agendar"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
