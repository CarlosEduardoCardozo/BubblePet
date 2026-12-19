import { acompanharPorToken } from "@/lib/rota-viagem-servidor";

/** Público: vale pelo token do link mandado ao tutor. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return Response.json(await acompanharPorToken(token), { headers: { "Cache-Control": "no-store" } });
}
