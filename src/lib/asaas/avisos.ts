import "server-only";

import { DateTime } from "luxon";
import { createAdminClient } from "@/lib/supabase/admin";
import { enviarMensagemWhatsapp } from "@/lib/whatsapp";
import { formatCentavos } from "@/lib/currency";
import { carregarConfig } from "@/lib/retorno/carregar";
import { dentroDaJanela, ZONE } from "@/lib/retorno/calcular";
import { contaDoPetshop, pixQrCode } from "./conta";

/** Quantos dias antes do vencimento a mensalidade é avisada. */
export const DIAS_AVISO_MENSALIDADE = 3;
/** Por rodada (a rotina roda a cada 5 min). */
const LIMITE_POR_RODADA = 20;

export type ResumoAvisosAsaas = { enviados: number; erros: number };

/** Texto da cobrança pro WhatsApp (o Pix copia e cola vai numa mensagem à parte). */
export function textoCobranca(c: {
  tutorNome: string;
  descricao: string | null;
  valorCentavos: number;
  vencimento: string | null;
  invoiceUrl: string | null;
  temPix: boolean;
}): string {
  const primeiroNome = c.tutorNome.split(" ")[0];
  const vence = c.vencimento ? DateTime.fromISO(c.vencimento).toFormat("dd/LL") : null;
  return [
    `Oi, ${primeiroNome}! Segue a cobrança de *${c.descricao ?? "atendimento"}*: *${formatCentavos(c.valorCentavos)}*${vence ? `, vence em ${vence}` : ""}.`,
    c.invoiceUrl ? `💳 Pague por Pix, boleto ou cartão: ${c.invoiceUrl}` : "",
    c.temPix ? "O código Pix copia e cola vai na próxima mensagem." : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Roda junto com a rotina de retorno (a cada 5 min). O Asaas cria a cobrança
 * da mensalidade 40 dias antes do vencimento, com as notificações dele
 * desligadas: quem avisa o tutor é o BubblePet, pelo WhatsApp do petshop,
 * alguns dias antes de vencer e dentro da janela de envio do petshop.
 */
export async function executarAvisosAsaas(agora: DateTime = DateTime.now().setZone(ZONE)): Promise<ResumoAvisosAsaas> {
  const admin = createAdminClient();
  const resumo: ResumoAvisosAsaas = { enviados: 0, erros: 0 };
  const hoje = agora.toISODate()!;
  const limite = agora.plus({ days: DIAS_AVISO_MENSALIDADE }).toISODate()!;

  const { data: cobrancas } = await admin
    .from("cobrancas")
    .select("id, petshop_id, tutor_id, descricao, valor_centavos, vencimento, invoice_url, pix_copia_cola, asaas_payment_id, ambiente")
    .eq("origem", "assinatura")
    .eq("status", "pendente")
    .is("aviso_enviado_em", null)
    .gte("vencimento", hoje)
    .lte("vencimento", limite)
    .order("vencimento")
    .limit(LIMITE_POR_RODADA);

  const podeEnviar = new Map<string, boolean>();
  for (const c of cobrancas ?? []) {
    try {
      if (!podeEnviar.has(c.petshop_id)) {
        const [{ data: petshop }, envio] = await Promise.all([
          admin.from("petshops").select("whatsapp_status").eq("id", c.petshop_id).single(),
          carregarConfig(admin, c.petshop_id),
        ]);
        podeEnviar.set(c.petshop_id, petshop?.whatsapp_status === "conectado" && dentroDaJanela(agora, envio));
      }
      if (!podeEnviar.get(c.petshop_id) || !c.tutor_id) continue;

      // Reserva antes de mandar: duas rodadas ao mesmo tempo não avisam duas vezes.
      const { data: reserva } = await admin
        .from("cobrancas")
        .update({ aviso_enviado_em: new Date().toISOString() })
        .eq("id", c.id)
        .is("aviso_enviado_em", null)
        .select("id");
      if (!reserva?.length) continue;

      const { data: tutor } = await admin
        .from("tutores")
        .select("nome, telefone, ativo")
        .eq("id", c.tutor_id)
        .maybeSingle();
      if (!tutor?.telefone || tutor.ativo === false) continue;

      let pix = c.pix_copia_cola;
      if (!pix) {
        const conta = await contaDoPetshop(c.petshop_id).catch(() => null);
        if (conta && conta.ambiente === c.ambiente) {
          pix = (await pixQrCode(conta, c.asaas_payment_id))?.payload ?? null;
          if (pix) await admin.from("cobrancas").update({ pix_copia_cola: pix }).eq("id", c.id);
        }
      }

      const r = await enviarMensagemWhatsapp({
        petshopId: c.petshop_id,
        tutorId: c.tutor_id,
        numeroE164: tutor.telefone,
        tipo: "fechamento",
        texto: textoCobranca({
          tutorNome: tutor.nome,
          descricao: c.descricao,
          valorCentavos: c.valor_centavos,
          vencimento: c.vencimento,
          invoiceUrl: c.invoice_url,
          temPix: !!pix,
        }),
      });
      if (!r.ok) {
        // WhatsApp do petshop desconectado já é filtrado antes: aqui a falha é
        // quase sempre do número. Não tenta de novo a cada rodada; o erro fica
        // registrado no histórico de mensagens.
        resumo.erros++;
        continue;
      }
      if (pix) {
        await enviarMensagemWhatsapp({
          petshopId: c.petshop_id,
          tutorId: c.tutor_id,
          numeroE164: tutor.telefone,
          tipo: "fechamento",
          texto: pix,
        });
      }
      resumo.enviados++;
    } catch (e) {
      console.error("[asaas] aviso de mensalidade", e);
      resumo.erros++;
    }
  }
  return resumo;
}
