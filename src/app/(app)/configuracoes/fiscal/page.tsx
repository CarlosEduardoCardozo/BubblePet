import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/shared/PageHeader";
import { FiscalForm, type DadosFiscais } from "./FiscalForm";

export const metadata = { title: "Fiscal · BubblePet" };

export default async function FiscalPage() {
  const supabase = await createClient();
  const [{ data: cfg }, { data: petshop }] = await Promise.all([
    supabase.from("petshop_fiscal").select("*").maybeSingle(),
    supabase.from("petshops").select("nome, telefone").single(),
  ]);

  if (!cfg?.liberado) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Notas fiscais" />
        <div className="glass rounded-card p-5 text-sm">
          <p className="font-medium">O módulo fiscal ainda não está ativo para o seu petshop.</p>
          <p className="mt-1 text-muted-foreground">
            Com ele você emite nota de serviço (NFS-e), cupom fiscal (NFC-e) e NF-e direto do BubblePet. Fale com o
            suporte para ativar.
          </p>
        </div>
      </div>
    );
  }

  const dados = cfg as unknown as DadosFiscais;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Notas fiscais"
        description="Dados da empresa, certificado digital e padrões das notas. Tudo é enviado para a Focus NFe ao salvar."
      />
      <FiscalForm dados={dados} nomePetshop={petshop?.nome ?? ""} telefonePetshop={petshop?.telefone ?? ""} />
    </div>
  );
}
