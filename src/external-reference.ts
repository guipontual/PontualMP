/**
 * `external_reference` carrega o id do usuário junto do plano, pro webhook
 * saber o que ativar sem precisar de outra consulta. Convenção provada em
 * produção: `"<userId>:<plano>"`.
 */

export function encodeExternalReference(userId: string, plan: string): string {
  return `${userId}:${plan}`;
}

/**
 * @param defaultPlan usado quando a referência não tem sufixo de plano —
 *   cobre assinaturas antigas criadas antes de a codificação incluir o plano.
 */
export function decodeExternalReference<Plan extends string>(
  ref: string,
  defaultPlan: Plan,
  isValidPlan: (valor: string) => valor is Plan,
): { userId: string; plan: Plan } {
  const [userId, planRaw] = ref.split(":");
  const plan = planRaw && isValidPlan(planRaw) ? planRaw : defaultPlan;
  return { userId, plan };
}
