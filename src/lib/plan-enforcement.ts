export const BILLING_CYCLE_VALUES_SAFE = ['MONTHLY', 'YEARLY'] as const;

export function planQuotaError(message: string): string {
  return `Plan Limit Reached: ${message}`;
}
