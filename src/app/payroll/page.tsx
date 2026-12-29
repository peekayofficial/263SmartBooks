'use client';

import React, { useCallback, useState } from 'react';
import { Play, Download, Plus, Settings2, Search } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { QueryPanel } from '@/components/QueryPanel';
import { SystematicSearchModal } from '@/components/SystematicSearchModal';
import { useApp } from '@/components/AppContext';
import { formatMoney } from '@/lib/money';
import { generatePayslipPdf } from '@/lib/export-utils';
import type { TaxBand } from '@/lib/accounting/payroll';

interface Employee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  department: string;
  jobTitle: string;
  payFrequency: 'MONTHLY' | 'WEEKLY';
  basicSalaryBase: number;
  housingAllowanceBase: number;
  transportAllowanceBase: number;
  annualLeaveBalance: number;
  sickLeaveBalance: number;
}

interface PayrollRun {
  id: string;
  runNumber: string;
  payFrequency: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  totalGrossBase: number;
  totalPayeBase: number;
  totalAidsLevyBase: number;
  totalNssaEmployeeBase: number;
  totalNssaEmployerBase: number;
  totalNetPayBase: number;
  payslips: {
    id: string;
    basicSalary: number;
    allowances: number;
    bonus: number;
    overtime: number;
    commission: number;
    grossPay: number;
    taxableIncome: number;
    paye: number;
    aidsLevy: number;
    nssaEmployee: number;
    nssaEmployer: number;
    loanDeduction: number;
    otherDeduction: number;
    totalDeductions: number;
    netPay: number;
    employee: {
      employeeNumber: string;
      firstName: string;
      lastName: string;
      department: string;
      jobTitle: string;
      nssaNumber?: string | null;
      tin?: string | null;
    };
  }[];
}

export default function PayrollPage() {
  const { session, notify } = useApp();
  const [tab, setTab] = useState<'runs' | 'employees' | 'loans-leave' | 'statutory'>('runs');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [hasQueried, setHasQueried] = useState(false);
  const [queryLoading, setQueryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [showPayslipSearchModal, setShowPayslipSearchModal] = useState(false);
  const [loadingPayslipSearch, setLoadingPayslipSearch] = useState(false);
  const [loans, setLoans] = useState<{ id: string; loanNumber: string; principalAmount: number; monthlyDeduction: number; balanceRemaining: number; status: string; employee: { firstName: string; lastName: string } }[]>([]);
  const [leaves, setLeaves] = useState<{ id: string; leaveType: string; startDate: string; endDate: string; days: number; status: string; employee: { firstName: string; lastName: string } }[]>([]);

  const [nssaEmpRate, setNssaEmpRate] = useState('0.045');
  const [nssaEmprRate, setNssaEmprRate] = useState('0.045');
  const [nssaCeiling, setNssaCeiling] = useState('700');
  const [aidsRate, setAidsRate] = useState('0.03');
  const [taxBands, setTaxBands] = useState<TaxBand[]>([]);

  const [runFreq, setRunFreq] = useState<'MONTHLY' | 'WEEKLY'>('MONTHLY');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [payDate, setPayDate] = useState('');

  const [empForm, setEmpForm] = useState({ employeeNumber: '', firstName: '', lastName: '', department: 'Operations', jobTitle: '', payFrequency: 'MONTHLY', basicSalaryBase: '', housingAllowanceBase: '0', transportAllowanceBase: '0' });
  const [loanForm, setLoanForm] = useState({ employeeId: '', principalAmount: '', monthlyDeduction: '', reason: '' });
  const [leaveForm, setLeaveForm] = useState({ employeeId: '', leaveType: 'ANNUAL', startDate: '', endDate: '', days: '4', reason: '' });

  React.useEffect(() => {
    const d = new Date();
    const start = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
    const pay = new Date(d.getFullYear(), d.getMonth(), Math.min(28, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())).toISOString().slice(0, 10);
    const todayStr = d.toISOString().slice(0, 10);
    Promise.resolve().then(() => {
      setPeriodStart((p) => p || start);
      setPeriodEnd((p) => p || end);
      setPayDate((p) => p || pay);
      setLeaveForm((f) => (f.startDate ? f : { ...f, startDate: todayStr, endDate: todayStr }));
    });
  }, []);

  const loadPayroll = useCallback(async () => {
    setQueryLoading(true);
    try {
      const res = await fetch('/api/payroll', { cache: 'no-store' });
      if (!res.ok) return;
      const d = await res.json();
      setEmployees(d.employees ?? []);
      setRuns(d.runs ?? []);
      setLoans(d.loans ?? []);
      setLeaves(d.leaveRequests ?? []);
      if (d.employees?.[0]) {
        setLoanForm((f) => (f.employeeId ? f : { ...f, employeeId: d.employees[0].id }));
        setLeaveForm((f) => (f.employeeId ? f : { ...f, employeeId: d.employees[0].id }));
      }
      if (d.statutoryConfig) {
        setNssaEmpRate(String(d.statutoryConfig.nssaEmployeeRate));
        setNssaEmprRate(String(d.statutoryConfig.nssaEmployerRate));
        setNssaCeiling(String(d.statutoryConfig.nssaMonthlyCeilingBase));
        setAidsRate(String(d.statutoryConfig.aidsLevyRate));
        setTaxBands(d.statutoryConfig.taxBandsJson ?? []);
      }
      setHasQueried(true);
    } finally {
      setQueryLoading(false);
    }
  }, []);

  const handleRunPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'RUN_PAYROLL',
        payFrequency: runFreq,
        periodStart,
        periodEnd,
        payDate,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Payroll run failed', 'error');
      return;
    }
    notify(`Payroll Run ${d.run.runNumber} posted to General Ledger.`);
    await loadPayroll();
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ADD_EMPLOYEE',
        ...empForm,
        basicSalaryBase: Number(empForm.basicSalaryBase),
        housingAllowanceBase: Number(empForm.housingAllowanceBase),
        transportAllowanceBase: Number(empForm.transportAllowanceBase),
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to add employee', 'error');
      return;
    }
    notify(`Employee ${d.employee.employeeNumber} created.`);
    setEmpForm({ ...empForm, employeeNumber: '', firstName: '', lastName: '', jobTitle: '', basicSalaryBase: '' });
    await loadPayroll();
  };

  const handleSaveStatutory = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE_STATUTORY',
        nssaEmployeeRate: Number(nssaEmpRate),
        nssaEmployerRate: Number(nssaEmprRate),
        nssaMonthlyCeilingBase: Number(nssaCeiling),
        aidsLevyRate: Number(aidsRate),
        necRate: 0,
        taxBands,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      notify(d.error ?? 'Failed to update statutory config', 'error');
      return;
    }
    notify('Zimbabwe statutory PAYE/NSSA/AIDS Levy settings updated.');
    await loadPayroll();
  };

  const openPayslipSearch = useCallback(async () => {
    setShowPayslipSearchModal(true);
    if (runs.length > 0) return;
    setLoadingPayslipSearch(true);
    try {
      await loadPayroll();
    } finally {
      setLoadingPayslipSearch(false);
    }
  }, [runs.length, loadPayroll]);

  const flatPayslips = runs.flatMap((r) =>
    r.payslips.map((slip) => ({
      run: r,
      slip,
      empNumber: slip.employee.employeeNumber,
      empName: `${slip.employee.firstName} ${slip.employee.lastName}`,
      runNumber: r.runNumber,
      payDateStr: new Date(r.payDate).toISOString().slice(0, 10),
    }))
  );

  const baseCurr = session?.company.baseCurrencyCode ?? 'USD';

  return (
    <AppShell
      title="Payroll & Zimbabwe Statutory Engine"
      subtitle="Employee records, PAYE, 3% AIDS Levy, NSSA, loans, leave management, GL journals & PDF payslips"
      actions={
        <button
          type="button"
          onClick={() => void openPayslipSearch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
        >
          <Search className="h-3.5 w-3.5" />
          Search Payslips (A–Z)
        </button>
      }
    >
      <QueryPanel
        title="Query Payroll Runs, Payslips & Employee Salaries"
        hasQueried={hasQueried}
        loading={queryLoading}
        onQuery={() => void loadPayroll()}
        onHide={() => {
          setHasQueried(false);
          setEmployees([]);
          setRuns([]);
          setLoans([]);
          setLeaves([]);
        }}
        emptyMessage="Employee salaries, payroll totals, payslips, and loan balances are hidden for confidentiality until queried."
      >
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by employee name, # or run #..."
          className="w-full sm:w-auto sm:flex-1 min-w-0 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
        />
        <button
          type="button"
          onClick={() => void openPayslipSearch()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold"
        >
          <Search className="h-3.5 w-3.5" /> Search Payslips (A–Z)
        </button>
      </QueryPanel>

      {hasQueried && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 shadow-sm">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <span>Payroll Section:</span>
              <select
                value={tab}
                onChange={(e) =>
                  setTab(e.target.value as 'runs' | 'employees' | 'loans-leave' | 'statutory')
                }
                aria-label="Payroll Section"
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="runs">Payroll Runs &amp; Payslips</option>
                <option value="employees">Employees</option>
                <option value="loans-leave">Loans &amp; Leave</option>
                <option value="statutory">Zimbabwe PAYE &amp; NSSA Settings</option>
              </select>
            </label>
          </div>

      {tab === 'runs' && (
        <div className="space-y-6">
          <form onSubmit={handleRunPayroll} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs items-end">
            <div>
              <label className="block font-semibold mb-1">Frequency</label>
              <select value={runFreq} onChange={(e) => setRunFreq(e.target.value as 'MONTHLY' | 'WEEKLY')} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                <option value="MONTHLY">Monthly Payroll</option>
                <option value="WEEKLY">Weekly Payroll</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Period Start</label>
              <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Period End</label>
              <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Pay Date</label>
              <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <button type="submit" className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded bg-emerald-600 text-white font-semibold hover:bg-emerald-700">
              <Play className="h-3.5 w-3.5" /> Process & Post Run
            </button>
          </form>

          {runs.map((run) => (
            <div key={run.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <span className="font-mono-num font-bold text-sm">{run.runNumber}</span>
                  <span className="ml-2 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">{run.payFrequency}</span>
                  <span className="ml-2 text-slate-500">
                    {new Date(run.periodStart).toISOString().slice(0, 10)} to {new Date(run.periodEnd).toISOString().slice(0, 10)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-4 font-mono-num">
                  <span>Gross: <strong>{formatMoney(run.totalGrossBase, baseCurr)}</strong></span>
                  <span>PAYE+AIDS: <strong>{formatMoney(run.totalPayeBase + run.totalAidsLevyBase, baseCurr)}</strong></span>
                  <span>NSSA: <strong>{formatMoney(run.totalNssaEmployeeBase + run.totalNssaEmployerBase, baseCurr)}</strong></span>
                  <span className="text-emerald-600">Net Pay: <strong>{formatMoney(run.totalNetPayBase, baseCurr)}</strong></span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800 text-left">
                    <tr>
                      <th className="py-2">Employee</th>
                      <th className="py-2 text-right">Basic</th>
                      <th className="py-2 text-right">Allowances</th>
                      <th className="py-2 text-right">Gross</th>
                      <th className="py-2 text-right">NSSA (4.5%)</th>
                      <th className="py-2 text-right">PAYE</th>
                      <th className="py-2 text-right">AIDS Levy</th>
                      <th className="py-2 text-right">Net Pay</th>
                      <th className="py-2 text-right">Payslip</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.payslips.map((slip) => (
                      <tr key={slip.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                        <td className="py-2 font-medium">
                          {slip.employee.firstName} {slip.employee.lastName} ({slip.employee.employeeNumber})
                        </td>
                        <td className="py-2 text-right font-mono-num">{formatMoney(slip.basicSalary, baseCurr)}</td>
                        <td className="py-2 text-right font-mono-num">{formatMoney(slip.allowances, baseCurr)}</td>
                        <td className="py-2 text-right font-mono-num font-semibold">{formatMoney(slip.grossPay, baseCurr)}</td>
                        <td className="py-2 text-right font-mono-num">{formatMoney(slip.nssaEmployee, baseCurr)}</td>
                        <td className="py-2 text-right font-mono-num">{formatMoney(slip.paye, baseCurr)}</td>
                        <td className="py-2 text-right font-mono-num">{formatMoney(slip.aidsLevy, baseCurr)}</td>
                        <td className="py-2 text-right font-mono-num font-bold text-emerald-600">{formatMoney(slip.netPay, baseCurr)}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => session && generatePayslipPdf(slip, run, session.company)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px]"
                          >
                            <Download className="h-3 w-3" /> PDF
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'employees' && (
        <div className="space-y-5">
          <form onSubmit={handleAddEmployee} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input required placeholder="Emp # (EMP-005)" value={empForm.employeeNumber} onChange={(e) => setEmpForm({ ...empForm, employeeNumber: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="First Name" value={empForm.firstName} onChange={(e) => setEmpForm({ ...empForm, firstName: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Last Name" value={empForm.lastName} onChange={(e) => setEmpForm({ ...empForm, lastName: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Job Title" value={empForm.jobTitle} onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input required placeholder="Department" value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input type="number" step="0.01" required placeholder="Basic Salary" value={empForm.basicSalaryBase} onChange={(e) => setEmpForm({ ...empForm, basicSalaryBase: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <input type="number" step="0.01" placeholder="Housing Allow." value={empForm.housingAllowanceBase} onChange={(e) => setEmpForm({ ...empForm, housingAllowanceBase: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            <button type="submit" className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded bg-blue-600 text-white font-semibold">
              <Plus className="h-3.5 w-3.5" /> Add Employee
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="p-3">Emp #</th><th className="p-3">Name</th><th className="p-3">Department / Title</th><th className="p-3">Frequency</th><th className="p-3 text-right">Basic</th><th className="p-3 text-right">Allowances</th><th className="p-3 text-right">Annual Leave</th></tr>
              </thead>
              <tbody>
                {employees
                  .filter((e) => {
                    const q = search.trim().toLowerCase();
                    return (
                      !q ||
                      e.employeeNumber.toLowerCase().includes(q) ||
                      `${e.firstName} ${e.lastName}`.toLowerCase().includes(q)
                    );
                  })
                  .map((e) => (
                  <tr key={e.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="p-3 font-mono-num font-bold">{e.employeeNumber}</td>
                    <td className="p-3 font-semibold">{e.firstName} {e.lastName}</td>
                    <td className="p-3 text-slate-500">{e.department} — {e.jobTitle}</td>
                    <td className="p-3">{e.payFrequency}</td>
                    <td className="p-3 text-right font-mono-num">{formatMoney(e.basicSalaryBase, baseCurr)}</td>
                    <td className="p-3 text-right font-mono-num">{formatMoney(e.housingAllowanceBase + e.transportAllowanceBase, baseCurr)}</td>
                    <td className="p-3 text-right font-mono-num">{e.annualLeaveBalance} d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'loans-leave' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-4">
            <h3 className="font-bold text-sm">Employee Loans & Salary Advances</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch('/api/payroll', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'ADD_LOAN',
                    employeeId: loanForm.employeeId,
                    principalAmount: Number(loanForm.principalAmount),
                    monthlyDeduction: Number(loanForm.monthlyDeduction),
                    reason: loanForm.reason,
                  }),
                });
                if (res.ok) {
                  notify('Employee loan recorded.');
                  await loadPayroll();
                }
              }}
              className="grid grid-cols-2 gap-2"
            >
              <select value={loanForm.employeeId} onChange={(e) => setLoanForm({ ...loanForm, employeeId: e.target.value })} className="col-span-2 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                {employees
                  .filter((e) => {
                    const q = search.trim().toLowerCase();
                    return (
                      !q ||
                      e.employeeNumber.toLowerCase().includes(q) ||
                      `${e.firstName} ${e.lastName}`.toLowerCase().includes(q)
                    );
                  })
                  .map((e) => (
                  <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>
                ))}
              </select>
              <input type="number" step="0.01" required placeholder="Principal" value={loanForm.principalAmount} onChange={(e) => setLoanForm({ ...loanForm, principalAmount: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
              <input type="number" step="0.01" required placeholder="Monthly Deduction" value={loanForm.monthlyDeduction} onChange={(e) => setLoanForm({ ...loanForm, monthlyDeduction: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
              <button type="submit" className="col-span-2 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Issue Loan / Advance</button>
            </form>
            <table className="w-full">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="py-1.5">Loan #</th><th className="py-1.5">Employee</th><th className="py-1.5 text-right">Remaining</th><th className="py-1.5">Status</th></tr>
              </thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="py-1.5 font-mono-num font-bold">{l.loanNumber}</td>
                    <td className="py-1.5">{l.employee.firstName} {l.employee.lastName}</td>
                    <td className="py-1.5 text-right font-mono-num">{formatMoney(l.balanceRemaining, baseCurr)}</td>
                    <td className="py-1.5">{l.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-4">
            <h3 className="font-bold text-sm">Leave Requests</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch('/api/payroll', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'SUBMIT_LEAVE',
                    ...leaveForm,
                    days: Number(leaveForm.days),
                  }),
                });
                if (res.ok) {
                  notify('Leave request submitted.');
                  await loadPayroll();
                }
              }}
              className="grid grid-cols-2 gap-2"
            >
              <select value={leaveForm.employeeId} onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                {employees
                  .filter((e) => {
                    const q = search.trim().toLowerCase();
                    return (
                      !q ||
                      e.employeeNumber.toLowerCase().includes(q) ||
                      `${e.firstName} ${e.lastName}`.toLowerCase().includes(q)
                    );
                  })
                  .map((e) => (
                  <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>
                ))}
              </select>
              <select value={leaveForm.leaveType} onChange={(e) => setLeaveForm({ ...leaveForm, leaveType: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                <option value="ANNUAL">Annual Leave</option>
                <option value="SICK">Sick Leave</option>
                <option value="UNPAID">Unpaid Leave</option>
                <option value="MATERNITY">Maternity Leave</option>
              </select>
              <input type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <input type="number" step="0.5" placeholder="Days" value={leaveForm.days} onChange={(e) => setLeaveForm({ ...leaveForm, days: e.target.value })} className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
              <button type="submit" className="col-span-2 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">Record Leave</button>
            </form>
            <table className="w-full">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr><th className="py-1.5">Employee</th><th className="py-1.5">Type</th><th className="py-1.5 text-right">Days</th><th className="py-1.5 text-right">Action</th></tr>
              </thead>
              <tbody>
                {leaves.map((lv) => (
                  <tr key={lv.id} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <td className="py-1.5">{lv.employee.firstName} {lv.employee.lastName}</td>
                    <td className="py-1.5">{lv.leaveType}</td>
                    <td className="py-1.5 text-right font-mono-num">{lv.days}</td>
                    <td className="py-1.5 text-right">
                      {lv.status === 'PENDING' ? (
                        <button
                          type="button"
                          onClick={() =>
                            fetch('/api/payroll', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'DECIDE_LEAVE', leaveRequestId: lv.id, status: 'APPROVED' }),
                            }).then(() => loadPayroll())
                          }
                          className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px]"
                        >
                          Approve
                        </button>
                      ) : (
                        <span className="font-semibold">{lv.status}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'statutory' && (
        <form onSubmit={handleSaveStatutory} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Settings2 className="h-4 w-4 text-blue-600" />
            Zimbabwe Statutory Tax & NSSA Configuration
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold mb-1">NSSA Employee Rate (e.g. 0.045)</label>
              <input value={nssaEmpRate} onChange={(e) => setNssaEmpRate(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            </div>
            <div>
              <label className="block font-semibold mb-1">NSSA Employer Rate</label>
              <input value={nssaEmprRate} onChange={(e) => setNssaEmprRate(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            </div>
            <div>
              <label className="block font-semibold mb-1">NSSA Insurable Ceiling ({baseCurr})</label>
              <input value={nssaCeiling} onChange={(e) => setNssaCeiling(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            </div>
            <div>
              <label className="block font-semibold mb-1">AIDS Levy Rate (e.g. 0.03)</label>
              <input value={aidsRate} onChange={(e) => setAidsRate(e.target.value)} className="w-full px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
            </div>
          </div>

          <div className="font-semibold">Monthly PAYE Progressive Tax Brackets ({baseCurr})</div>
          <table className="w-full border border-slate-200 dark:border-slate-800">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr><th className="p-2 text-left">From</th><th className="p-2 text-left">To (Empty = Max)</th><th className="p-2 text-left">Rate (0.20 = 20%)</th></tr>
            </thead>
            <tbody>
              {taxBands.map((b, idx) => (
                <tr key={idx} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="p-2">
                    <input type="number" value={b.min} onChange={(e) => setTaxBands((prev) => prev.map((x, i) => (i === idx ? { ...x, min: Number(e.target.value) } : x)))} className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
                  </td>
                  <td className="p-2">
                    <input type="number" value={b.max ?? ''} placeholder="Infinity" onChange={(e) => setTaxBands((prev) => prev.map((x, i) => (i === idx ? { ...x, max: e.target.value ? Number(e.target.value) : null } : x)))} className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
                  </td>
                  <td className="p-2">
                    <input type="number" step="0.01" value={b.rate} onChange={(e) => setTaxBands((prev) => prev.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)))} className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <button type="submit" className="px-4 py-2 rounded bg-slate-900 text-white dark:bg-blue-600 font-semibold">
            Save Statutory Configuration
          </button>
        </form>
      )}
      </>
      )}

      {/* Systematic Payslip Search Modal (A–Z) */}
      <SystematicSearchModal
        open={showPayslipSearchModal}
        title="Payslip & Employee Search"
        items={flatPayslips}
        loading={loadingPayslipSearch}
        getKey={(row) => row.slip.id}
        modes={[
          { id: 'empName', label: 'Employee Name', getSortValue: (row) => row.empName },
          { id: 'empNumber', label: 'Emp #', getSortValue: (row) => row.empNumber },
          { id: 'runNumber', label: 'Run #', getSortValue: (row) => row.runNumber },
          { id: 'payDate', label: 'Pay Date', getSortValue: (row) => row.payDateStr },
        ]}
        getSearchableText={(row) =>
          `${row.empNumber} ${row.empName} ${row.runNumber} ${row.slip.employee.department} ${row.payDateStr}`
        }
        columns={[
          { id: 'empNo', label: 'Emp #', render: (row) => <span className="font-mono-num font-bold">{row.empNumber}</span> },
          { id: 'name', label: 'Employee Name', render: (row) => row.empName },
          { id: 'run', label: 'Run #', render: (row) => <span className="font-mono-num">{row.runNumber}</span> },
          { id: 'date', label: 'Pay Date', render: (row) => <span className="font-mono-num">{row.payDateStr}</span> },
          { id: 'gross', label: 'Gross Pay', align: 'right', render: (row) => formatMoney(row.slip.grossPay, baseCurr) },
          { id: 'net', label: 'Net Pay', align: 'right', render: (row) => formatMoney(row.slip.netPay, baseCurr) },
        ]}
        onSelect={(row) => {
          setShowPayslipSearchModal(false);
          setHasQueried(true);
          setTab('runs');
          if (session) {
            generatePayslipPdf(row.slip, row.run, session.company);
            notify(`Opened payslip PDF for ${row.empName} (${row.runNumber}).`);
          }
        }}
        onClose={() => setShowPayslipSearchModal(false)}
      />
    </AppShell>
  );
}
