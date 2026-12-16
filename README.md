# 263smartbooks

Modern, double-entry Business Accounting, Multi-Warehouse Inventory, Retail POS, Multi-Currency, and Zimbabwe Statutory Payroll Management System built with Next.js 16, TypeScript, Tailwind CSS, Prisma ORM, and PostgreSQL.

## Core Modules

- **Executive Dashboard**: Real-time KPIs (Sales, Purchases, Gross/Net Profit, Expenses, AR/AP Balances, Stock Valuation, Low-Stock Alerts, Cash & Bank Balances) with Today / Week / Month / Quarter / Year / Custom date filtering and monthly comparison charts.
- **Sales & Debtors**: Quotations, Proforma Invoices, Sales Orders, Tax Invoices, Credit Notes, Delivery Notes, Customer Statements, Customer Receipts with partial/full allocations, VAT inclusive/exclusive pricing, and branded PDF/print generation.
- **Sales Analysis Suite**: 10 reports (Sales Journal, By Item, By Customer, By Salesperson/Code, By Category, By Date, By Branch, By Payment Method, Returns & Credit Notes, Profitability Analysis) with period comparison and Excel/CSV/PDF export.
- **Retail POS Terminal**: Barcode/code scanning, quick-pick catalogue, keyboard function keys (`F2` Cash, `F3` EcoCash/Mobile, `F4` Card, `F7` EFT, `F9` On Account), split tenders, refunds, and cashier open/close shift Z-reports.
- **Multi-Warehouse Inventory**: FIFO and Weighted Average costing, Goods Received Notes (GRNs), inter-warehouse transfers, stock adjustments, stock takes, write-offs, negative-stock guard, and immutable stock movement audit logs.
- **Purchasing & Payables**: Purchase Quotations, Purchase Orders, GRNs, Supplier Invoices, Supplier Credit Notes, Supplier Statements, Supplier Payments, and Operating Expenses.
- **Double-Entry General Ledger**: Chart of Accounts, balanced Journal Entries (unbalanced entries rejected), authorised reversals, Cashbook & Bank Reconciliation, Fiscal Periods, Fixed Asset Register with depreciation, Budgets, Trial Balance, Income Statement, Balance Sheet, Cash Flow, and VAT Report (architecturally ready for ZIMRA FDMS; not ZIMRA-certified).
- **Multi-Currency**: USD base with ZiG, ZAR, GBP, EUR, and configurable currencies; locked historical transaction exchange rates and realized FX gain/loss calculation.
- **Payroll & Statutory**: Monthly/Weekly runs, employee loans & leave management, configurable Zimbabwe PAYE tax bands, 3% AIDS Levy, NSSA contributions/ceiling, GL payroll journals, and PDF payslips.
- **Users, RBAC & Audit**: 9 role profiles, granular permissions, and immutable security audit logging.

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy environment config (edit DATABASE_URL if using external PostgreSQL)
cp .env.example .env

# 3. Start local embedded PostgreSQL (port 5433)
npm run db:start

# 4. Push schema & seed demo company (Zambezi Hardware & Electrical)
npm run db:push
npm run db:seed

# 5. Start development or production server
npm run dev
```

Demo login (`http://localhost:3000/login`):
- Email: `admin@263smartbooks.co.zw`
- Password: `Password123!`
