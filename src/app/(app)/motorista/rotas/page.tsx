import { exigirModulo } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { chaveBairro, lerMapa, type Rota } from "@/lib/rotas";
import { RotasView, type BairroLinha } from "./RotasView";

export const metadata = { title: "Rotas · BubblePet" };

export default async function RotasPage() {
  await exigirModulo("configuracoes");
  const supabase = await createClient();
  const [{ data: rotas }, { data: mapa }, { data: tutores }] = await Promise.all([
    supabase.from("rotas").select("id, nome, cor, ordem").eq("ativo", true).order("ordem").order("criado_em"),
    supabase.from("rota_bairros").select("bairro_chave, rota_id"),
    supabase.from("tutores").select("bairro, cidade, rota_id").eq("ativo", true).limit(5000),
  ]);

  // Bairros dos clientes, juntando as grafias diferentes pela chave.
  const porChave = new Map<string, BairroLinha>();
  let semBairro = 0;
  for (const t of tutores ?? []) {
    const chave = chaveBairro(t.bairro);
    if (!chave) {
      semBairro++;
      continue;
    }
    const linha = porChave.get(chave) ?? { chave, grafias: [], cidades: [], clientes: 0 };
    linha.clientes++;
    const grafia = (t.bairro ?? "").trim();
    if (grafia && !linha.grafias.includes(grafia) && linha.grafias.length < 4) linha.grafias.push(grafia);
    const cidade = (t.cidade ?? "").trim();
    if (cidade && !linha.cidades.includes(cidade) && linha.cidades.length < 2) linha.cidades.push(cidade);
    porChave.set(chave, linha);
  }

  return (
    <RotasView
      rotas={(rotas ?? []) as Rota[]}
      mapa={lerMapa(mapa)}
      bairros={[...porChave.values()].sort((a, b) => b.clientes - a.clientes)}
      semBairro={semBairro}
    />
  );
}
