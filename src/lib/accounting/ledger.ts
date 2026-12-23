import { JournalSource, JournalStatus, Prisma, SystemAccountRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { round2, toNum } from '@/lib/money';
import { nextDocumentNumber } from '@/lib/sequence';

export interface JournalLineInput {
  accountId: string;
  description?: string;
  debitForeign?: number;
  creditForeign?: number;
  debitBase: number;
  creditBase: number;
  currencyCode?: string;
  exchangeRate?: number;
  customerId?: string | null;
  supplierId?: string | null;
  branchId?: string | null;
}

export interface PostJournalInput {
  companyId: string;
  entryDate: Date;
  reference?: string;
  description: string;
  sourceType: JournalSource;
  sourceId?: string;
  currencyCode?: string;
  exchangeRate?: number;
  createdById?: string | null;
  approvedById?: string | null;
  status?: JournalStatus;
  reversedEntryId?: string | null;
  lines: JournalLineInput[];
}

export class AccountingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountingError';
  }
}

/**
 * Validates that debits equal credits (base currency) with zero tolerance for unbalanced entries,
 * checks fiscal period status, and posts a double-entry JournalEntry atomically.
 */
export async function postJournalEntry(
  tx: Prisma.TransactionClient,
  input: PostJournalInput
) {
  if (!input.lines || input.lines.length < 2) {
    throw new AccountingError('A journal entry must have at least two lines.');
  }

  const normalizedLines = input.lines
    .map((line, index) => {
      const debitBase = round2(line.debitBase);
      const creditBase = round2(line.creditBase);
      if (debitBase < 0 || creditBase < 0) {
        throw new AccountingError('Debit and credit amounts cannot be negative.');
      }
      if (debitBase > 0 && creditBase > 0) {
        throw new AccountingError('A single journal line cannot have both a debit and a credit.');
      }
      return {
        lineNumber: index + 1,
        accountId: line.accountId,
        description: line.description ?? input.description,
        currencyCode: line.currencyCode ?? input.currencyCode ?? 'USD',
        exchangeRate: line.exchangeRate ?? input.exchangeRate ?? 1,
        debitForeign: round2(line.debitForeign ?? debitBase),
        creditForeign: round2(line.creditForeign ?? creditBase),
        debitBase,
        creditBase,
        customerId: line.customerId ?? null,
        supplierId: line.supplierId ?? null,
        branchId: line.branchId ?? null,
      };
    })
    .filter((l) => l.debitBase > 0 || l.creditBase > 0);

  if (normalizedLines.length < 2) {
    throw new AccountingError('Journal entry must contain at least two non-zero lines.');
  }

  const totalDebit = round2(normalizedLines.reduce((acc, l) => acc + l.debitBase, 0));
  const totalCredit = round2(normalizedLines.reduce((acc, l) => acc + l.creditBase, 0));

  if (Math.abs(totalDebit - totalCredit) > 0.009) {
    throw new AccountingError(
      `Unbalanced journal rejected: Debits (${totalDebit.toFixed(2)}) != Credits (${totalCredit.toFixed(2)})`
    );
  }

  if (totalDebit <= 0) {
    throw new AccountingError('Journal entry total must be greater than zero.');
  }

  // Enforce cross-company GL isolation: every accountId must belong to input.companyId
  const uniqueAccIds = Array.from(new Set(normalizedLines.map((l) => l.accountId)));
  const validAccounts = await tx.account.findMany({
    where: { id: { in: uniqueAccIds }, companyId: input.companyId },
    select: { id: true },
  });
  if (validAccounts.length !== uniqueAccIds.length) {
    throw new AccountingError('Cross-company or invalid GL account ID rejected.');
  }

  // Check fiscal period if configured for entryDate
  const period = await tx.fiscalPeriod.findFirst({
    where: {
      companyId: input.companyId,
      startDate: { lte: input.entryDate },
      endDate: { gte: input.entryDate },
    },
  });

  if (period && period.status === 'CLOSED') {
    throw new AccountingError(`Fiscal period "${period.name}" is closed for posting.`);
  }

  const entryNumber = await nextDocumentNumber(tx, input.companyId, 'JOURNAL');
  const status = input.status ?? 'POSTED';

  const entry = await tx.journalEntry.create({
    data: {
      companyId: input.companyId,
      entryNumber,
      entryDate: input.entryDate,
      periodId: period?.id ?? null,
      reference: input.reference ?? entryNumber,
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      status,
      reversedEntryId: input.reversedEntryId ?? null,
      currencyCode: input.currencyCode ?? 'USD',
      exchangeRate: input.exchangeRate ?? 1,
      totalDebitBase: totalDebit,
      totalCreditBase: totalCredit,
      createdById: input.createdById ?? null,
      approvedById: input.approvedById ?? input.createdById ?? null,
      postedAt: status === 'POSTED' ? new Date() : null,
      lines: {
        create: normalizedLines,
      },
    },
    include: {
      lines: {
        include: { account: true },
      },
    },
  });

  return entry;
}

/**
 * Looks up a required system control account by role (e.g., DEBTORS_CONTROL, VAT_OUTPUT).
 */
const DEFAULT_SYSTEM_ACCOUNTS: Partial<
  Record<SystemAccountRole, { code: string; name: string; type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'COGS' | 'EXPENSE'; isControl: boolean }>
> = {
  CASH_ON_HAND: { code: '1000', name: 'Cash on Hand', type: 'ASSET', isControl: false },
  BANK_DEFAULT: { code: '1010', name: 'Operating Bank Account', type: 'ASSET', isControl: false },
  MOBILE_MONEY_CLEARING: { code: '1030', name: 'Mobile Money Clearing (EcoCash/OneMoney/InnBucks)', type: 'ASSET', isControl: false },
  DEBTORS_CONTROL: { code: '1100', name: 'Debtors Control (AR)', type: 'ASSET', isControl: true },
  INVENTORY_ASSET: { code: '1200', name: 'Inventory Asset', type: 'ASSET', isControl: true },
  ACCUM_DEPRECIATION: { code: '1510', name: 'Accumulated Depreciation', type: 'ASSET', isControl: true },
  CREDITORS_CONTROL: { code: '2000', name: 'Creditors Control (AP)', type: 'LIABILITY', isControl: true },
  GRN_ACCRUAL: { code: '2050', name: 'GRN Accrual Suspense', type: 'LIABILITY', isControl: true },
  VAT_OUTPUT: { code: '2100', name: 'VAT Output Payable', type: 'LIABILITY', isControl: true },
  VAT_INPUT: { code: '2110', name: 'VAT Input Claimable', type: 'ASSET', isControl: true },
  PAYE_PAYABLE: { code: '2200', name: 'PAYE Payable', type: 'LIABILITY', isControl: true },
  NSSA_PAYABLE: { code: '2210', name: 'NSSA Payable', type: 'LIABILITY', isControl: true },
  NET_PAY_PAYABLE: { code: '2220', name: 'Net Salaries Payable', type: 'LIABILITY', isControl: true },
  RETAINED_EARNINGS: { code: '3000', name: 'Owner Capital & Retained Earnings', type: 'EQUITY', isControl: false },
  SALES_REVENUE: { code: '4000', name: 'Sales Revenue', type: 'INCOME', isControl: false },
  COGS: { code: '5000', name: 'Cost of Goods Sold', type: 'COGS', isControl: false },
  INVENTORY_ADJUSTMENT: { code: '5100', name: 'Inventory Adjustments & Shrinkage', type: 'COGS', isControl: false },
  SALARIES_EXPENSE: { code: '6100', name: 'Salaries & Wages Expense', type: 'EXPENSE', isControl: false },
  DEPRECIATION_EXPENSE: { code: '6300', name: 'Depreciation Expense', type: 'EXPENSE', isControl: false },
  FX_GAIN_LOSS: { code: '7100', name: 'Foreign Exchange Gain / Loss', type: 'EXPENSE', isControl: false },
};

export async function getSystemAccount(
  tx: Prisma.TransactionClient,
  companyId: string,
  role: SystemAccountRole
) {
  const account = await tx.account.findFirst({
    where: { companyId, systemRole: role, isActive: true },
  });
  if (account) return account;

  const fallback = DEFAULT_SYSTEM_ACCOUNTS[role];
  if (!fallback) {
    throw new AccountingError(`Missing system control account for role: ${role}`);
  }
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: { baseCurrencyCode: true },
  });
  const codeConflict = await tx.account.findUnique({
    where: { companyId_code: { companyId, code: fallback.code } },
  });
  const code = codeConflict ? `${fallback.code}S` : fallback.code;
  return tx.account.create({
    data: {
      companyId,
      code,
      name: fallback.name,
      type: fallback.type,
      systemRole: role,
      currencyCode: company?.baseCurrencyCode ?? 'USD',
      isControlAccount: fallback.isControl,
    },
  });
}

/**
 * Reverses a posted journal entry by posting an equal-and-opposite REVERSAL journal entry.
 * Posted financial documents are never silently deleted.
 */
export async function reverseJournalEntry(
  tx: Prisma.TransactionClient,
  companyId: string,
  journalEntryId: string,
  userId: string | null,
  reason: string
) {
  const original = await tx.journalEntry.findFirst({
    where: { id: journalEntryId, companyId },
    include: { lines: true },
  });
  if (!original) {
    throw new AccountingError('Original journal entry not found.');
  }
  if (original.status === 'REVERSED') {
    throw new AccountingError('Journal entry has already been reversed.');
  }
  if (original.status !== 'POSTED') {
    throw new AccountingError('Only posted journal entries can be reversed.');
  }

  const reversal = await postJournalEntry(tx, {
    companyId,
    entryDate: new Date(),
    reference: `REV-${original.entryNumber}`,
    description: `Reversal of ${original.entryNumber}: ${reason}`,
    sourceType: 'REVERSAL',
    sourceId: original.id,
    currencyCode: original.currencyCode,
    exchangeRate: toNum(original.exchangeRate),
    createdById: userId,
    reversedEntryId: original.id,
    lines: original.lines.map((l) => ({
      accountId: l.accountId,
      description: `Reversal: ${l.description ?? original.description}`,
      currencyCode: l.currencyCode,
      exchangeRate: toNum(l.exchangeRate),
      debitForeign: toNum(l.creditForeign),
      creditForeign: toNum(l.debitForeign),
      debitBase: toNum(l.creditBase),
      creditBase: toNum(l.debitBase),
      customerId: l.customerId,
      supplierId: l.supplierId,
      branchId: l.branchId,
    })),
  });

  await tx.journalEntry.update({
    where: { id: original.id },
    data: { status: 'REVERSED' },
  });

  return reversal;
}

/**
 * Computes account balances from POSTED journal lines only.
 */
export async function getAccountBalances(
  companyId: string,
  options?: { fromDate?: Date; toDate?: Date }
) {
  const accounts = await prisma.account.findMany({
    where: { companyId },
    orderBy: { code: 'asc' },
  });

  const dateFilter: Prisma.JournalEntryWhereInput = {
    companyId,
    status: 'POSTED',
    ...(options?.fromDate || options?.toDate
      ? {
          entryDate: {
            ...(options.fromDate ? { gte: options.fromDate } : {}),
            ...(options.toDate ? { lte: options.toDate } : {}),
          },
        }
      : {}),
  };

  const grouped = await prisma.journalLine.groupBy({
    by: ['accountId'],
    where: { journalEntry: dateFilter },
    _sum: {
      debitBase: true,
      creditBase: true,
    },
  });

  const totalsMap = new Map(
    grouped.map((g) => [
      g.accountId,
      {
        debit: round2(toNum(g._sum.debitBase)),
        credit: round2(toNum(g._sum.creditBase)),
      },
    ])
  );

  return accounts.map((acc) => {
    const totals = totalsMap.get(acc.id) ?? { debit: 0, credit: 0 };
    const isDebitNormal =
      acc.type === 'ASSET' || acc.type === 'COGS' || acc.type === 'EXPENSE';
    const netBalance = isDebitNormal
      ? round2(totals.debit - totals.credit)
      : round2(totals.credit - totals.debit);
    return {
      ...acc,
      totalDebit: totals.debit,
      totalCredit: totals.credit,
      netBalance,
    };
  });
}
