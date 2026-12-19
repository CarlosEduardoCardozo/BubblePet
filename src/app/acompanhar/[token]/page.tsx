import { acompanharPorToken } from "@/lib/rota-viagem-servidor";
import { AcompanharView } from "./AcompanharView";

export const dynamic = "force-dynamic";

export default async function AcompanharPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <AcompanharView token={token} inicial={await acompanharPorToken(token)} />;
}
