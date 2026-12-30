'use client';

import {
  formatLicenseCode,
  normalizeLicenseCode,
  PLAN_CATALOG,
  SUPPORT_CONTACT,
  type BillingCycle,
  type PlanCode,
} from '@/lib/plans';

export interface LicenseVoucherPayload {
  code: string;
  formattedCode?: string;
  planCode: PlanCode | string;
  billingCycle: BillingCycle | string;
  durationDays?: number;
  issuedForLabel?: string | null;
  createdAt?: string | null;
}

const PLAN_ACCENT: Record<string, { badgeBg: string; badgeText: string; accent: string }> = {
  BASIC: { badgeBg: '#065f46', badgeText: '#6ee7b7', accent: '#10b981' },
  BUSINESS: { badgeBg: '#78350f', badgeText: '#fcd34d', accent: '#f59e0b' },
  PREMIUM: { badgeBg: '#1e3a8a', badgeText: '#93c5fd', accent: '#38bdf8' },
  FREE: { badgeBg: '#334155', badgeText: '#cbd5e1', accent: '#94a3b8' },
};

function getPlanSummary(v: LicenseVoucherPayload) {
  const code = (v.planCode?.toUpperCase() as PlanCode) || 'BUSINESS';
  const def = PLAN_CATALOG[code] ?? PLAN_CATALOG.BUSINESS;
  const cycle = v.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const priceLabel =
    def.monthlyPriceUsd === 0
      ? 'Free'
      : cycle === 'YEARLY'
        ? `US$${def.yearlyPriceUsd.toFixed(0)} / year`
        : `US$${def.monthlyPriceUsd.toFixed(2)} / month`;
  const durationDays = v.durationDays ?? (cycle === 'YEARLY' ? 365 : 30);
  const raw = normalizeLicenseCode(v.code || v.formattedCode || '');
  const formatted = v.formattedCode || formatLicenseCode(raw);
  const issuedFor = v.issuedForLabel?.trim() || 'Valued 263 Smart Books Customer';
  const issuedDate = v.createdAt
    ? new Date(v.createdAt).toLocaleDateString('en-ZW', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : new Date().toLocaleDateString('en-ZW', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });

  return {
    planCode: code,
    planName: def.name,
    cycle,
    priceLabel,
    durationDays,
    raw,
    formatted,
    issuedFor,
    issuedDate,
    tagline: def.tagline,
  };
}

export function buildBrandedLicenseMessage(v: LicenseVoucherPayload): string {
  const s = getPlanSummary(v);
  return [
    '*263 SMART BOOKS — OFFICIAL LICENCE PIN*',
    `Customer / Shop: ${s.issuedFor}`,
    `Plan: ${s.planName} (${s.cycle} · ${s.durationDays} Days · ${s.priceLabel})`,
    `18-Digit PIN: *${s.formatted}*`,
    '',
    'How to activate:',
    '1. Open 263 Smart Books -> Plan (or Settings -> Licenses)',
    '2. Enter the 18-digit PIN above',
    '3. Click Activate Plan',
    '',
    `Support: ${SUPPORT_CONTACT.helplineDisplay} | ${SUPPORT_CONTACT.email}`,
  ].join('\n');
}

function loadBrandLogo(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => {
      // Fallback to icon mark
      const mark = new Image();
      mark.crossOrigin = 'anonymous';
      mark.onload = () => resolve(mark);
      mark.onerror = () => resolve(null);
      mark.src = '/263smartbooks-mark.png?v=4';
    };
    img.src = '/263smartbooks-logo.png?v=4';
  });
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderLicenseVoucherCanvas(
  v: LicenseVoucherPayload
): Promise<HTMLCanvasElement> {
  const s = getPlanSummary(v);
  const palette = PLAN_ACCENT[s.planCode] ?? PLAN_ACCENT.PREMIUM;
  const W = 1040;
  const H = 600;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // Background navy-to-royal-blue gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0b1224');
  bg.addColorStop(0.55, '#102454');
  bg.addColorStop(1, '#1d4ed8');
  ctx.fillStyle = bg;
  roundRect(ctx, 0, 0, W, H, 28);
  ctx.fill();

  // Subtle decorative glow circles
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(W - 80, 90, 210, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(110, H - 50, 170, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Top accent bar
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, W, 10);

  // Header brand badge + logo
  const logo = await loadBrandLogo();
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, 44, 40, 106, 84, 16);
  ctx.fill();

  if (logo) {
    const pad = 10;
    const maxW = 106 - pad * 2;
    const maxH = 84 - pad * 2;
    const ratio = Math.min(maxW / logo.width, maxH / logo.height);
    const dw = logo.width * ratio;
    const dh = logo.height * ratio;
    ctx.drawImage(logo, 44 + (106 - dw) / 2, 40 + (84 - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#1d4ed8';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('263', 68, 92);
  }

  // Brand title & subtitle
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('263 SMART BOOKS', 172, 74);

  ctx.fillStyle = '#93c5fd';
  ctx.font = 'bold 14px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('OFFICIAL SUBSCRIPTION LICENCE PIN VOUCHER', 172, 102);

  // Plan pill top-right
  const pillText = `${s.planName.toUpperCase()} PLAN · ${s.cycle}`;
  ctx.font = 'bold 15px system-ui, -apple-system, Segoe UI, sans-serif';
  const pillWidth = Math.max(230, ctx.measureText(pillText).width + 44);
  ctx.fillStyle = palette.badgeBg;
  roundRect(ctx, W - pillWidth - 44, 46, pillWidth, 42, 21);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = palette.badgeText;
  ctx.fillText(pillText, W - pillWidth - 22, 72);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 15px system-ui, -apple-system, Segoe UI, sans-serif';
  const rightMeta = `${s.priceLabel}  •  Valid ${s.durationDays} Days`;
  const rmWidth = ctx.measureText(rightMeta).width;
  ctx.fillText(rightMeta, W - 44 - rmWidth, 114);

  // Issued-to strip
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  roundRect(ctx, 44, 154, W - 88, 66, 14);
  ctx.fill();

  ctx.fillStyle = '#93c5fd';
  ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('ISSUED TO SHOP / CUSTOMER', 66, 178);
  ctx.fillText('ISSUED DATE', W - 260, 178);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
  const labelTrunc = s.issuedFor.length > 44 ? `${s.issuedFor.slice(0, 41)}...` : s.issuedFor;
  ctx.fillText(labelTrunc, 66, 206);
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(s.issuedDate, W - 260, 206);

  // Center bright 18-digit PIN card
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, 44, 244, W - 88, 166, 20);
  ctx.fill();
  ctx.strokeStyle = '#60a5fa';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#1e3a8a';
  ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
  const pinLabel = '18-DIGIT LICENCE ACTIVATION PIN';
  const pinLabelW = ctx.measureText(pinLabel).width;
  ctx.fillText(pinLabel, (W - pinLabelW) / 2, 282);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 46px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const pinW = ctx.measureText(s.formatted).width;
  ctx.fillText(s.formatted, (W - pinW) / 2, 344);

  ctx.fillStyle = '#475569';
  ctx.font = '600 14px system-ui, -apple-system, sans-serif';
  const subHint = 'Single-use activation PIN • Keep confidential until entered in your shop';
  const shW = ctx.measureText(subHint).width;
  ctx.fillText(subHint, (W - shW) / 2, 384);

  // How to activate steps
  ctx.fillStyle = '#bfdbfe';
  ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('HOW TO ACTIVATE:', 48, 448);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '500 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    '1. Open 263 Smart Books -> Plan (or Settings -> Licenses)   2. Enter your 18-digit PIN   3. Tap Activate Plan',
    48,
    476
  );

  // Footer divider & support bar
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(44, 514);
  ctx.lineTo(W - 44, 514);
  ctx.stroke();

  ctx.fillStyle = '#93c5fd';
  ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Helpline / WhatsApp: ${SUPPORT_CONTACT.helplineDisplay}   •   Email: ${SUPPORT_CONTACT.email}`,
    48,
    552
  );

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 14px system-ui, -apple-system, sans-serif';
  const webTxt = 'www.263smartbooks.co.zw';
  ctx.fillText(webTxt, W - 48 - ctx.measureText(webTxt).width, 552);

  return canvas;
}

function makeSafeFilename(v: LicenseVoucherPayload, ext: 'png' | 'pdf'): string {
  const s = getPlanSummary(v);
  const tail = s.raw.slice(-6) || 'PIN';
  const who = s.issuedFor
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20);
  return `263smartbooks-PIN-${s.planCode}-${who || tail}-${tail}.${ext}`;
}

export async function downloadLicenseVoucherPng(v: LicenseVoucherPayload): Promise<void> {
  const canvas = await renderLicenseVoucherCanvas(v);
  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = makeSafeFilename(v, 'png');
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function downloadLicenseVoucherPdf(v: LicenseVoucherPayload): Promise<void> {
  const s = getPlanSummary(v);
  const [{ jsPDF }, canvas] = await Promise.all([
    import('jspdf'),
    renderLicenseVoucherCanvas(v),
  ]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();

  // Top header bar with logo
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 34, 'F');

  // Embed voucher card PNG cleanly near top & add crisp text receipt section below
  const logo = await loadBrandLogo();
  if (logo) {
    const lc = document.createElement('canvas');
    lc.width = logo.width;
    lc.height = logo.height;
    const lctx = lc.getContext('2d');
    if (lctx) {
      lctx.drawImage(logo, 0, 0);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14, 5, 28, 24, 3, 3, 'F');
      const r = Math.min(24 / logo.width, 20 / logo.height);
      const dw = logo.width * r;
      const dh = logo.height * r;
      doc.addImage(
        lc.toDataURL('image/png'),
        'PNG',
        14 + (28 - dw) / 2,
        5 + (24 - dh) / 2,
        dw,
        dh
      );
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('263 SMART BOOKS', 48, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(147, 197, 253);
  doc.text('OFFICIAL 18-DIGIT SUBSCRIPTION LICENCE PIN VOUCHER', 48, 22);
  doc.setTextColor(226, 232, 240);
  doc.text(`Issued: ${s.issuedDate}`, pageW - 14, 15, { align: 'right' });
  doc.text(`Valid: ${s.durationDays} Days`, pageW - 14, 22, { align: 'right' });

  // Embed the high-res graphic voucher card
  const imgData = canvas.toDataURL('image/png');
  const cardW = pageW - 28;
  const cardH = cardW * (600 / 1040);
  doc.addImage(imgData, 'PNG', 14, 44, cardW, cardH);

  // Copyable plain-text summary box below graphic card for easy reading/typing
  const boxY = 44 + cardH + 12;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, boxY, pageW - 28, 72, 3, 3, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Voucher Details & Activation Instructions', 20, boxY + 10);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Customer / Shop: ${s.issuedFor}`, 20, boxY + 19);
  doc.text(`Subscription Plan: ${s.planName} (${s.cycle}) — ${s.priceLabel}`, 20, boxY + 26);

  doc.setFont('courier', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(29, 78, 216);
  doc.text(`PIN: ${s.formatted}`, 20, boxY + 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text('1. Sign in to your shop at www.263smartbooks.co.zw (or open your desktop/mobile app).', 20, boxY + 46);
  doc.text('2. Go to Plan (or Settings -> Section 4: Licenses & Admin PIN) and select "Activate Plan".', 20, boxY + 52);
  doc.text('3. Type or paste the 18-digit PIN exactly above and tap Activate Plan.', 20, boxY + 58);

  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `263 Smart Books Support: Helpline / WhatsApp ${SUPPORT_CONTACT.helplineDisplay} • ${SUPPORT_CONTACT.email}`,
    pageW / 2,
    282,
    { align: 'center' }
  );

  doc.save(makeSafeFilename(v, 'pdf'));
}

export async function copyLicenseVoucherText(v: LicenseVoucherPayload): Promise<void> {
  const msg = buildBrandedLicenseMessage(v);
  await navigator.clipboard.writeText(msg);
}

export async function copyLicenseVoucherImage(
  v: LicenseVoucherPayload
): Promise<'image' | 'text'> {
  try {
    const canvas = await renderLicenseVoucherCanvas(v);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (
      blob &&
      typeof ClipboardItem !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function'
    ) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'image';
    }
  } catch {
    // Fallback to branded text below
  }
  await copyLicenseVoucherText(v);
  return 'text';
}

export function getWhatsAppShareUrlForVoucher(v: LicenseVoucherPayload): string {
  const msg = buildBrandedLicenseMessage(v);
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}
