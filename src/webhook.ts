import { createHmac, timingSafeEqual } from "node:crypto";
import { parseSignatureHeader, validarTimestamp } from "./replay-guard.js";

/**
 * Verificação de assinatura de webhook do Mercado Pago (HMAC-SHA256).
 * Docs: https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks
 *
 * Recebe valores primitivos (não um `Request`) de propósito — funciona igual
 * em Next.js route handler, Express, Lambda, etc. Quem consome extrai os
 * headers e repassa aqui.
 */
export function isValidSignature(params: {
  xSignatureHeader: string | null;
  xRequestId: string | null;
  dataId: string;
  secret: string | undefined;
  agora?: number;
}): boolean {
  const { xSignatureHeader, xRequestId, dataId, secret, agora } = params;
  if (!secret) return false;

  const parts = parseSignatureHeader(xSignatureHeader);
  if (!parts.ts || !parts.v1) return false;

  // O HMAC cobre o `ts`, mas nada garante que ele é recente por si só — uma
  // notificação capturada e reenviada depois (ex.: reativar um plano após
  // cancelamento) precisa ser rejeitada pela janela, não só pela assinatura.
  const janela = validarTimestamp(parts.ts, agora);
  if (!janela.valido) return false;

  // manifest no formato exigido pelo MP; data.id alfanumérico vai em minúsculas
  const manifest = `id:${dataId.toLowerCase()};request-id:${xRequestId ?? ""};ts:${parts.ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");

  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

export { JANELA_TIMESTAMP_MS, parseSignatureHeader, validarTimestamp } from "./replay-guard.js";
export type { ResultadoTimestamp } from "./replay-guard.js";
