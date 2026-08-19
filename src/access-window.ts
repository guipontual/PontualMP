/**
 * Decide o acesso que fica valendo quando o Mercado Pago avisa que uma
 * assinatura mudou de estado.
 *
 * Regra do negócio: quem CANCELA já pagou o ciclo corrente, então mantém o
 * plano até a data da próxima cobrança. Quem foi PAUSADO (o cartão falhou e o
 * MP desistiu de tentar) não pagou — perde o acesso na hora.
 *
 * Não assume cron nem job pra "vencer" o acesso: quem consome já deve
 * rebaixar o plano quando `planExpiresAt` estiver no passado, no momento da
 * LEITURA. Conceder a janela aqui é só devolver a data e manter o `plan`.
 *
 * Puro de propósito: testável sem rede nem banco.
 */

export type MotivoAcesso =
  | "assinatura_ativa"
  | "cancelada_acesso_ate_fim_do_ciclo"
  | "cancelada_sem_janela_corta_agora"
  | "pausada_corta_agora"
  | "sem_mudanca";

export type DecisaoAcesso<Plan extends string> = {
  /** valor a persistir como plano do usuário */
  plan: Plan;
  /** valor a persistir como expiração (ISO); null = não expira */
  planExpiresAt: string | null;
  motivo: MotivoAcesso;
  /** false = não escrever nada — nada mudou */
  deveGravar: boolean;
};

export type EntradaAcesso<Plan extends string> = {
  status: "pending" | "authorized" | "paused" | "cancelled";
  /** plano que a assinatura concede (extraído do external_reference) */
  planoDaAssinatura: Plan;
  /** plano atual persistido */
  planoAtual: Plan | string | null | undefined;
  /** expiração atual persistida */
  expiraAtual: string | Date | null | undefined;
  /** preapproval.next_payment_date vindo do MP */
  nextPaymentDate: string | Date | null | undefined;
};

/** Devolve a data só se for parseável E estiver no futuro. */
function futuroOuNulo(valor: string | Date | null | undefined, agora: Date): Date | null {
  if (!valor) return null;
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime()) || data <= agora) return null;
  return data;
}

/**
 * @param freePlan valor a usar quando o acesso pago cai (ex.: `"free"`).
 * @param isPaidPlan diz se um valor de plano (possivelmente vindo do banco,
 *   por isso `string`) é um plano pago reconhecido — evita gravar um plano
 *   inválido/legado como se fosse válido.
 */
export function decidirAcesso<Plan extends string>(
  entrada: EntradaAcesso<Plan>,
  freePlan: Plan,
  isPaidPlan: (valor: string | null | undefined) => valor is Plan,
  agora: Date = new Date(),
): DecisaoAcesso<Plan> {
  const { status, planoDaAssinatura, planoAtual, expiraAtual, nextPaymentDate } = entrada;

  if (status === "authorized") {
    // o null também limpa uma janela deixada por cancelamento anterior:
    // é o reset de "reassinou".
    return {
      plan: planoDaAssinatura,
      planExpiresAt: null,
      motivo: "assinatura_ativa",
      deveGravar: true,
    };
  }

  if (status === "paused") {
    return { plan: freePlan, planExpiresAt: null, motivo: "pausada_corta_agora", deveGravar: true };
  }

  if (status === "pending") {
    return {
      plan: isPaidPlan(planoAtual) ? planoAtual : freePlan,
      planExpiresAt: null,
      motivo: "sem_mudanca",
      deveGravar: false,
    };
  }

  // --- cancelled ---
  const janelaAtual = futuroOuNulo(expiraAtual, agora);
  const janelaMp = futuroOuNulo(nextPaymentDate, agora);

  if (!janelaAtual && !janelaMp) {
    // Sem data utilizável, corta. Se a próxima cobrança já venceu e não
    // aconteceu, o ciclo pago acabou — conceder "+N dias a partir de agora"
    // daria acesso de graça a quem cancelou depois de uma falha de cobrança.
    return {
      plan: freePlan,
      planExpiresAt: null,
      motivo: "cancelada_sem_janela_corta_agora",
      deveGravar: true,
    };
  }

  // NUNCA encurtar uma janela já concedida — é o que torna o webhook
  // idempotente: um evento atrasado nunca piora o estado, só mantém ou amplia.
  const candidatos = [janelaAtual, janelaMp].filter((d): d is Date => d !== null);
  const final = new Date(Math.max(...candidatos.map((d) => d.getTime())));
  const plan: Plan = isPaidPlan(planoAtual) ? planoAtual : planoDaAssinatura;

  const jaEstaAssim =
    janelaAtual !== null && janelaAtual.getTime() === final.getTime() && planoAtual === plan;

  return {
    plan,
    planExpiresAt: final.toISOString(),
    motivo: "cancelada_acesso_ate_fim_do_ciclo",
    deveGravar: !jaEstaAssim,
  };
}
