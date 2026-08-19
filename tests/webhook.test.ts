import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isValidSignature } from "../src/webhook.js";
import { parseSignatureHeader, validarTimestamp } from "../src/replay-guard.js";

const SECRET = "segredo-de-teste";

function assinar(dataId: string, requestId: string, ts: string, secret = SECRET) {
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  return createHmac("sha256", secret).update(manifest).digest("hex");
}

describe("isValidSignature", () => {
  it("aceita uma assinatura válida e recente", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const v1 = assinar("abc123", "req-1", ts);
    const ok = isValidSignature({
      xSignatureHeader: `ts=${ts},v1=${v1}`,
      xRequestId: "req-1",
      dataId: "abc123",
      secret: SECRET,
    });
    expect(ok).toBe(true);
  });

  it("rejeita sem secret configurado", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const v1 = assinar("abc123", "req-1", ts);
    const ok = isValidSignature({
      xSignatureHeader: `ts=${ts},v1=${v1}`,
      xRequestId: "req-1",
      dataId: "abc123",
      secret: undefined,
    });
    expect(ok).toBe(false);
  });

  it("rejeita assinatura com HMAC errado", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const ok = isValidSignature({
      xSignatureHeader: `ts=${ts},v1=hmacinvalido`,
      xRequestId: "req-1",
      dataId: "abc123",
      secret: SECRET,
    });
    expect(ok).toBe(false);
  });

  it("rejeita timestamp fora da janela (replay)", () => {
    const tsVelho = String(Math.floor(Date.now() / 1000) - 10 * 60); // 10 min atrás
    const v1 = assinar("abc123", "req-1", tsVelho);
    const ok = isValidSignature({
      xSignatureHeader: `ts=${tsVelho},v1=${v1}`,
      xRequestId: "req-1",
      dataId: "abc123",
      secret: SECRET,
    });
    expect(ok).toBe(false);
  });

  it("rejeita header de assinatura ausente", () => {
    const ok = isValidSignature({
      xSignatureHeader: null,
      xRequestId: "req-1",
      dataId: "abc123",
      secret: SECRET,
    });
    expect(ok).toBe(false);
  });
});

describe("parseSignatureHeader", () => {
  it("separa ts e v1", () => {
    expect(parseSignatureHeader("ts=123,v1=abc")).toEqual({ ts: "123", v1: "abc" });
  });

  it("devolve vazio para header nulo", () => {
    expect(parseSignatureHeader(null)).toEqual({});
  });
});

describe("validarTimestamp", () => {
  it("aceita timestamp dentro da janela", () => {
    const agora = 1_700_000_000_000;
    const ts = String(Math.floor(agora / 1000));
    expect(validarTimestamp(ts, agora)).toEqual({ valido: true });
  });

  it("rejeita timestamp ausente", () => {
    expect(validarTimestamp(undefined)).toEqual({ valido: false, motivo: "ausente" });
  });

  it("rejeita timestamp no futuro além da janela", () => {
    const agora = 1_700_000_000_000;
    const tsFuturo = String(Math.floor(agora / 1000) + 10 * 60);
    expect(validarTimestamp(tsFuturo, agora)).toEqual({ valido: false, motivo: "futuro" });
  });
});
