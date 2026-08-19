# PontualMP

Cliente e regras de assinatura (preapproval) do Mercado Pago, extraídos da
integração em produção do [achou.app](https://achou.app). Sem framework, sem
banco, sem `server-only` — decide o "o quê", não o "onde": cada projeto que
usar isto escolhe onde chamar (route handler, server action, job) e como
persistir o resultado no seu próprio schema.

O que este pacote **não** faz: não guarda estado, não fala com seu banco, não
sabe o nome dos seus planos. Ele te dá os pedaços difíceis de acertar —
assinatura de webhook, proteção contra replay, e a decisão de quanto acesso
manter quando uma assinatura muda de estado — já testados contra bugs reais
de produção (veja "Por que existe" abaixo).

## Instalação

Ainda sem publicação no npm — instale direto do GitHub:

```bash
npm install github:guipontual/PontualMP
```

## Uso

### 1. Cliente da API (criar, buscar, cancelar, reembolsar)

```ts
import { createMercadoPagoClient, encodeExternalReference } from "pontualmp";

const mp = createMercadoPagoClient(process.env.MP_ACCESS_TOKEN!);

const preapproval = await mp.createPreapproval({
  externalReference: encodeExternalReference(userId, "premium"),
  reason: "Meu Produto Premium",
  payerEmail: user.email,
  backUrl: "https://meuapp.com/conta",
  transactionAmount: 39.9, // BRL
});

// preapproval.init_point é a URL de checkout — redirecione o usuário pra lá
```

`findPendingPreapproval` evita criar uma assinatura duplicada quando o
usuário clica "Assinar" duas vezes (a busca da API do MP ignora o filtro de
`external_reference` do lado do servidor — este cliente reconfere no lado de
quem chama). Você passa a função que decide qual resultado é "o pendente
certo" para o seu `externalReference`:

```ts
const pendente = await mp.findPendingPreapproval(externalReference, (resultados, ref) =>
  resultados.find((r) => r.external_reference === ref) ?? null,
);
```

### 2. Verificar a assinatura do webhook

```ts
import { isValidSignature } from "pontualmp";

// dentro do seu route handler / endpoint de webhook
const ok = isValidSignature({
  xSignatureHeader: request.headers.get("x-signature"),
  xRequestId: request.headers.get("x-request-id"),
  dataId: url.searchParams.get("data.id")!,
  secret: process.env.MP_WEBHOOK_SECRET,
});

if (!ok) return Response.json({ error: "assinatura inválida" }, { status: 401 });
```

Isso já rejeita notificações fora de uma janela de 5 minutos — sem essa
checagem, uma notificação legítima capturada continua válida pra sempre, o
que reabriria uma assinatura cancelada se alguém reenviasse o payload depois.

### 3. Decidir o acesso quando a assinatura muda de estado

```ts
import { decidirAcesso } from "pontualmp";

type Plan = "free" | "premium" | "pro";
const isPaidPlan = (v: string | null | undefined): v is Plan => v === "premium" || v === "pro";

const decisao = decidirAcesso(
  {
    status: preapproval.status, // "authorized" | "paused" | "cancelled" | "pending"
    planoDaAssinatura: plan,
    planoAtual: user.plan,
    expiraAtual: user.planExpiresAt,
    nextPaymentDate: preapproval.next_payment_date,
  },
  "free", // plano quando o acesso pago cai
  isPaidPlan,
);

if (decisao.deveGravar) {
  await db.users.update(userId, { plan: decisao.plan, planExpiresAt: decisao.planExpiresAt });
}
```

Regra codificada aqui: quem **cancela** já pagou o ciclo corrente, então
mantém o plano até a próxima cobrança; quem foi **pausado** (cartão recusado)
perde o acesso na hora. A função nunca encurta uma janela de acesso já
concedida — é isso que torna reprocessar o mesmo webhook seguro.

### 4. Reembolso (idempotente)

```ts
import { randomUUID } from "node:crypto";

const cobrancas = await mp.findRefundableCharges(preapprovalId);
await mp.refundPayment(cobrancas[0].paymentId, randomUUID());
```

A chave de idempotência garante que reenviar a mesma requisição (retry de
rede, duplo clique) não reembolsa duas vezes.

## Por que existe

Extraído da integração de assinaturas do achou.app depois de bugs reais em
produção que valem a pena não repetir:

- **Busca de pendência ignorando filtro do servidor** — `/preapproval/search`
  aceita `external_reference` na URL mas ignora silenciosamente; sem
  reconferir no cliente, `findPendingPreapproval` devolvia a pendência de
  outro usuário.
- **Replay de webhook** — a assinatura HMAC cobre o timestamp, mas nada
  validava se ele era recente; sem essa janela, uma notificação capturada
  reativava uma assinatura já cancelada.
- **Janela de acesso encurtada por evento atrasado** — sem a regra de "nunca
  encurtar", processar o mesmo webhook duas vezes (ou fora de ordem) podia
  cortar acesso que já tinha sido concedido.

Cada um desses tem um teste correspondente em `tests/`.

## Desenvolvimento

```bash
npm install
npm test
npm run build
```

## Licença

Uso interno (Guilherme Pontual). Sem licença de redistribuição definida.
