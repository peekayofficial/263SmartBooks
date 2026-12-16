import { PayFrequency } from '@prisma/client';
import { round2 } from '@/lib/money';

export interface TaxBand {
  min: number;
  max: number | null; // null = infinity
  rate: number;       // decimal e.g. 0.20 for 20%
  deduction: number;  // cumulative deduction for simplified formula, or computed progressively
}

export interface StatutoryParams {
  nssaEmployeeRate: number;
  nssaEmployerRate: number;
  nssaMonthlyCeilingBase: number;
  aidsLevyRate: number;
  necRate: number;
  taxBands: TaxBand[];
}

export const DEFAULT_ZIMBABWE_USD_TAX_BANDS: TaxBand[] = [
  { min: 0, max: 100, rate: 0, deduction: 0 },
  { min: 100, max: 300, rate: 0.2, deduction: 20 },
  { min: 300, max: 1000, rate: 0.25, deduction: 35 },
  { min: 1000, max: 2000, rate: 0.3, deduction: 85 },
  { min: 2000, max: 3000, rate: 0.35, deduction: 185 },
  { min: 3000, max: null, rate: 0.4, deduction: 335 },
];

export interface PayslipComputeInput {
  payFrequency: PayFrequency;
  basicSalary: number;
  allowances: number;
  bonus: number;
  overtime: number;
  commission: number;
  loanDeduction: number;
  otherDeduction: number;
  statutory: StatutoryParams;
}

export interface PayslipComputeResult {
  grossPay: number;
  nssaEmployee: number;
  nssaEmployer: number;
  taxableIncome: number;
  paye: number;
  aidsLevy: number;
  necDeduction: number;
  totalDeductions: number;
  netPay: number;
}

/**
 * Computes progressive PAYE using Zimbabwe tax bands.
 * Note: Weekly runs prorate monthly brackets by (12 / 52).
 */
export function calculateZimbabwePayroll(input: PayslipComputeInput): PayslipComputeResult {
  const periodFactor = input.payFrequency === 'WEEKLY' ? 12 / 52 : 1;

  const grossPay = round2(
    input.basicSalary +
      input.allowances +
      input.bonus +
      input.overtime +
      input.commission
  );

  // NSSA is calculated on insurable earnings (basic salary capped at monthly ceiling * periodFactor)
  const nssaCeiling = round2(input.statutory.nssaMonthlyCeilingBase * periodFactor);
  const insurableEarnings = Math.min(Math.max(0, input.basicSalary), nssaCeiling);
  const nssaEmployee = round2(insurableEarnings * input.statutory.nssaEmployeeRate);
  const nssaEmployer = round2(insurableEarnings * input.statutory.nssaEmployerRate);

  // In Zimbabwe, NSSA employee contribution is tax-deductible before PAYE
  const taxableIncome = round2(Math.max(0, grossPay - nssaEmployee));

  // Normalize to monthly equivalent for progressive band lookup, then scale back
  const monthlyEquivTaxable = periodFactor > 0 ? taxableIncome / periodFactor : taxableIncome;
  let monthlyPaye = 0;
  const sortedBands = [...input.statutory.taxBands].sort((a, b) => a.min - b.min);
  for (const band of sortedBands) {
    const upper = band.max ?? Infinity;
    if (monthlyEquivTaxable > band.min) {
      const taxableInBand = Math.min(monthlyEquivTaxable, upper) - band.min;
      monthlyPaye += taxableInBand * band.rate;
    }
  }

  const paye = round2(Math.max(0, monthlyPaye * periodFactor));
  const aidsLevy = round2(paye * input.statutory.aidsLevyRate);
  const necDeduction = round2(input.basicSalary * (input.statutory.necRate || 0));

  const totalDeductions = round2(
    paye +
      aidsLevy +
      nssaEmployee +
      necDeduction +
      Math.max(0, input.loanDeduction) +
      Math.max(0, input.otherDeduction)
  );

  const netPay = round2(Math.max(0, grossPay - totalDeductions));

  return {
    grossPay,
    nssaEmployee,
    nssaEmployer,
    taxableIncome,
    paye,
    aidsLevy,
    necDeduction,
    totalDeductions,
    netPay,
  };
}
