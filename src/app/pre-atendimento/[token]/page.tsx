import { CheckCircle2, Clock, PawPrint } from "lucide-react";
import { fichaPorToken } from "@/lib/pre-atendimento-servidor";
import { formatPhoneBR } from "@/lib/phone";
import { FichaForm } from "./FichaForm";

export const dynamic = "force-dynamic";

function Aviso({ icone, titulo, texto }: { icone: React.ReactNode; titulo: string; texto: string }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">{icone}</span>
      <h1 className="text-xl font-semibold">{titulo}</h1>
      <p className="text-sm text-muted-foreground">{texto}</p>
    </main>
  );
}

export default async function PreAtendimentoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ficha = await fichaPorToken(token);

  if (ficha.estado === "respondida") {
    return (
      <Aviso
        icone={<CheckCircle2 size={26} />}
        titulo="Ficha já enviada"
        texto={`Recebemos seus dados${ficha.petshopNome ? ` no ${ficha.petshopNome}` : ""}. Até breve!`}
      />
    );
  }
  if (ficha.estado !== "aberta") {
    return (
      <Aviso
        icone={<Clock size={26} />}
        titulo="Link indisponível"
        texto="Este link de pré-atendimento venceu ou foi cancelado. Peça um novo ao petshop."
      />
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 pb-12 pt-6">
      <header className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-[14px] bg-primary text-primary-foreground shadow-sm">
          <PawPrint size={22} />
        </span>
        <div className="flex flex-col">
          <span className="text-xs font-medium uppercase tracking-wide text-primary">{ficha.petshopNome}</span>
          <h1 className="text-xl font-semibold leading-tight">Ficha de pré-atendimento</h1>
          <span className="text-xs text-muted-foreground">Leva uns 2 minutos. Assim já deixamos tudo pronto para o seu pet.</span>
        </div>
      </header>
      <FichaForm
        token={token}
        nomeInicial={ficha.nomeCliente ?? ""}
        telefoneInicial={ficha.telefone ? formatPhoneBR(ficha.telefone) : ""}
        petshopNome={ficha.petshopNome}
      />
    </main>
  );
}
