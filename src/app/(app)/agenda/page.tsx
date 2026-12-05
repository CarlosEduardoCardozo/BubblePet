import { acessoAtual, pode } from "@/lib/acesso";
import { lerMapa, type Rota } from "@/lib/rotas";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { AgendaView } from "@/components/agenda/AgendaView";
import { horarioDoPetshop } from "@/lib/agenda/slots";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { carregarAvisosConfig } from "@/lib/avisos";

export default async function AgendaPage() {
  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const avisos = await carregarAvisosConfig(supabase, petshopId);
  // A conexão do Asaas só é lida pelo servidor (a chave fica lá).
  const { data: asaas } = await createAdminClient()
    .from("petshop_asaas")
    .select("petshop_id")
    .eq("petshop_id", petshopId)
    .maybeSingle();

  const [{ data: pets }, { data: tutores }, { data: servicos }, { data: petshop }] = await Promise.all([
    supabase
      .from("pets")
      .select("id, nome, porte, tutor_id, tutores!inner(nome, ativo)")
      .eq("ativo", true)
      .eq("tutores.ativo", true)
      .order("nome"),
    supabase.from("tutores").select("id, nome, telefone").eq("ativo", true).order("nome"),
    supabase
      .from("servicos")
      .select("id, nome, duracao_min, preco_centavos, preco_pequeno_centavos, preco_medio_centavos, preco_grande_centavos")
      .eq("ativo", true)
      .order("nome"),
    supabase
      .from("petshops")
      .select("horario_abertura, horario_fechamento, dias_funcionamento, horario_semana, capacidade_por_horario, whatsapp_status")
      .single(),
  ]);

  const horario = horarioDoPetshop(petshop);
  const [{ data: rotas }, { data: mapa }, acesso, { data: fiscal }] = await Promise.all([
    supabase.from("rotas").select("id, nome, cor, ordem, dias_semana").eq("ativo", true).order("ordem"),
    supabase.from("rota_bairros").select("bairro_chave, rota_id"),
    acessoAtual(),
    supabase.from("petshop_fiscal").select("liberado, habilita_nfse, sincronizado_em").maybeSingle(),
  ]);

  return (
    <AgendaView
      pets={(pets ?? []).map((pet) => ({
        id: pet.id,
        nome: pet.nome,
        porte: pet.porte,
        tutorId: pet.tutor_id,
        tutorNome: (pet.tutores as unknown as { nome: string } | null)?.nome ?? "",
      }))}
      tutores={tutores ?? []}
      servicos={servicos ?? []}
      horario={horario}
      whatsappConectado={petshop?.whatsapp_status === "conectado"}
      avisos={avisos}
      petshopId={petshopId}
      fiscalServico={!!fiscal?.liberado && !!fiscal?.habilita_nfse && !!fiscal?.sincronizado_em}
      asaasConectado={!!asaas}
      rotas={(rotas ?? []) as Rota[]}
      mapaBairros={lerMapa(mapa)}
      podeConfigurarRotas={pode(acesso, "configuracoes")}
    />
  );
}
