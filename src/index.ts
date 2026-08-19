export {
  createMercadoPagoClient,
  type MercadoPagoClient,
  type Preapproval,
  type PreapprovalStatus,
  type CreatePreapprovalParams,
  type RefundableCharge,
  type RefundResult,
} from "./client.js";

export { decidirAcesso, type DecisaoAcesso, type EntradaAcesso, type MotivoAcesso } from "./access-window.js";

export {
  isValidSignature,
  JANELA_TIMESTAMP_MS,
  parseSignatureHeader,
  validarTimestamp,
  type ResultadoTimestamp,
} from "./webhook.js";

export { encodeExternalReference, decodeExternalReference } from "./external-reference.js";
