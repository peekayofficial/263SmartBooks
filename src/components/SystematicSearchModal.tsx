'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search, X } from 'lucide-react';

export interface SearchModeOption<T> {
  id: string;
  label: string;
  getSortValue: (item: T) => string;
}

export interface SearchColumnDef<T> {
  id: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  render: (item: T) => React.ReactNode;
}

interface SystematicSearchModalProps<T> {
  open: boolean;
  title: string;
  items: T[];
  getKey: (item: T) => string;
  modes: SearchModeOption<T>[];
  columns: SearchColumnDef<T>[];
  getSearchableText?: (item: T) => string;
  onSelect: (item: T) => void;
  onClose: () => void;
  createLabel?: string;
  onCreateNew?: () => void;
  loading?: boolean;
}

export function SystematicSearchModal<T>({
  open,
  title,
  items,
  getKey,
  modes,
  columns,
  getSearchableText,
  onSelect,
  onClose,
  createLabel,
  onCreateNew,
  loading = false,
}: SystematicSearchModalProps<T>) {
  const [activeModeId, setActiveModeId] = useState<string>(modes[0]?.id ?? 'code');
  const [sortAltMode, setSortAltMode] = useState(false);
  const [loadFrom, setLoadFrom] = useState('');
  const [activateFind, setActivateFind] = useState(false);
  const [findText, setFindText] = useState('');
  const [appliedFindText, setAppliedFindText] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const loadFromInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const effectiveMode = useMemo(() => {
    if (sortAltMode && modes[1]) return modes[1];
    return modes.find((m) => m.id === activeModeId) ?? modes[0];
  }, [modes, activeModeId, sortAltMode]);

  const sortedAndFiltered = useMemo(() => {
    if (!effectiveMode) return items;
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const sorted = [...items].sort((a, b) =>
      collator.compare(
        (effectiveMode.getSortValue(a) || '').trim(),
        (effectiveMode.getSortValue(b) || '').trim()
      )
    );

    const startPrefix = loadFrom.trim().toLowerCase();
    let list = sorted;
    if (startPrefix) {
      const exactStarts = sorted.filter((item) =>
        (effectiveMode.getSortValue(item) || '').trim().toLowerCase().startsWith(startPrefix)
      );
      if (exactStarts.length > 0) {
        list = exactStarts;
      } else {
        list = sorted.filter(
          (item) => (effectiveMode.getSortValue(item) || '').trim().toLowerCase() >= startPrefix
        );
      }
    }

    const q = (activateFind ? findText : appliedFindText).trim().toLowerCase();
    if (q) {
      list = list.filter((item) => {
        const hay = getSearchableText
          ? getSearchableText(item).toLowerCase()
          : modes.map((m) => m.getSortValue(item)).join(' ').toLowerCase();
        return hay.includes(q);
      });
    }

    return list;
  }, [items, effectiveMode, loadFrom, activateFind, findText, appliedFindText, getSearchableText, modes]);

  const clampedIdx =
    sortedAndFiltered.length === 0
      ? -1
      : Math.max(0, Math.min(selectedIdx, sortedAndFiltered.length - 1));
  const selectedItem = clampedIdx >= 0 ? sortedAndFiltered[clampedIdx] : null;

  useEffect(() => {
    if (!open) return;
    setTimeout(() => loadFromInputRef.current?.focus(), 40);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        if (modes.length > 1) {
          setSortAltMode((v) => !v);
          setSelectedIdx(0);
        }
        return;
      }
      if (e.key === 'F6' && onCreateNew) {
        e.preventDefault();
        onCreateNew();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(sortedAndFiltered.length - 1, i + 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (e.key === 'Enter' && selectedItem) {
        const activeEl = document.activeElement;
        if (activeEl === findInputRef.current) {
          e.preventDefault();
          setAppliedFindText(findText);
          setActivateFind(true);
          setSelectedIdx(0);
          return;
        }
        e.preventDefault();
        onSelect(selectedItem);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, modes.length, sortedAndFiltered.length, selectedItem, findText, onClose, onSelect, onCreateNew]);

  useEffect(() => {
    if (clampedIdx >= 0) {
      rowRefs.current[clampedIdx]?.scrollIntoView({ block: 'nearest' });
    }
  }, [clampedIdx]);

  if (!open || typeof document === 'undefined') return null;

  const altSortLabel = sortAltMode ? modes[0]?.label ?? 'Code' : modes[1]?.label ?? 'Description';

  return createPortal(
    <div
      className="fixed inset-0 z-[9998] bg-slate-950/65 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] flex flex-col bg-[#eef1f6] dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl border-2 border-slate-400 dark:border-slate-700 shadow-2xl overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Title Header */}
        <div className="px-3.5 py-2.5 bg-gradient-to-r from-[#0f172a] via-[#1e3a8a] to-[#2563eb] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 font-bold text-xs sm:text-sm truncate">
            <Search className="h-4 w-4 text-sky-300 shrink-0" />
            <span className="truncate">{title}</span>
            <span className="hidden sm:inline px-2 py-0.5 rounded bg-white/15 text-[10px] font-semibold">
              A–Z Alphabetical
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search window"
            className="p-1 rounded hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Radio Modes + Select / Cancel Action Bar */}
        <div className="p-3 bg-white dark:bg-slate-900/90 border-b border-slate-300 dark:border-slate-800 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {modes.map((m) => {
                const checked = effectiveMode?.id === m.id;
                return (
                  <label
                    key={m.id}
                    className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-800 dark:text-slate-200"
                  >
                    <input
                      type="radio"
                      name={`search-mode-${title}`}
                      checked={checked}
                      onChange={() => {
                        setSortAltMode(false);
                        setActiveModeId(m.id);
                        setSelectedIdx(0);
                      }}
                      className="accent-blue-600"
                    />
                    <span>{m.label}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!selectedItem}
                onClick={() => selectedItem && onSelect(selectedItem)}
                className="px-4 py-1.5 rounded bg-[#0f172a] hover:bg-blue-700 text-white font-bold shadow-xs disabled:opacity-45"
              >
                Select
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>

          {modes.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setSortAltMode((v) => !v);
                  setSelectedIdx(0);
                }}
                className="font-bold text-blue-700 dark:text-sky-400 hover:underline text-left"
              >
                Press &lt;F3&gt; to sort by {altSortLabel} (Currently sorted A–Z by {effectiveMode?.label})
              </button>
            </div>
          )}

          {/* Load Records From + Activate Find Bar */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center pt-1">
            <div className="md:col-span-6 flex items-center gap-2">
              <label className="font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Load Records From
              </label>
              <input
                ref={loadFromInputRef}
                value={loadFrom}
                onChange={(e) => {
                  setLoadFrom(e.target.value);
                  setSelectedIdx(0);
                }}
                placeholder={`Prefix or start (${effectiveMode?.label ?? 'Code'})...`}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono-num uppercase focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="md:col-span-6 flex flex-wrap sm:flex-nowrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap cursor-pointer">
                <input
                  type="checkbox"
                  checked={activateFind}
                  onChange={(e) => {
                    setActivateFind(e.target.checked);
                    if (e.target.checked) {
                      setTimeout(() => findInputRef.current?.focus(), 20);
                    } else {
                      setFindText('');
                      setAppliedFindText('');
                    }
                    setSelectedIdx(0);
                  }}
                  className="accent-blue-600"
                />
                <span>Activate Find</span>
              </label>
              <input
                ref={findInputRef}
                value={findText}
                onChange={(e) => {
                  setFindText(e.target.value);
                  if (!activateFind && e.target.value) setActivateFind(true);
                  setSelectedIdx(0);
                }}
                placeholder="Contains text..."
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => {
                  setActivateFind(true);
                  setAppliedFindText(findText);
                  setSelectedIdx(0);
                }}
                className="px-3.5 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold shrink-0"
              >
                Find
              </button>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Double click on the line you wish to select or click the Select button.
          </div>
        </div>

        {/* Alphabetical Records Grid */}
        <div className="flex-1 min-h-[240px] bg-white dark:bg-slate-950 overflow-auto">
          {loading ? (
            <div className="py-12 text-center text-slate-500">Loading alphabetical index...</div>
          ) : (
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 bg-slate-200 dark:bg-slate-800 border-b border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 z-10">
                <tr>
                  {columns.map((col) => (
                    <th
                      key={col.id}
                      className={`px-2.5 py-2 font-bold whitespace-nowrap border-r last:border-r-0 border-slate-300/70 dark:border-slate-700 ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sortedAndFiltered.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="p-8 text-center text-slate-500">
                      No matching records found. Clear Load Records From or Find text to list all entries.
                    </td>
                  </tr>
                ) : (
                  sortedAndFiltered.map((item, idx) => {
                    const isSelected = idx === clampedIdx;
                    return (
                      <tr
                        key={getKey(item)}
                        ref={(el) => {
                          rowRefs.current[idx] = el;
                        }}
                        onClick={() => setSelectedIdx(idx)}
                        onDoubleClick={() => onSelect(item)}
                        className={`cursor-pointer transition-colors select-none ${
                          isSelected
                            ? 'bg-blue-700 text-white font-semibold'
                            : 'hover:bg-blue-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {columns.map((col) => (
                          <td
                            key={col.id}
                            className={`px-2.5 py-1.5 border-r last:border-r-0 border-slate-100 dark:border-slate-800/70 ${
                              col.align === 'right'
                                ? 'text-right font-mono-num'
                                : col.align === 'center'
                                  ? 'text-center'
                                  : 'text-left'
                            }`}
                          >
                            {col.render(item)}
                          </td>
                        ))}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-3.5 py-2 bg-slate-100 dark:bg-slate-900 border-t border-slate-300 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
          {onCreateNew ? (
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-bold"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Press &lt;F6&gt; to {createLabel || 'Create a new Record'}</span>
            </button>
          ) : (
            <span className="font-semibold text-slate-500">
              Use ↑/↓ keys and Enter to select
            </span>
          )}
          <span className="font-mono-num text-slate-600 dark:text-slate-400">
            {sortedAndFiltered.length} of {items.length} records • A–Z
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
