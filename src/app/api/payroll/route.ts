import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { LeaveType, PayFrequency } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireModuleAuth } from '@/lib/auth';
import { nextDocumentNumber } from '@/lib/sequence';
import {
  calculateZimbabwePayroll,
  DEFAULT_ZIMBABWE_USD_TAX_BANDS,
  type TaxBand,
} from '@/lib/accounting/payroll';
import { getSystemAccount, postJournalEntry } from '@/lib/accounting/ledger';
import { recordAudit } from '@/lib/audit';
import { round2, toNum } from '@/lib/money';
import { handleApiError } from '@/lib/api-utils';

export async function GET() {
  try {
    const ctx = await requireModuleAuth('PAYROLL', 'VIEW');
    const [employees, statutoryConfigs, runs, loans, leaveRequests] = await Promise.all([
      prisma.employee.findMany({
        where: { companyId: ctx.company.id },
        include: { branch: { select: { id: true, code: true, name: true } } },
        orderBy: { employeeNumber: 'asc' },
      }),
      prisma.payrollStatutoryConfig.findMany({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { effectiveFrom: 'desc' },
      }),
      prisma.payrollRun.findMany({
        where: { companyId: ctx.company.id },
        include: {
          payslips: {
            include: {
              employee: {
                select: {
                  id: true,
                  employeeNumber: true,
                  firstName: true,
                  lastName: true,
                  department: true,
                  jobTitle: true,
                  nssaNumber: true,
                  tin: true,
                  bankName: true,
                  bankAccountNumber: true,
                },
              },
            },
          },
        },
        orderBy: { periodEnd: 'desc' },
        take: 30,
      }),
      prisma.employeeLoan.findMany({
        where: { companyId: ctx.company.id },
        include: { employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.leaveRequest.findMany({
        where: { companyId: ctx.company.id },
        include: { employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const config = statutoryConfigs[0] ?? null;

    return NextResponse.json({
      employees: employees.map((e) => ({
        ...e,
        basicSalaryBase: Number(e.basicSalaryBase),
        housingAllowanceBase: Number(e.housingAllowanceBase),
        transportAllowanceBase: Number(e.transportAllowanceBase),
        otherAllowanceBase: Number(e.otherAllowanceBase),
        annualLeaveBalance: Number(e.annualLeaveBalance),
        sickLeaveBalance: Number(e.sickLeaveBalance),
      })),
      statutoryConfig: config
        ? {
            ...config,
            nssaEmployeeRate: Number(config.nssaEmployeeRate),
            nssaEmployerRate: Number(config.nssaEmployerRate),
            nssaMonthlyCeilingBase: Number(config.nssaMonthlyCeilingBase),
            aidsLevyRate: Number(config.aidsLevyRate),
            necRate: Number(config.necRate),
          }
        : null,
      runs: runs.map((r) => ({
        ...r,
        totalGrossBase: Number(r.totalGrossBase),
        totalPayeBase: Number(r.totalPayeBase),
        totalAidsLevyBase: Number(r.totalAidsLevyBase),
        totalNssaEmployeeBase: Number(r.totalNssaEmployeeBase),
        totalNssaEmployerBase: Number(r.totalNssaEmployerBase),
        totalOtherDeductionsBase: Number(r.totalOtherDeductionsBase),
        totalNetPayBase: Number(r.totalNetPayBase),
        payslips: r.payslips.map((p) => ({
          ...p,
          basicSalary: Number(p.basicSalary),
          allowances: Number(p.allowances),
          bonus: Number(p.bonus),
          overtime: Number(p.overtime),
          commission: Number(p.commission),
          grossPay: Number(p.grossPay),
          taxableIncome: Number(p.taxableIncome),
          paye: Number(p.paye),
          aidsLevy: Number(p.aidsLevy),
          nssaEmployee: Number(p.nssaEmployee),
          nssaEmployer: Number(p.nssaEmployer),
          loanDeduction: Number(p.loanDeduction),
          otherDeduction: Number(p.otherDeduction),
          totalDeductions: Number(p.totalDeductions),
          netPay: Number(p.netPay),
        })),
      })),
      loans: loans.map((l) => ({
        ...l,
        principalAmount: Number(l.principalAmount),
        monthlyDeduction: Number(l.monthlyDeduction),
        balanceRemaining: Number(l.balanceRemaining),
      })),
      leaveRequests: leaveRequests.map((lv) => ({
        ...lv,
        days: Number(lv.days),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const payrollActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ADD_EMPLOYEE'),
    employeeNumber: z.string().min(2),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    department: z.string().min(1),
    jobTitle: z.string().min(1),
    payFrequency: z.nativeEnum(PayFrequency).default('MONTHLY'),
    basicSalaryBase: z.number().positive(),
    housingAllowanceBase: z.number().min(0).default(0),
    transportAllowanceBase: z.number().min(0).default(0),
    otherAllowanceBase: z.number().min(0).default(0),
    nationalId: z.string().optional(),
    tin: z.string().optional(),
    nssaNumber: z.string().optional(),
    bankName: z.string().optional(),
    bankAccountNumber: z.string().optional(),
  }),
  z.object({
    action: z.literal('UPDATE_STATUTORY'),
    nssaEmployeeRate: z.number().min(0).max(0.5),
    nssaEmployerRate: z.number().min(0).max(0.5),
    nssaMonthlyCeilingBase: z.number().min(0),
    aidsLevyRate: z.number().min(0).max(0.5),
    necRate: z.number().min(0).max(0.5).default(0),
    taxBands: z.array(
      z.object({
        min: z.number().min(0),
        max: z.number().nullable(),
        rate: z.number().min(0).max(1),
        deduction: z.number().default(0),
      })
    ),
  }),
  z.object({
    action: z.literal('RUN_PAYROLL'),
    payFrequency: z.nativeEnum(PayFrequency).default('MONTHLY'),
    periodStart: z.string(),
    periodEnd: z.string(),
    payDate: z.string(),
    adjustments: z
      .record(
        z.string(),
        z.object({
          bonus: z.number().min(0).default(0),
          overtime: z.number().min(0).default(0),
          commission: z.number().min(0).default(0),
          otherDeduction: z.number().min(0).default(0),
        })
      )
      .optional(),
  }),
  z.object({
    action: z.literal('ADD_LOAN'),
    employeeId: z.string(),
    principalAmount: z.number().positive(),
    monthlyDeduction: z.number().positive(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal('SUBMIT_LEAVE'),
    employeeId: z.string(),
    leaveType: z.nativeEnum(LeaveType),
    startDate: z.string(),
    endDate: z.string(),
    days: z.number().positive(),
    reason: z.string().optional(),
  }),
  z.object({
    action: z.literal('DECIDE_LEAVE'),
    leaveRequestId: z.string(),
    status: z.enum(['APPROVED', 'REJECTED']),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const op =
      raw?.action === 'UPDATE_STATUTORY'
        ? 'CONFIGURE'
        : raw?.action === 'DECIDE_LEAVE'
        ? 'APPROVE'
        : raw?.action === 'RUN_PAYROLL'
        ? 'POST'
        : 'CREATE';
    const ctx = await requireModuleAuth('PAYROLL', op);
    const body = payrollActionSchema.parse(raw);

    if (body.action === 'ADD_EMPLOYEE') {
      const emp = await prisma.employee.create({
        data: {
          companyId: ctx.company.id,
          employeeNumber: body.employeeNumber.toUpperCase().trim(),
          firstName: body.firstName.trim(),
          lastName: body.lastName.trim(),
          department: body.department.trim(),
          jobTitle: body.jobTitle.trim(),
          employmentDate: new Date(),
          payFrequency: body.payFrequency,
          basicSalaryBase: body.basicSalaryBase,
          housingAllowanceBase: body.housingAllowanceBase,
          transportAllowanceBase: body.transportAllowanceBase,
          otherAllowanceBase: body.otherAllowanceBase,
          nationalId: body.nationalId ?? null,
          tin: body.tin ?? null,
          nssaNumber: body.nssaNumber ?? null,
          bankName: body.bankName ?? null,
          bankAccountNumber: body.bankAccountNumber ?? null,
        },
      });
      return NextResponse.json({ employee: emp }, { status: 201 });
    }

    if (body.action === 'UPDATE_STATUTORY') {
      if (!ctx.permissions.canManageSettings && ctx.role !== 'SYSTEM_ADMIN' && ctx.role !== 'BUSINESS_OWNER') {
        return NextResponse.json(
          { error: 'Only an authorised administrator can modify statutory tax rates.' },
          { status: 403 }
        );
      }
      await prisma.payrollStatutoryConfig.updateMany({
        where: { companyId: ctx.company.id, isActive: true },
        data: { isActive: false },
      });
      const cfg = await prisma.payrollStatutoryConfig.create({
        data: {
          companyId: ctx.company.id,
          nssaEmployeeRate: body.nssaEmployeeRate,
          nssaEmployerRate: body.nssaEmployerRate,
          nssaMonthlyCeilingBase: body.nssaMonthlyCeilingBase,
          aidsLevyRate: body.aidsLevyRate,
          necRate: body.necRate,
          taxBandsJson: body.taxBands as unknown as object,
          isActive: true,
        },
      });
      await recordAudit({
        companyId: ctx.company.id,
        userId: ctx.user.id,
        userName: ctx.user.name,
        action: 'UPDATE_PAYROLL_STATUTORY',
        entityType: 'PayrollStatutoryConfig',
        entityId: cfg.id,
        details: { nssaCeiling: body.nssaMonthlyCeilingBase, aidsLevyRate: body.aidsLevyRate },
      });
      return NextResponse.json({ statutoryConfig: cfg });
    }

    if (body.action === 'ADD_LOAN') {
      const loan = await prisma.$transaction(async (tx) => {
        const loanNumber = await nextDocumentNumber(tx, ctx.company.id, 'LOAN');
        return tx.employeeLoan.create({
          data: {
            companyId: ctx.company.id,
            employeeId: body.employeeId,
            loanNumber,
            issueDate: new Date(),
            principalAmount: body.principalAmount,
            monthlyDeduction: body.monthlyDeduction,
            balanceRemaining: body.principalAmount,
            reason: body.reason ?? null,
          },
        });
      });
      return NextResponse.json({ loan }, { status: 201 });
    }

    if (body.action === 'SUBMIT_LEAVE') {
      const lv = await prisma.leaveRequest.create({
        data: {
          companyId: ctx.company.id,
          employeeId: body.employeeId,
          leaveType: body.leaveType,
          startDate: new Date(body.startDate),
          endDate: new Date(body.endDate),
          days: body.days,
          reason: body.reason ?? null,
        },
      });
      return NextResponse.json({ leaveRequest: lv }, { status: 201 });
    }

    if (body.action === 'DECIDE_LEAVE') {
      const updated = await prisma.$transaction(async (tx) => {
        const lv = await tx.leaveRequest.update({
          where: { id: body.leaveRequestId, companyId: ctx.company.id },
          data: { status: body.status },
        });
        if (body.status === 'APPROVED') {
          if (lv.leaveType === 'ANNUAL') {
            await tx.employee.update({
              where: { id: lv.employeeId },
              data: { annualLeaveBalance: { decrement: toNum(lv.days) } },
            });
          } else if (lv.leaveType === 'SICK') {
            await tx.employee.update({
              where: { id: lv.employeeId },
              data: { sickLeaveBalance: { decrement: toNum(lv.days) } },
            });
          }
        }
        return lv;
      });
      return NextResponse.json({ leaveRequest: updated });
    }

    // RUN_PAYROLL
    const run = await prisma.$transaction(async (tx) => {
      const employees = await tx.employee.findMany({
        where: { companyId: ctx.company.id, isActive: true, payFrequency: body.payFrequency },
      });
      if (employees.length === 0) {
        throw new Error(`No active ${body.payFrequency.toLowerCase()} employees found.`);
      }

      const cfg = await tx.payrollStatutoryConfig.findFirst({
        where: { companyId: ctx.company.id, isActive: true },
        orderBy: { effectiveFrom: 'desc' },
      });
      const statutory = {
        nssaEmployeeRate: cfg ? toNum(cfg.nssaEmployeeRate) : 0.045,
        nssaEmployerRate: cfg ? toNum(cfg.nssaEmployerRate) : 0.045,
        nssaMonthlyCeilingBase: cfg ? toNum(cfg.nssaMonthlyCeilingBase) : 700,
        aidsLevyRate: cfg ? toNum(cfg.aidsLevyRate) : 0.03,
        necRate: cfg ? toNum(cfg.necRate) : 0,
        taxBands: (cfg?.taxBandsJson as unknown as TaxBand[]) ?? DEFAULT_ZIMBABWE_USD_TAX_BANDS,
      };

      const runNumber = await nextDocumentNumber(tx, ctx.company.id, 'PAYROLL_RUN');
      const factor = body.payFrequency === 'WEEKLY' ? 12 / 52 : 1;

      let totalGross = 0;
      let totalPaye = 0;
      let totalAids = 0;
      let totalNssaEmp = 0;
      let totalNssaEmpr = 0;
      let totalOtherDed = 0;
      let totalNet = 0;

      const payslipsData = [];
      for (const emp of employees) {
        const adj = body.adjustments?.[emp.id];
        const basicSalary = round2(toNum(emp.basicSalaryBase) * factor);
        const allowances = round2(
          (toNum(emp.housingAllowanceBase) +
            toNum(emp.transportAllowanceBase) +
            toNum(emp.otherAllowanceBase)) *
            factor
        );

        const activeLoans = await tx.employeeLoan.findMany({
          where: { companyId: ctx.company.id, employeeId: emp.id, status: 'ACTIVE', balanceRemaining: { gt: 0 } },
        });
        let loanDed = 0;
        for (const loan of activeLoans) {
          const take = round2(Math.min(toNum(loan.balanceRemaining), toNum(loan.monthlyDeduction) * factor));
          loanDed = round2(loanDed + take);
          const nextBal = round2(toNum(loan.balanceRemaining) - take);
          await tx.employeeLoan.update({
            where: { id: loan.id },
            data: {
              balanceRemaining: nextBal,
              status: nextBal <= 0.01 ? 'PAID_OFF' : 'ACTIVE',
            },
          });
        }

        const otherDed = adj?.otherDeduction ?? 0;
        const calc = calculateZimbabwePayroll({
          payFrequency: body.payFrequency,
          basicSalary,
          allowances,
          bonus: adj?.bonus ?? 0,
          overtime: adj?.overtime ?? 0,
          commission: adj?.commission ?? 0,
          loanDeduction: loanDed,
          otherDeduction: otherDed,
          statutory,
        });

        totalGross = round2(totalGross + calc.grossPay);
        totalPaye = round2(totalPaye + calc.paye);
        totalAids = round2(totalAids + calc.aidsLevy);
        totalNssaEmp = round2(totalNssaEmp + calc.nssaEmployee);
        totalNssaEmpr = round2(totalNssaEmpr + calc.nssaEmployer);
        totalOtherDed = round2(totalOtherDed + loanDed + otherDed + calc.necDeduction);
        totalNet = round2(totalNet + calc.netPay);

        payslipsData.push({
          employeeId: emp.id,
          basicSalary,
          allowances,
          bonus: adj?.bonus ?? 0,
          overtime: adj?.overtime ?? 0,
          commission: adj?.commission ?? 0,
          grossPay: calc.grossPay,
          taxableIncome: calc.taxableIncome,
          paye: calc.paye,
          aidsLevy: calc.aidsLevy,
          nssaEmployee: calc.nssaEmployee,
          nssaEmployer: calc.nssaEmployer,
          loanDeduction: loanDed,
          otherDeduction: round2(otherDed + calc.necDeduction),
          totalDeductions: calc.totalDeductions,
          netPay: calc.netPay,
        });
      }

      const salExpAcc = await getSystemAccount(tx, ctx.company.id, 'SALARIES_EXPENSE');
      const payeAcc = await getSystemAccount(tx, ctx.company.id, 'PAYE_PAYABLE');
      const nssaAcc = await getSystemAccount(tx, ctx.company.id, 'NSSA_PAYABLE');
      const netPayAcc = await getSystemAccount(tx, ctx.company.id, 'NET_PAY_PAYABLE');

      const payeAndAids = round2(totalPaye + totalAids);
      const totalNssa = round2(totalNssaEmp + totalNssaEmpr);
      const totalPayrollDebit = round2(totalGross + totalNssaEmpr);
      // Note: loan/other deductions reduce netPay payable and credit salaries/recovery so debits == credits
      const creditDiff = round2(totalPayrollDebit - (payeAndAids + totalNssa + totalNet));

      const jeLines = [
        { accountId: salExpAcc.id, debitBase: totalPayrollDebit, creditBase: 0, description: `Payroll Gross + Employer NSSA (${runNumber})` },
        { accountId: payeAcc.id, debitBase: 0, creditBase: payeAndAids, description: `PAYE + 3% AIDS Levy (${runNumber})` },
        { accountId: nssaAcc.id, debitBase: 0, creditBase: totalNssa, description: `NSSA Employee + Employer (${runNumber})` },
        { accountId: netPayAcc.id, debitBase: 0, creditBase: round2(totalNet + creditDiff), description: `Net Salaries & Recoveries (${runNumber})` },
      ];

      const je = await postJournalEntry(tx, {
        companyId: ctx.company.id,
        entryDate: new Date(body.payDate),
        reference: runNumber,
        description: `${body.payFrequency} Payroll Run ${runNumber}`,
        sourceType: 'PAYROLL',
        sourceId: runNumber,
        createdById: ctx.user.id,
        lines: jeLines,
      });

      const createdRun = await tx.payrollRun.create({
        data: {
          companyId: ctx.company.id,
          runNumber,
          payFrequency: body.payFrequency,
          periodStart: new Date(body.periodStart),
          periodEnd: new Date(body.periodEnd),
          payDate: new Date(body.payDate),
          status: 'POSTED',
          totalGrossBase: totalGross,
          totalPayeBase: totalPaye,
          totalAidsLevyBase: totalAids,
          totalNssaEmployeeBase: totalNssaEmp,
          totalNssaEmployerBase: totalNssaEmpr,
          totalOtherDeductionsBase: totalOtherDed,
          totalNetPayBase: totalNet,
          journalEntryId: je.id,
          createdById: ctx.user.id,
          postedAt: new Date(),
          payslips: { create: payslipsData },
        },
        include: { payslips: { include: { employee: true } } },
      });

      await recordAudit(
        {
          companyId: ctx.company.id,
          userId: ctx.user.id,
          userName: ctx.user.name,
          action: 'POST_PAYROLL_RUN',
          entityType: 'PayrollRun',
          entityId: createdRun.id,
          reference: runNumber,
          details: { totalGross, totalNet, employeeCount: payslipsData.length },
        },
        tx
      );

      return createdRun;
    });

    return NextResponse.json({ run }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
