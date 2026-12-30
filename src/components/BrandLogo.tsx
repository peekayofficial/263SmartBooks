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
        src="/263smartbooks-mark.png?v=4"
        alt="263smartbooks"
        className={`h-8 w-8 rounded-lg object-contain shrink-0 ${className}`}
      />
    );
  }

  return (
    <img
      src="/263smartbooks-logo.png?v=4"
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
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#0b1736] via-[#122b66] to-[#1d4ed8] text-white p-6">
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="px-6 py-4 rounded-2xl bg-slate-950/65 border border-blue-400/35 shadow-2xl animate-pulse">
          <img
            src="/263smartbooks-logo.png?v=4"
            alt="263smartbooks"
            className="h-11 sm:h-12 w-auto object-contain mx-auto"
          />
        </div>
        <div className="flex items-center gap-2 text-xs sm:text-sm text-blue-100 font-medium">
          <span className="h-2 w-2 rounded-full bg-sky-300 animate-ping" />
          <span>{message}</span>
        </div>
      </div>
    </div>
  );
}
