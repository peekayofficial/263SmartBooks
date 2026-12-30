'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { Copy, Download, FileText, Image as ImageIcon, MessageCircle, Check } from 'lucide-react';
import { PLAN_CATALOG, SUPPORT_CONTACT, type PlanCode } from '@/lib/plans';
import {
  copyLicenseVoucherImage,
  copyLicenseVoucherText,
  downloadLicenseVoucherPdf,
  downloadLicenseVoucherPng,
  getWhatsAppShareUrlForVoucher,
  type LicenseVoucherPayload,
} from '@/lib/license-voucher';

export function LicenseVoucherCard({
  voucher,
  onNotify,
}: {
  voucher: LicenseVoucherPayload;
  onNotify?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  const planCode = (voucher.planCode?.toUpperCase() as PlanCode) || 'BUSINESS';
  const def = PLAN_CATALOG[planCode] ?? PLAN_CATALOG.BUSINESS;
  const cycle = voucher.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const durationDays = voucher.durationDays ?? (cycle === 'YEARLY' ? 365 : 30);
  const priceLabel =
    def.monthlyPriceUsd === 0
      ? 'Free'
      : cycle === 'YEARLY'
        ? `US$${def.yearlyPriceUsd.toFixed(0)}/yr`
        : `US$${def.monthlyPriceUsd.toFixed(2)}/mo`;

  const displayPin = voucher.formattedCode || voucher.code;

  const handlePdf = async () => {
    setBusy('pdf');
    try {
      await downloadLicenseVoucherPdf(voucher);
      onNotify?.('Downloaded branded PDF voucher with 263 Smart Books logo.');
    } catch {
      onNotify?.('Could not generate PDF voucher.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handlePng = async () => {
    setBusy('png');
    try {
      await downloadLicenseVoucherPng(voucher);
      onNotify?.('Downloaded voucher image (PNG) ready to send on WhatsApp.');
    } catch {
      onNotify?.('Could not generate PNG voucher image.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    setBusy('copy');
    try {
      await copyLicenseVoucherText(voucher);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
      onNotify?.('Copied 18-digit PIN & 263 Smart Books activation details!');
    } catch {
      onNotify?.('Clipboard unavailable — select PIN manually.', 'info');
    } finally {
      setBusy(null);
    }
  };

  const handleCopyImg = async () => {
    setBusy('copyimg');
    try {
      const mode = await copyLicenseVoucherImage(voucher);
      onNotify?.(
        mode === 'image'
          ? 'Copied voucher image! Paste straight into WhatsApp or chat.'
          : 'Copied voucher details as text.'
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl overflow-hidden border border-blue-400/50 bg-gradient-to-br from-[#0b1224] via-[#102454] to-[#1d4ed8] text-white shadow-lg">
      {/* Branded Preview Strip */}
      <div className="p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-12 rounded-xl bg-white p-1 flex items-center justify-center shrink-0 shadow-xs">
              <Image
                src="/263smartbooks-logo.png?v=4"
                alt="263 Smart Books"
                width={40}
                height={32}
                className="h-full w-full object-contain"
              />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight leading-tight">
                263 SMART BOOKS
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-blue-200">
                18-Digit Licence PIN Voucher
              </div>
            </div>
          </div>

          <div className="text-right">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[10px] font-extrabold uppercase tracking-wider text-sky-200">
              {def.name} · {cycle}
            </span>
            <div className="text-[11px] text-blue-100 mt-0.5 font-mono-num">
              {priceLabel} · {durationDays} Days
            </div>
          </div>
        </div>

        {voucher.issuedForLabel && (
          <div className="px-3 py-1.5 rounded-lg bg-white/10 text-[11px] flex items-center justify-between gap-2">
            <span className="text-blue-200">Issued To:</span>
            <strong className="text-white truncate">{voucher.issuedForLabel}</strong>
          </div>
        )}

        {/* Crisp PIN Window */}
        <div className="rounded-xl bg-white text-slate-900 px-4 py-3 text-center shadow-inner border-2 border-sky-300">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-blue-800">
            18-Digit Activation PIN
          </div>
          <div className="font-mono-num text-lg sm:text-xl font-extrabold tracking-widest text-slate-950 mt-0.5 select-all">
            {displayPin}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            Helpline: {SUPPORT_CONTACT.helplineDisplay} · {SUPPORT_CONTACT.email}
          </div>
        </div>

        {/* Export & Send Bar: PDF | Image | Copy | WhatsApp */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-0.5">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handlePdf()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white text-slate-900 hover:bg-blue-50 font-bold text-[11px] shadow-xs disabled:opacity-60"
          >
            <FileText className="h-3.5 w-3.5 text-blue-700" />
            {busy === 'pdf' ? 'Saving...' : 'PDF Voucher'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handlePng()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px] shadow-xs disabled:opacity-60"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {busy === 'png' ? 'Saving...' : 'Image (PNG)'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleCopy()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-[11px] disabled:opacity-60"
          >
            {copiedText ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedText ? 'Copied!' : 'Copy PIN'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleCopyImg()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-[11px] disabled:opacity-60"
            title="Copy graphic card image to clipboard to paste directly into WhatsApp"
          >
            <Download className="h-3.5 w-3.5" />
            {busy === 'copyimg' ? 'Copying...' : 'Copy Image'}
          </button>

          <a
            href={getWhatsAppShareUrlForVoucher(voucher)}
            target="_blank"
            rel="noopener noreferrer"
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] shadow-xs"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}
