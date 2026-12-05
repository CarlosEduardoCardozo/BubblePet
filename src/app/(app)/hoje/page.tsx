import { DateTime } from "luxon";
import { createClient } from "@/lib/supabase/server";
import { PainelDoDia } from "./PainelDoDia";
import { carregarPainelDoDia } from "./carregar";

export const metadata = { title: "Hoje · BubblePet" };

const ZONE = "America/Sao_Paulo";

export default async function HojePage() {
  const supabase = await createClient();
  const hoje = DateTime.now().setZone(ZONE).startOf("day");
  const { cartoes, whatsappConectado } = await carregarPainelDoDia(supabase);

  return (
    <PainelDoDia
      cartoes={cartoes}
      dataLonga={hoje.setLocale("pt-BR").toFormat("cccc, d 'de' LLLL")}
      whatsappConectado={whatsappConectado}
    />
  );
}
