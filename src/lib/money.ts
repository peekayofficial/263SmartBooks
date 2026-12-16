export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function round4(val: number): number {
  return Math.round((val + Number.EPSILON) * 10000) / 10000;
}

export function toNum(val: unknown): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const parsed = Number(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

export interface LineCalcInput {
  qty: number;
  unitPrice: number;
  discountPct: number;
  taxRate: number;
  pricingMode: 'EXCLUSIVE' | 'INCLUSIVE';
  overallDiscountPct?: number;
}

export interface LineCalcResult {
  lineSubtotalExcl: number;
  lineTax: number;
  lineTotalIncl: number;
}

/**
 * Computes line subtotal (exclusive of VAT), VAT amount, and line total (inclusive).
 * Supports both tax-exclusive and tax-inclusive unit pricing cleanly.
 */
export function calculateDocumentLine(input: LineCalcInput): LineCalcResult {
  const qty = Math.max(0, input.qty);
  const price = Math.max(0, input.unitPrice);
  const lineDisc = Math.min(100, Math.max(0, input.discountPct || 0));
  const docDisc = Math.min(100, Math.max(0, input.overallDiscountPct || 0));
  const taxRate = Math.max(0, input.taxRate || 0);

  const gross = qty * price;
  const afterLineDisc = gross * (1 - lineDisc / 100);
  const afterAllDisc = afterLineDisc * (1 - docDisc / 100);

  if (input.pricingMode === 'INCLUSIVE') {
    const lineTotalIncl = round2(afterAllDisc);
    const divisor = 1 + taxRate / 100;
    const lineSubtotalExcl = round2(divisor > 0 ? lineTotalIncl / divisor : lineTotalIncl);
    const lineTax = round2(lineTotalIncl - lineSubtotalExcl);
    return { lineSubtotalExcl, lineTax, lineTotalIncl };
  }

  const lineSubtotalExcl = round2(afterAllDisc);
  const lineTax = round2(lineSubtotalExcl * (taxRate / 100));
  const lineTotalIncl = round2(lineSubtotalExcl + lineTax);
  return { lineSubtotalExcl, lineTax, lineTotalIncl };
}

export function formatMoney(amount: number | string, currencyCode = 'USD'): string {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  const safe = Number.isFinite(num) ? num : 0;
  const symbols: Record<string, string> = {
    USD: '$',
    ZIG: 'ZiG ',
    ZiG: 'ZiG ',
    ZAR: 'R',
    GBP: '£',
    EUR: '€',
  };
  const prefix = symbols[currencyCode] ?? `${currencyCode} `;
  const absFormatted = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-${prefix}${absFormatted}` : `${prefix}${absFormatted}`;
}
