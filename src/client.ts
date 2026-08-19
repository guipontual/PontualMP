/**
 * Cliente mínimo da API de assinaturas (preapproval) do Mercado Pago.
 * Docs: https://www.mercadopago.com.br/developers/pt/reference/subscriptions/_preapproval/post
 *
 * Sem framework, sem `server-only`, sem banco — cada projeto decide onde
 * chamar isto (route handler, server action, job) e como persistir o
 * resultado no seu próprio schema.
 */

const MP_API = "https://api.mercadopago.com";

export type PreapprovalStatus = "pending" | "authorized" | "paused" | "cancelled";

// Campos opcionais porque o payload do MP varia por estado e não é validado
// em runtime — deixá-los opcionais faz o typecheck exigir tratamento de
// undefined em quem usa, em vez de confiar numa forma que pode não vir.
export type Preapproval = {
  id: string;
  status: PreapprovalStatus;
  external_reference: string;
  init_point: string; // URL de checkout pro assinante
  /** ISO. Data da próxima cobrança — base da janela de acesso ao cancelar. */
  next_payment_date?: string | null;
  auto_recurring?: {
    frequency?: number;
    frequency_type?: "days" | "months";
    transaction_amount?: number;
    currency_id?: string;
  } | null;
  /** ISO. "assinante desde" */
  date_created?: string | null;
};

export type RefundableCharge = {
  paymentId: number; // id que a API de refund exige — diferente do id da tentativa de cobrança
  amount: number;
  dateCreated: string;
  statusDetail: string;
};

type AuthorizedPaymentSearchItem = {
  date_created: string;
  transaction_amount: number;
  payment: { id: number; status: string; status_detail: string } | null;
};

export type RefundResult = {
  id: number;
  payment_id: number;
  amount: number;
  status: string;
};

export type CreatePreapprovalParams = {
  /** Vai para `external_reference` — quem consome decide o formato (ex.: `"<userId>:<plano>"`). */
  externalReference: string;
  reason: string;
  payerEmail: string;
  backUrl: string;
  transactionAmount: number;
  currencyId?: string;
  frequency?: number;
  frequencyType?: "days" | "months";
};

/**
 * Cria um cliente ligado a um access token. Uma instância por token — não há
 * estado global, então dá para ter um client de teste e um de produção no
 * mesmo processo sem cruzar credencial.
 */
export function createMercadoPagoClient(accessToken: string) {
  function headers(extra?: Record<string, string>) {
    return { Authorization: `Bearer ${accessToken}`, ...extra };
  }

  async function createPreapproval(params: CreatePreapprovalParams): Promise<Preapproval> {
    const res = await fetch(`${MP_API}/preapproval`, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        reason: params.reason,
        external_reference: params.externalReference,
        payer_email: params.payerEmail,
        back_url: params.backUrl,
        auto_recurring: {
          frequency: params.frequency ?? 1,
          frequency_type: params.frequencyType ?? "months",
          transaction_amount: params.transactionAmount,
          currency_id: params.currencyId ?? "BRL",
        },
      }),
    });
    if (!res.ok) {
      // não logar o body inteiro: pode ecoar o e-mail do pagador (LGPD)
      throw new Error(`Mercado Pago preapproval falhou (${res.status})`);
    }
    return res.json();
  }

  /** Quantas páginas de busca varrer antes de desistir. */
  const MAX_PAGINAS = 5;
  const POR_PAGINA = 50;

  /**
   * Procura uma assinatura ainda não paga com o `externalReference` dado.
   *
   * Sem isto, cada clique em "Assinar" cria uma assinatura nova: duas abas ou
   * um duplo clique geram duas, e se só um id de assinatura for guardado por
   * usuário, a segunda vira uma recorrência órfã cobrando todo mês sem
   * aparecer em lugar nenhum.
   *
   * ATENÇÃO — `/preapproval/search` IGNORA o filtro `external_reference` do
   * lado do servidor (verificado contra a API: buscar por uma referência
   * inexistente devolve exatamente o mesmo conjunto que buscar pela
   * referência real). O filtro é sempre reconferido aqui, no cliente —
   * confiar no que o servidor devolve faria esta função achar a pendência de
   * QUALQUER usuário, não a do `externalReference` pedido.
   *
   * Ignora pendências antigas (link pode ter expirado do lado do MP) e
   * devolve `null` em qualquer falha — é otimização, não pode derrubar o
   * checkout.
   */
  async function findPendingPreapproval(
    externalReference: string,
    selecionarPendente: (
      resultados: Preapproval[],
      externalReference: string,
      agora: Date,
    ) => Preapproval | null,
    agora: Date = new Date(),
  ): Promise<Preapproval | null> {
    try {
      for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
        const res = await fetch(
          `${MP_API}/preapproval/search?status=pending&limit=${POR_PAGINA}&offset=${pagina * POR_PAGINA}`,
          { headers: headers() },
        );
        if (!res.ok) return null;

        const body = (await res.json()) as {
          results?: Preapproval[];
          paging?: { total?: number };
        };
        const resultados = body.results ?? [];
        if (resultados.length === 0) return null;

        const achado = selecionarPendente(resultados, externalReference, agora);
        if (achado) return achado;

        // Sem filtro no servidor, o conjunto é tudo que a conta tem: paginar
        // é a única forma de não perder a pendência certa.
        const total = body.paging?.total ?? 0;
        if ((pagina + 1) * POR_PAGINA >= total) return null;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function getPreapproval(id: string): Promise<Preapproval> {
    const res = await fetch(`${MP_API}/preapproval/${id}`, { headers: headers() });
    if (!res.ok) throw new Error(`Mercado Pago GET preapproval falhou (${res.status})`);
    return res.json();
  }

  // Impede nova cobrança no próximo ciclo — reembolsar um pagamento não
  // cancela a assinatura recorrente sozinho, isso precisa ser pedido à parte.
  async function cancelPreapproval(preapprovalId: string): Promise<void> {
    const res = await fetch(`${MP_API}/preapproval/${preapprovalId}`, {
      method: "PUT",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ status: "cancelled" }),
    });
    if (!res.ok) throw new Error(`Mercado Pago cancelamento de preapproval falhou (${res.status})`);
  }

  // MP não expõe payment_id em nenhum campo salvo do lado de quem consome —
  // busca sob demanda usando o preapproval_id já persistido.
  async function findRefundableCharges(preapprovalId: string): Promise<RefundableCharge[]> {
    const res = await fetch(
      `${MP_API}/authorized_payments/search?preapproval_id=${encodeURIComponent(preapprovalId)}`,
      { headers: headers() },
    );
    if (!res.ok) throw new Error(`Mercado Pago busca de cobranças falhou (${res.status})`);
    const body = (await res.json()) as { results?: AuthorizedPaymentSearchItem[] };
    return (body.results ?? [])
      .filter((r) => r.payment?.status === "approved")
      .map((r) => ({
        paymentId: r.payment!.id,
        amount: r.transaction_amount,
        dateCreated: r.date_created,
        statusDetail: r.payment!.status_detail,
      }));
  }

  // X-Idempotency-Key: reenvio da mesma chave (retry de rede, duplo clique no
  // MESMO form renderizado) devolve o resultado já processado em vez de
  // reembolsar duas vezes. Corpo vazio = reembolso total.
  async function refundPayment(paymentId: number, idempotencyKey: string): Promise<RefundResult> {
    const res = await fetch(`${MP_API}/v1/payments/${paymentId}/refunds`, {
      method: "POST",
      headers: headers({ "X-Idempotency-Key": idempotencyKey }),
    });
    if (!res.ok) {
      // não logar o body inteiro: pode ecoar dado do pagador (LGPD)
      const body = await res.json().catch(() => null);
      const reason = body?.message ?? body?.cause?.[0]?.description ?? `status ${res.status}`;
      throw new Error(`Mercado Pago refund falhou: ${reason}`);
    }
    return res.json();
  }

  return {
    createPreapproval,
    findPendingPreapproval,
    getPreapproval,
    cancelPreapproval,
    findRefundableCharges,
    refundPayment,
  };
}

export type MercadoPagoClient = ReturnType<typeof createMercadoPagoClient>;
