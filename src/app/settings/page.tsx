'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Save, Upload, RotateCcw, Building, Warehouse as WarehouseIcon, Printer } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useApp } from '@/components/AppContext';

export default function SettingsPage() {
  const { notify, refreshSession } = useApp();
  const [company, setCompany] = useState({
    name: '',
    tradingName: '',
    logoUrl: '/printcircuit-logo.png',
    address1: '',
    city: '',
    country: 'Zimbabwe',
    phone: '',
    email: '',
    website: '',
    taxNumber: '',
    vatNumber: '',
    defaultTaxRate: 15,
    vatEnabled: true,
    allowNegativeStock: false,
    fiscalYearStartMonth: 1,
    zimraIntegrationMode: 'ARCHITECTURAL_READY',
    accentColor: '#EC008C',
    secondaryColor: '#D8E4F0',
    bankDetailsText: '',
    footerNote: '',
    a4PrinterName: 'Default Office Printer (A4)',
    posPrinterName: 'Default Thermal Receipt Printer (80mm)',
    posPaperSize: '80mm' as '80mm' | '58mm' | 'A4',
    a4PaperSize: 'A4' as 'A4' | 'A4_LANDSCAPE' | 'LETTER',
    printCopies: 1,
    autoPrintPosReceipt: false,
    autoPrintInvoice: false,
  });
  const [branches, setBranches] = useState<{ id: string; code: string; name: string }[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string }[]>([]);
  const [sequences, setSequences] = useState<
    { id: string; docType: string; prefix: string; nextNumber: number; padding: number }[]
  >([]);
  const [newBranch, setNewBranch] = useState({ code: '', name: '' });
  const [newWh, setNewWh] = useState({ code: '', name: '' });

  const loadSettings = useCallback(async () => {
    const res = await fetch('/api/settings', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    if (d.company) {
      const tpl = d.company.invoiceTemplateJson ?? {};
      setCompany({
        name: d.company.name ?? '',
        tradingName: d.company.tradingName ?? '',
        logoUrl: d.company.logoUrl || '/printcircuit-logo.png',
        address1: d.company.address1 ?? '',
        city: d.company.city ?? '',
        country: d.company.country ?? 'Zimbabwe',
        phone: d.company.phone ?? '',
        email: d.company.email ?? '',
        website: d.company.website ?? '',
        taxNumber: d.company.taxNumber ?? '',
        vatNumber: d.company.vatNumber ?? '',
        defaultTaxRate: Number(d.company.defaultTaxRate ?? 15),
        vatEnabled: Boolean(d.company.vatEnabled),
        allowNegativeStock: Boolean(d.company.allowNegativeStock),
        fiscalYearStartMonth: Number(d.company.fiscalYearStartMonth ?? 1),
        zimraIntegrationMode: d.company.zimraIntegrationMode ?? 'ARCHITECTURAL_READY',
        accentColor: tpl.accentColor || '#EC008C',
        secondaryColor: tpl.secondaryColor || '#D8E4F0',
        bankDetailsText: tpl.bankDetailsText ?? '',
        footerNote: tpl.footerNote ?? '',
        a4PrinterName: tpl.a4PrinterName ?? 'Default Office Printer (A4)',
        posPrinterName: tpl.posPrinterName ?? 'Default Thermal Receipt Printer (80mm)',
        posPaperSize: (tpl.posPaperSize as '80mm' | '58mm' | 'A4') ?? '80mm',
        a4PaperSize: (tpl.a4PaperSize as 'A4' | 'A4_LANDSCAPE' | 'LETTER') ?? 'A4',
        printCopies: Number(tpl.printCopies ?? 1),
        autoPrintPosReceipt: Boolean(tpl.autoPrintPosReceipt),
        autoPrintInvoice: Boolean(tpl.autoPrintInvoice),
      });
    }
    setBranches(d.branches ?? []);
    setWarehouses(d.warehouses ?? []);
    setSequences(d.sequences ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadSettings();
    });
    return () => {
      active = false;
    };
  }, [loadSettings]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCompany((prev) => ({ ...prev, logoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'UPDATE_COMPANY',
        payload: {
          name: company.name,
          tradingName: company.tradingName,
          logoUrl: company.logoUrl,
          address1: company.address1,
          city: company.city,
          country: company.country,
          phone: company.phone,
          email: company.email,
          website: company.website,
          taxNumber: company.taxNumber,
          vatNumber: company.vatNumber,
          defaultTaxRate: company.defaultTaxRate,
          vatEnabled: company.vatEnabled,
          allowNegativeStock: company.allowNegativeStock,
          fiscalYearStartMonth: company.fiscalYearStartMonth,
          zimraIntegrationMode: company.zimraIntegrationMode,
          invoiceTemplateJson: {
            accentColor: company.accentColor,
            secondaryColor: company.secondaryColor,
            headerStyle: 'PRINT_CIRCUIT_A4',
            showBankDetails: false,
            bankDetailsText: company.bankDetailsText,
            footerNote: company.footerNote,
            a4PrinterName: company.a4PrinterName,
            posPrinterName: company.posPrinterName,
            posPaperSize: company.posPaperSize,
            a4PaperSize: company.a4PaperSize,
            printCopies: Number(company.printCopies || 1),
            autoPrintPosReceipt: company.autoPrintPosReceipt,
            autoPrintInvoice: company.autoPrintInvoice,
          },
        },
      }),
    });
    if (res.ok) {
      notify('Company profile, printer settings & A4 template saved.');
      await refreshSession();
    } else {
      const d = await res.json();
      notify(d.error ?? 'Failed to save settings', 'error');
    }
  };

  const handleTestReceiptPrint = () => {
    const widthMm = company.posPaperSize === '58mm' ? '52mm' : company.posPaperSize === 'A4' ? '190mm' : '72mm';
    const pageSize = company.posPaperSize === '58mm' ? '58mm auto' : company.posPaperSize === 'A4' ? 'A4 portrait' : '80mm auto';
    const win = window.open('', '_blank', 'width=380,height=520');
    if (!win) {
      notify('Allow pop-ups to run test receipt printing.', 'error');
      return;
    }
    win.document.write(`
      <html><head><title>Printer Test — ${company.posPrinterName}</title>
      <style>@page{margin:4mm;size:${pageSize};}body{font-family:monospace;font-size:12px;width:${widthMm};margin:0 auto;color:#000;}</style>
      </head><body>
        <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
          <strong>${company.tradingName || company.name || '263smartbooks'}</strong><br/>
          PRINTER TEST SLIP<br/>
          Target Printer: ${company.posPrinterName}<br/>
          Paper: ${company.posPaperSize} | Copies: ${company.printCopies}
        </div>
        <div>Alignment: OK</div>
        <div>Date: ${new Date().toLocaleString()}</div>
        <div style="text-align:center;border-top:1px dashed #000;margin-top:8px;padding-top:6px;">263 POS Printer Ready</div>
      </body></html>
    `);
    win.document.close();
    win.focus();
    win.print();
  };

  const handleTestA4Print = () => {
    const sizeCss =
      company.a4PaperSize === 'A4_LANDSCAPE'
        ? 'A4 landscape'
        : company.a4PaperSize === 'LETTER'
          ? 'letter portrait'
          : 'A4 portrait';
    const win = window.open('', '_blank', 'width=820,height=640');
    if (!win) {
      notify('Allow pop-ups to run test A4 printing.', 'error');
      return;
    }
    win.document.write(`
      <html><head><title>A4 Printer Test — ${company.a4PrinterName}</title>
      <style>@page{margin:12mm;size:${sizeCss};}body{font-family:sans-serif;color:#111;padding:24px;}</style>
      </head><body>
        <h2 style="margin:0 0 8px 0;color:${company.accentColor};">${company.tradingName || company.name || '263smartbooks'} — A4 Printer Test</h2>
        <p>Configured Document Printer: <strong>${company.a4PrinterName}</strong></p>
        <p>Format: <strong>${company.a4PaperSize}</strong> • Default Copies: <strong>${company.printCopies}</strong></p>
        <hr/>
        <p style="font-size:12px;color:#555;">When browser print dialog opens, select <strong>${company.a4PrinterName}</strong> once and your browser will remember it for future A4 Quotations &amp; Tax Invoices.</p>
      </body></html>
    `);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <AppShell
      title="Company & A4 Template Settings"
      subtitle="Upload your own business logo, customize A4 printout colors & configure tax/branch settings"
    >
      <form onSubmit={handleSaveCompany} className="space-y-6 mb-6 text-xs">
        {/* Custom Logo & Live A4 Header Preview */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold">A4 Document Branding &amp; Custom Logo</h2>
              <p className="text-slate-500">
                Every business can upload its own logo and brand colors for Quotes &amp; Invoices.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0f172a] text-white font-semibold cursor-pointer hover:bg-slate-800">
                <Upload className="h-3.5 w-3.5" /> Upload Your Logo
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
              <button
                type="button"
                onClick={() =>
                  setCompany((prev) => ({
                    ...prev,
                    logoUrl: '/printcircuit-logo.png',
                    accentColor: '#EC008C',
                    secondaryColor: '#D8E4F0',
                  }))
                }
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset to Print Circuit
              </button>
            </div>
          </div>

          {/* Live Mini A4 Header Preview */}
          <div className="border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden bg-white text-slate-900">
            <div
              className="px-6 py-4 border-b-2 border-slate-800 flex items-center gap-4"
              style={{ background: 'linear-gradient(180deg, #e5e7eb 0%, #cfd4dc 100%)' }}
            >
              <div className="w-12 h-12 shrink-0 flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={company.logoUrl || '/printcircuit-logo.png'}
                  alt="Preview logo"
                  className="max-w-full max-h-full object-contain"
                />
              </div>
              <div className="flex-1 text-center pr-12">
                <div className="text-lg font-bold text-black">
                  {company.tradingName || company.name || 'Print Circuit'} Quotation
                </div>
                <div className="text-[11px] font-semibold text-slate-800">
                  {[company.address1, company.city].filter(Boolean).join(', ')}
                </div>
                <div className="text-[11px] font-semibold text-slate-800">
                  {[company.email, company.phone].filter(Boolean).join(' | ')}
                </div>
              </div>
            </div>
            <div className="p-4">
              <div
                className="py-1.5 text-center text-white font-bold text-xs border border-black"
                style={{ backgroundColor: company.accentColor }}
              >
                Pricing
              </div>
              <div
                className="py-1 text-center text-black font-bold text-[11px] border-x border-b border-black grid grid-cols-5"
                style={{ backgroundColor: company.secondaryColor }}
              >
                <span className="col-span-2">Name</span>
                <span>Qty</span>
                <span>Price</span>
                <span>Total</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div>
              <label className="block font-semibold mb-1">A4 Primary Accent Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={company.accentColor}
                  onChange={(e) => setCompany({ ...company, accentColor: e.target.value })}
                  className="h-9 w-12 rounded border border-slate-200 cursor-pointer"
                />
                <input
                  value={company.accentColor}
                  onChange={(e) => setCompany({ ...company, accentColor: e.target.value })}
                  className="flex-1 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">A4 Table Header Tint</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={company.secondaryColor}
                  onChange={(e) => setCompany({ ...company, secondaryColor: e.target.value })}
                  className="h-9 w-12 rounded border border-slate-200 cursor-pointer"
                />
                <input
                  value={company.secondaryColor}
                  onChange={(e) => setCompany({ ...company, secondaryColor: e.target.value })}
                  className="flex-1 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Terms &amp; Conditions Bullets (One per line)</label>
              <textarea
                rows={2}
                value={company.footerNote}
                onChange={(e) => setCompany({ ...company, footerNote: e.target.value })}
                className="w-full px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>
        </div>

        {/* Company Profile & Tax Details */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-bold">Business Profile &amp; Tax Controls</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block font-semibold mb-1">Registered Company Name</label>
              <input value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Document Header Brand Name</label>
              <input value={company.tradingName} onChange={(e) => setCompany({ ...company, tradingName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Website (Printed at A4 Footer)</label>
              <input value={company.website} onChange={(e) => setCompany({ ...company, website: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Street Address</label>
              <input value={company.address1} onChange={(e) => setCompany({ ...company, address1: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">City</label>
              <input value={company.city} onChange={(e) => setCompany({ ...company, city: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Sales Email</label>
              <input value={company.email} onChange={(e) => setCompany({ ...company, email: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Phone</label>
              <input value={company.phone} onChange={(e) => setCompany({ ...company, phone: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            </div>
            <div>
              <label className="block font-semibold mb-1">TIN / VAT Registration #</label>
              <div className="grid grid-cols-2 gap-2">
                <input value={company.taxNumber} onChange={(e) => setCompany({ ...company, taxNumber: e.target.value })} placeholder="TIN" className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
                <input value={company.vatNumber} onChange={(e) => setCompany({ ...company, vatNumber: e.target.value })} placeholder="VAT" className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num" />
              </div>
            </div>
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={company.vatEnabled} onChange={(e) => setCompany({ ...company, vatEnabled: e.target.checked })} />
                Enable VAT Calculation ({company.defaultTaxRate}%)
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={company.allowNegativeStock} onChange={(e) => setCompany({ ...company, allowNegativeStock: e.target.checked })} />
                Allow Negative Stock (Admin Override)
              </label>
            </div>
          </div>

          <button
            type="submit"
            style={{ backgroundColor: company.accentColor }}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-white font-semibold hover:opacity-90"
          >
            <Save className="h-3.5 w-3.5" /> Save Company, Template &amp; Printer Settings
          </button>
        </div>

        {/* Printer & Print Preferences Section */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Printer className="h-4 w-4 text-blue-600" /> Printer &amp; Printing Settings
              </h2>
              <p className="text-slate-500">
                Configure your office A4 document printer and 263 POS thermal receipt printer, paper width, copies, and test printing.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestReceiptPrint}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <Printer className="h-3.5 w-3.5 text-emerald-600" /> Test POS Printer
              </button>
              <button
                type="button"
                onClick={handleTestA4Print}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <Printer className="h-3.5 w-3.5 text-blue-600" /> Test A4 Printer
              </button>
            </div>
          </div>

          <datalist id="a4-printer-presets">
            <option value="HP LaserJet Pro M404" />
            <option value="Canon PIXMA G3411" />
            <option value="Epson EcoTank L3250" />
            <option value="Brother HL-L2350DW" />
            <option value="Microsoft Print to PDF" />
            <option value="Save as PDF" />
          </datalist>
          <datalist id="pos-printer-presets">
            <option value="Epson TM-T20III (80mm Thermal)" />
            <option value="Xprinter XP-80C (80mm)" />
            <option value="Xprinter XP-58IIH (58mm)" />
            <option value="Star TSP100 futurePRNT" />
            <option value="Sunmi V2 Pro Built-in Thermal" />
          </datalist>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block font-semibold mb-1">Office A4 Document Printer Name</label>
              <input
                list="a4-printer-presets"
                value={company.a4PrinterName}
                onChange={(e) => setCompany({ ...company, a4PrinterName: e.target.value })}
                placeholder="Enter printer name (e.g. HP LaserJet Pro)"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">POS Receipt / Thermal Printer Name</label>
              <input
                list="pos-printer-presets"
                value={company.posPrinterName}
                onChange={(e) => setCompany({ ...company, posPrinterName: e.target.value })}
                placeholder="Enter POS printer (e.g. Epson TM-T20III)"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">POS Receipt Paper Size</label>
              <select
                value={company.posPaperSize}
                onChange={(e) =>
                  setCompany({ ...company, posPaperSize: e.target.value as '80mm' | '58mm' | 'A4' })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="80mm">80mm Thermal Roll (Standard POS)</option>
                <option value="58mm">58mm Mini Thermal Roll</option>
                <option value="A4">A4 Full Page</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">A4 Document Layout &amp; Paper</label>
              <select
                value={company.a4PaperSize}
                onChange={(e) =>
                  setCompany({ ...company, a4PaperSize: e.target.value as 'A4' | 'A4_LANDSCAPE' | 'LETTER' })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="A4">A4 Portrait (210 × 297mm)</option>
                <option value="A4_LANDSCAPE">A4 Landscape</option>
                <option value="LETTER">US Letter (8.5 × 11in)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Default Copies per Print</label>
              <select
                value={company.printCopies}
                onChange={(e) => setCompany({ ...company, printCopies: Number(e.target.value) || 1 })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono-num"
              >
                <option value={1}>1 Copy</option>
                <option value={2}>2 Copies (Original + File)</option>
                <option value={3}>3 Copies (Customer + Accounts + Dispatch)</option>
              </select>
            </div>
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={company.autoPrintPosReceipt}
                  onChange={(e) => setCompany({ ...company, autoPrintPosReceipt: e.target.checked })}
                />
                Auto-print slip after 263 POS sale
              </label>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={company.autoPrintInvoice}
                  onChange={(e) => setCompany({ ...company, autoPrintInvoice: e.target.checked })}
                />
                Auto-open print preview on Tax Invoice
              </label>
            </div>
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="submit"
              style={{ backgroundColor: company.accentColor }}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg text-white font-semibold hover:opacity-90"
            >
              <Save className="h-3.5 w-3.5" /> Save Printer Setup
            </button>
          </div>
        </div>
      </form>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 mb-6 space-y-3 text-xs">
        <div>
          <h2 className="text-sm font-bold">
            Shared Document Number Sequences (263 POS &amp; 263 Accounts)
          </h2>
          <p className="text-slate-500">
            Quotations, Tax Invoices, and Credit Notes / Returns share one continuous Pastel-style sequence across 263 POS and 263 Accounts.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {sequences
            .filter((s) =>
              ['QUOTATION', 'TAX_INVOICE', 'CREDIT_NOTE', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_NOTE'].includes(
                s.docType
              )
            )
            .map((seq) => (
              <div
                key={seq.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {seq.docType.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono-num text-[11px] font-bold text-blue-600 dark:text-blue-400">
                    Next: {seq.prefix}
                    {String(seq.nextNumber).padStart(seq.padding, '0')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={seq.prefix}
                    onChange={(e) =>
                      setSequences((prev) =>
                        prev.map((x) => (x.id === seq.id ? { ...x, prefix: e.target.value } : x))
                      )
                    }
                    className="w-20 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                    placeholder="Prefix"
                  />
                  <input
                    type="number"
                    min={1}
                    value={seq.nextNumber}
                    onChange={(e) =>
                      setSequences((prev) =>
                        prev.map((x) =>
                          x.id === seq.id ? { ...x, nextNumber: Math.max(1, Number(e.target.value) || 1) } : x
                        )
                      )
                    }
                    className="flex-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-num"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      fetch('/api/settings', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          action: 'UPDATE_SEQUENCE',
                          payload: {
                            docType: seq.docType,
                            prefix: seq.prefix,
                            nextNumber: seq.nextNumber,
                            padding: seq.padding,
                          },
                        }),
                      }).then(async (r) => {
                        if (r.ok) {
                          notify(`Updated ${seq.docType} sequence.`);
                          await loadSettings();
                        } else {
                          const err = await r.json();
                          notify(err.error ?? 'Failed to update sequence', 'error');
                        }
                      })
                    }
                    className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                  >
                    Save
                  </button>
                </div>
              </div>
            ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="font-bold text-sm flex items-center gap-2"><Building className="h-4 w-4" /> Branches</div>
          <div className="flex gap-2">
            <input placeholder="Code" value={newBranch.code} onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })} className="w-24 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input placeholder="Branch Name" value={newBranch.name} onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button
              type="button"
              onClick={() =>
                fetch('/api/settings', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'ADD_BRANCH', payload: newBranch }),
                }).then(() => {
                  setNewBranch({ code: '', name: '' });
                  void loadSettings();
                  void refreshSession();
                })
              }
              className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
            >
              Add
            </button>
          </div>
          {branches.map((b) => (
            <div key={b.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex justify-between">
              <span className="font-semibold">{b.name}</span>
              <span className="font-mono-num text-slate-500">{b.code}</span>
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="font-bold text-sm flex items-center gap-2"><WarehouseIcon className="h-4 w-4" /> Warehouses</div>
          <div className="flex gap-2">
            <input placeholder="Code" value={newWh.code} onChange={(e) => setNewWh({ ...newWh, code: e.target.value })} className="w-24 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <input placeholder="Warehouse Name" value={newWh.name} onChange={(e) => setNewWh({ ...newWh, name: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800" />
            <button
              type="button"
              onClick={() =>
                fetch('/api/settings', {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'ADD_WAREHOUSE', payload: newWh }),
                }).then(() => {
                  setNewWh({ code: '', name: '' });
                  void loadSettings();
                  void refreshSession();
                })
              }
              className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
            >
              Add
            </button>
          </div>
          {warehouses.map((w) => (
            <div key={w.id} className="p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex justify-between">
              <span className="font-semibold">{w.name}</span>
              <span className="font-mono-num text-slate-500">{w.code}</span>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
