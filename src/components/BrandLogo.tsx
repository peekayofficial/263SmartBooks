/* eslint-disable @next/next/no-img-element */
'use client';

import React from 'react';

export function BrandLogo({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <img
        src="/263smartbooks-mark.png"
        alt="263smartbooks"
        className={`h-8 w-8 rounded-lg object-contain shrink-0 ${className}`}
      />
    );
  }

  return (
    <img
      src="/263smartbooks-logo.png"
      alt="263smartbooks"
      className={`h-6 sm:h-7 lg:h-8 w-auto object-contain shrink-0 ${className}`}
    />
  );
}

export function BrandLoadingScreen({
  message = 'Loading 263smartbooks...',
}: {
  message?: string;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0f172a] text-white p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="px-6 py-4 rounded-2xl bg-black/80 border border-slate-700/80 shadow-2xl animate-pulse">
          <img
            src="/263smartbooks-logo.png"
            alt="263smartbooks"
            className="h-11 sm:h-12 w-auto object-contain mx-auto"
          />
        </div>
        <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-300 font-medium">
          <span className="h-2 w-2 rounded-full bg-sky-400 animate-ping" />
          <span>{message}</span>
        </div>
      </div>
    </div>
  );
}
