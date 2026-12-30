'use client';

import React, { useState } from 'react';
import { Bluetooth, CheckCircle2, Printer, Radio, Usb, Wifi, X } from 'lucide-react';
import { useApp, type PrinterProfile } from '@/components/AppContext';
import {
  scanBluetoothPrinters,
  scanNearbyWifiPrinters,
  scanSerialWirelessPrinter,
  scanUsbPrinters,
  type DiscoveredPrinterCandidate,
} from '@/lib/printer-wireless';

function makePrinterId(): string {
  return `prt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function WirelessPrinterModal({
  open,
  onClose,
  defaultRole = 'POS',
}: {
  open: boolean;
  onClose: () => void;
  defaultRole?: 'POS' | 'A4';
}) {
  const { session, refreshSession, notify } = useApp();
  const [scanning, setScanning] = useState(false);
  const [scanSubnet, setScanSubnet] = useState('192.168.1');
  const [scanManualIp, setScanManualIp] = useState('');
  const [scanPort, setScanPort] = useState<'9100' | '631' | '80'>(
    defaultRole === 'POS' ? '9100' : '631'
  );
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredPrinterCandidate[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);

  if (!open) return null;

  const upsertDiscovered = (item: DiscoveredPrinterCandidate) => {
    setDiscovered((prev) => [item, ...prev.filter((p) => p.id !== item.id)]);
  };

  const handleBluetooth = async () => {
    setScanning(true);
    setScanNote('Scanning nearby Bluetooth printers...');
    const res = await scanBluetoothPrinters();
    if (res.printer) upsertDiscovered(res.printer);
    setScanNote(res.message);
    setScanning(false);
  };

  const handleSerial = async () => {
    setScanning(true);
    const res = await scanSerialWirelessPrinter();
    if (res.printer) upsertDiscovered(res.printer);
    setScanNote(res.message);
    setScanning(false);
  };

  const handleUsb = async () => {
    setScanning(true);
    const res = await scanUsbPrinters();
    if (res.printer) upsertDiscovered(res.printer);
    setScanNote(res.message);
    setScanning(false);
  };

  const handleWifiScan = async () => {
    setScanning(true);
    setScanNote(`Scanning nearby Wi-Fi printers (${scanSubnet}.x · port ${scanPort})...`);
    const res = await scanNearbyWifiPrinters({
      subnet: scanSubnet,
      manualIp: scanManualIp,
      port: scanPort,
    });
    setDiscovered((prev) => [
      ...res.found,
      ...prev.filter((old) => !res.found.some((f) => f.id === old.id)),
    ]);
    setScanNote(res.note);
    setScanning(false);
  };

  const handleConnect = async (item: DiscoveredPrinterCandidate) => {
    if (!session) return;
    setSavingId(item.id);
    try {
      const existingTpl = session.company.invoiceTemplateJson ?? {};
      const existingPrinters = Array.isArray(existingTpl.printers) ? existingTpl.printers : [];
      const created: PrinterProfile = {
        id: makePrinterId(),
        name: item.name,
        role: item.suggestedRole,
        connection: item.connection,
        address: item.address,
        paperSize: item.suggestedPaper,
        copies: 1,
        isDefaultPos: item.suggestedRole === 'POS',
        isDefaultA4: item.suggestedRole === 'A4',
      };
      const updatedPrinters: PrinterProfile[] = existingPrinters.map((p) => ({
        ...p,
        isDefaultPos: created.role === 'POS' ? false : p.isDefaultPos,
        isDefaultA4: created.role === 'A4' ? false : p.isDefaultA4,
      }));
      updatedPrinters.unshift(created);

      const nextTpl = {
        ...existingTpl,
        printers: updatedPrinters,
        ...(created.role === 'POS'
          ? { posPrinterName: created.name, posPaperSize: created.paperSize === '58mm' ? '58mm' : '80mm' }
          : { a4PrinterName: created.name }),
      };

      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_COMPANY',
          payload: { invoiceTemplateJson: nextTpl },
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        notify(d.error ?? 'Could not save printer', 'error');
        return;
      }
      await refreshSession();
      notify(`Connected "${created.name}".`);
      onClose();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-3 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden text-xs max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Radio className="h-4 w-4 text-sky-400" />
            <span>Scan Wireless Printers</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-white/15">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleBluetooth()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-60"
            >
              <Bluetooth className="h-4 w-4" />
              <span>Scan Bluetooth</span>
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleWifiScan()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#0f172a] hover:bg-slate-800 dark:bg-slate-800 text-white font-bold disabled:opacity-60"
            >
              <Wifi className="h-4 w-4 text-sky-400" />
              <span>Scan Wi-Fi Nearby</span>
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void handleUsb()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Usb className="h-4 w-4 text-blue-600" />
              <span>USB / Serial</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block font-semibold text-[11px] mb-1">Subnet</label>
              <input
                value={scanSubnet}
                onChange={(e) => setScanSubnet(e.target.value)}
                placeholder="192.168.1"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-[11px] mb-1">Printer IP</label>
              <input
                value={scanManualIp}
                onChange={(e) => setScanManualIp(e.target.value)}
                placeholder="192.168.1.100"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold text-[11px] mb-1">Port</label>
              <select
                value={scanPort}
                onChange={(e) => setScanPort(e.target.value as '9100' | '631' | '80')}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num"
              >
                <option value="9100">9100 (POS)</option>
                <option value="631">631 (AirPrint/A4)</option>
                <option value="80">80 (Web)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <button
              type="button"
              onClick={() => void handleSerial()}
              className="text-blue-600 font-semibold hover:underline"
            >
              Pair Bluetooth COM / Serial Port
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 font-semibold hover:underline"
            >
              <Printer className="h-3.5 w-3.5" /> Test System Print
            </button>
          </div>

          {scanNote && (
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200">
              {scanNote}
            </div>
          )}

          {discovered.length > 0 && (
            <div className="space-y-2">
              {discovered.map((d) => (
                <div
                  key={d.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">{d.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono-num truncate">
                      {d.detail}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={savingId === d.id}
                    onClick={() => void handleConnect(d)}
                    className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {savingId === d.id ? 'Saving...' : 'Connect'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
