/**
 * Proteção contra replay de webhook. Funções puras, sem I/O — testáveis sem
 * rede nem banco, e reutilizáveis em qualquer runtime (Next.js, Express, etc).
 */

/** Janela aceita para o timestamp assinado. Fora dela, a notificação é velha. */
export const JANELA_TIMESTAMP_MS = 5 * 60 * 1000;

export type ResultadoTimestamp =
  | { valido: true }
  | { valido: false; motivo: "ausente" | "invalido" | "expirado" | "futuro" };

/**
 * O manifesto do Mercado Pago inclui `ts`, e o HMAC cobre esse valor — mas
 * isso sozinho não garante que a notificação é recente. Sem checar a janela,
 * uma notificação legítima capturada continua válida para sempre.
 *
 * Rejeita também timestamp muito no futuro: relógio adiantado do atacante não
 * pode comprar validade extra.
 */
export function validarTimestamp(
  ts: string | undefined,
  agora: number = Date.now(),
  janelaMs: number = JANELA_TIMESTAMP_MS,
): ResultadoTimestamp {
  if (!ts) return { valido: false, motivo: "ausente" };

  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return { valido: false, motivo: "invalido" };

  // o MP envia em segundos; aceita milissegundos por robustez
  const ms = n > 1e12 ? n : n * 1000;
  const delta = agora - ms;

  if (delta > janelaMs) return { valido: false, motivo: "expirado" };
  if (delta < -janelaMs) return { valido: false, motivo: "futuro" };

  return { valido: true };
}

/** Quebra o header `x-signature` do MP (`ts=...,v1=...`) em partes. */
export function parseSignatureHeader(header: string | null): Record<string, string> {
  if (!header) return {};
  const partes: Record<string, string> = {};
  for (const pedaco of header.split(",")) {
    const idx = pedaco.indexOf("=");
    if (idx <= 0) continue;
    const chave = pedaco.slice(0, idx).trim();
    const valor = pedaco.slice(idx + 1).trim();
    if (chave) partes[chave] = valor;
  }
  return partes;
}
