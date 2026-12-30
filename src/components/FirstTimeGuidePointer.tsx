'use client';

import React, { useEffect, useState } from 'react';
import { MousePointerClick, X } from 'lucide-react';

const GUIDE_PREFIX = 'sb263_guide_seen_v1';

function readSeen(key: string): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(`${GUIDE_PREFIX}:${key}`) === '1';
  } catch {
    return true;
  }
}

export function markGuideSeen(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${GUIDE_PREFIX}:${key}`, '1');
    window.dispatchEvent(new Event('sb263-guide-changed'));
  } catch {
    // ignore storage limits
  }
}

export function resetAllGuides(): void {
  if (typeof window === 'undefined') return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(`${GUIDE_PREFIX}:`)) keys.push(k);
    }
    for (const k of keys) window.localStorage.removeItem(k);
    window.dispatchEvent(new Event('sb263-guide-changed'));
  } catch {
    // ignore
  }
}

export function useFirstTimeGuide(guideId: string, active = true) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!active) {
      Promise.resolve().then(() => setVisible(false));
      return;
    }
    const sync = () => setVisible(!readSeen(guideId));
    Promise.resolve().then(sync);
    window.addEventListener('sb263-guide-changed', sync);
    return () => window.removeEventListener('sb263-guide-changed', sync);
  }, [guideId, active]);

  const dismiss = () => {
    markGuideSeen(guideId);
    setVisible(false);
  };

  return { visible, dismiss };
}

/**
 * Responsive animated cursor callout that points cleanly toward an interactive
 * target for first-time users without blocking clicks or causing horizontal overflow.
 */
export function FirstTimeGuidePointer({
  guideId,
  label,
  active = true,
  placement = 'bottom',
  align = 'end',
  onDismiss,
}: {
  guideId: string;
  label: string;
  active?: boolean;
  placement?: 'top' | 'bottom';
  align?: 'start' | 'center' | 'end' | 'responsive-end';
  onDismiss?: () => void;
}) {
  const { visible, dismiss } = useFirstTimeGuide(guideId, active);

  if (!visible) return null;

  const alignCls =
    align === 'start'
      ? 'left-0'
      : align === 'center'
        ? 'left-1/2 -translate-x-1/2'
        : align === 'responsive-end'
          ? 'left-0 sm:left-auto sm:right-0'
          : 'right-0';

  const posCls = placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none absolute ${posCls} ${alignCls} z-40 max-w-[190px] sm:max-w-[230px] animate-bounce`}
    >
      <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#1d4ed8] to-[#0f172a] text-white px-2.5 py-1.5 shadow-xl border border-sky-300/70 text-[11px] font-extrabold whitespace-nowrap">
        <MousePointerClick className="h-3.5 w-3.5 text-sky-300 shrink-0" />
        <span>{label}</span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            dismiss();
            onDismiss?.();
          }}
          aria-label={`Dismiss ${label} hint`}
          className="ml-0.5 rounded-full p-0.5 hover:bg-white/20 text-blue-100"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
