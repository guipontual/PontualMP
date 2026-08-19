import { describe, expect, it } from "vitest";
import { decidirAcesso } from "../src/access-window.js";

/**
 * Esta regra decide quanto acesso pago fica valendo depois que o Mercado Pago
 * avisa uma mudança de assinatura. Errar para um lado corta quem pagou o
 * ciclo; para o outro, entrega plano pago de graça.
 */
type Plan = "free" | "premium" | "pro";
const isPaidPlan = (v: string | null | undefined): v is Plan => v === "premium" || v === "pro";

const AGORA = new Date("2026-08-10T12:00:00Z");
const DAQUI_20_DIAS = "2026-08-30T12:00:00Z";
const DAQUI_5_DIAS = "2026-08-15T12:00:00Z";
const ONTEM = "2026-08-09T12:00:00Z";

const base = {
  planoDaAssinatura: "premium" as Plan,
  planoAtual: "premium" as Plan,
  expiraAtual: null,
  nextPaymentDate: null,
};

function decidir(entrada: Parameters<typeof decidirAcesso<Plan>>[0]) {
  return decidirAcesso(entrada, "free", isPaidPlan, AGORA);
}

describe("decidirAcesso", () => {
  it("assinatura ativa concede o plano sem expiração", () => {
    const d = decidir({ ...base, status: "authorized", nextPaymentDate: DAQUI_20_DIAS });
    expect(d).toMatchObject({ plan: "premium", planExpiresAt: null, deveGravar: true });
  });

  it("ativa limpa janela deixada por cancelamento anterior (reassinou)", () => {
    const d = decidir({ ...base, status: "authorized", expiraAtual: DAQUI_5_DIAS });
    expect(d.planExpiresAt).toBeNull();
    expect(d.deveGravar).toBe(true);
  });

  it("pausada (cartão falhou) corta o acesso na hora", () => {
    const d = decidir({ ...base, status: "paused", expiraAtual: DAQUI_20_DIAS });
    expect(d).toMatchObject({ plan: "free", planExpiresAt: null, motivo: "pausada_corta_agora" });
    expect(d.deveGravar).toBe(true);
  });

  it("pendente não grava nada", () => {
    const d = decidir({ ...base, status: "pending" });
    expect(d.deveGravar).toBe(false);
  });

  it("cancelada mantém o plano até a próxima cobrança", () => {
    const d = decidir({ ...base, status: "cancelled", nextPaymentDate: DAQUI_20_DIAS });
    expect(d.plan).toBe("premium");
    expect(d.planExpiresAt).toBe(new Date(DAQUI_20_DIAS).toISOString());
    expect(d.motivo).toBe("cancelada_acesso_ate_fim_do_ciclo");
  });

  it("cancelada com próxima cobrança no passado corta agora", () => {
    const d = decidir({ ...base, status: "cancelled", nextPaymentDate: ONTEM });
    expect(d).toMatchObject({ plan: "free", motivo: "cancelada_sem_janela_corta_agora" });
  });

  it("cancelada sem data do MP aproveita a janela que já existia", () => {
    const d = decidir({ ...base, status: "cancelled", expiraAtual: DAQUI_20_DIAS });
    expect(d.planExpiresAt).toBe(new Date(DAQUI_20_DIAS).toISOString());
    expect(d.plan).toBe("premium");
  });

  it("cancelada sem data nenhuma corta agora", () => {
    const d = decidir({ ...base, status: "cancelled" });
    expect(d).toMatchObject({ plan: "free", planExpiresAt: null, deveGravar: true });
  });

  // A garantia que torna o webhook idempotente: um evento atrasado nunca
  // pode encolher o acesso que a ação do usuário já concedeu.
  it("nunca encurta uma janela já concedida", () => {
    const d = decidir({
      ...base,
      status: "cancelled",
      expiraAtual: DAQUI_20_DIAS,
      nextPaymentDate: DAQUI_5_DIAS,
    });
    expect(d.planExpiresAt).toBe(new Date(DAQUI_20_DIAS).toISOString());
  });

  it("não regrava quando o estado já é exatamente o decidido", () => {
    const d = decidir({
      ...base,
      status: "cancelled",
      expiraAtual: DAQUI_20_DIAS,
      nextPaymentDate: DAQUI_20_DIAS,
    });
    expect(d.deveGravar).toBe(false);
  });

  it("data inválida é tratada como ausente", () => {
    const d = decidir({ ...base, status: "cancelled", nextPaymentDate: "não é data" });
    expect(d.plan).toBe("free");
  });

  it("preserva o plano pro quando o perfil já era pro", () => {
    const d = decidir({
      ...base,
      planoAtual: "pro",
      planoDaAssinatura: "pro",
      status: "cancelled",
      nextPaymentDate: DAQUI_5_DIAS,
    });
    expect(d.plan).toBe("pro");
  });
});
