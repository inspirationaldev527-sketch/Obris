import React, { useEffect, useMemo, useState } from 'react';
import { Layers, CheckCircle2, FileArchive, FileText, FileSpreadsheet, ShieldCheck, ArrowRight } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import {
  downloadBulkTicketsPdf,
  downloadBulkTicketsZip,
  exportTicketsCsv,
  exportTicketsExcel,
  formatMoney,
} from '../lib/exports.ts';
import { DigitalTicketCard } from './DigitalTicketCard.tsx';
import type { BatchRecord, BrandingConfig, EventRecord, TicketCategory, TicketRecord } from '../types.ts';

interface GenerateTicketsViewProps {
  events: EventRecord[];
  categories: TicketCategory[];
  branding: BrandingConfig;
  preselectedEventId?: number | null;
  onGenerated: () => Promise<void>;
  onViewAllTickets: () => void;
}

export const GenerateTicketsView: React.FC<GenerateTicketsViewProps> = ({
  events,
  categories,
  branding,
  preselectedEventId,
  onGenerated,
  onViewAllTickets,
}) => {
  const [eventId, setEventId] = useState<number>(preselectedEventId || events[0]?.id || 0);
  const eventCats = useMemo(() => categories.filter((c) => c.event_id === eventId), [categories, eventId]);
  const [categoryId, setCategoryId] = useState<number>(eventCats[0]?.id || 0);
  const [quantity, setQuantity] = useState<string>('50');
  const [unitPrice, setUnitPrice] = useState<string>('10000');
  const [distributionStatus, setDistributionStatus] = useState<'GENERATED' | 'DISTRIBUTED' | 'SOLD'>('GENERATED');
  const [holderName, setHolderName] = useState('');
  const [holderEmail, setHolderEmail] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const [generating, setGenerating] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState('');
  const [lastResult, setLastResult] = useState<{
    batch: BatchRecord;
    generatedCount: number;
    sampleTickets: TicketRecord[];
  } | null>(null);
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [exportProgress, setExportProgress] = useState<string>('');

  useEffect(() => {
    if (preselectedEventId) setEventId(preselectedEventId);
  }, [preselectedEventId]);

  useEffect(() => {
    if (!eventId && events[0]) setEventId(events[0].id);
  }, [events, eventId]);

  useEffect(() => {
    const first = eventCats[0];
    if (first && !eventCats.some((c) => c.id === categoryId)) {
      setCategoryId(first.id);
      setUnitPrice(String(first.price));
    }
  }, [eventCats, categoryId]);

  const loadBatches = async () => {
    try {
      const res = await apiRequest<{ batches: BatchRecord[] }>('/api/batches');
      setBatches(res.batches);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadBatches();
  }, []);

  const selectedEvent = events.find((e) => e.id === eventId);
  const selectedCategory = eventCats.find((c) => c.id === categoryId);
  const parsedQty = Math.max(0, Math.floor(Number(quantity) || 0));
  const parsedPrice = Math.max(0, Number(unitPrice) || 0);

  const handleCategoryChange = (newCatId: number) => {
    setCategoryId(newCatId);
    const cat = eventCats.find((c) => c.id === newCatId);
    if (cat) setUnitPrice(String(cat.price));
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventId || !categoryId || parsedQty < 1) {
      setError('Select an event, category, and valid ticket quantity.');
      return;
    }

    setError('');
    setGenerating(true);
    setProgressPct(25);

    const timer = window.setInterval(() => {
      setProgressPct((p) => (p < 88 ? p + 12 : p));
    }, 150);

    try {
      const res = await apiRequest<{
        batch: BatchRecord;
        generatedCount: number;
        sampleTickets: TicketRecord[];
      }>('/api/tickets/generate', {
        method: 'POST',
        body: JSON.stringify({
          eventId,
          categoryId,
          quantity: parsedQty,
          unitPrice: parsedPrice,
          distributionStatus,
          holderName: parsedQty === 1 ? holderName : '',
          holderEmail: parsedQty === 1 ? holderEmail : '',
          idempotencyKey,
        }),
      });
      setProgressPct(100);
      setLastResult(res);
      setIdempotencyKey(`batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      await Promise.all([loadBatches(), onGenerated()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch generation failed.');
    } finally {
      window.clearInterval(timer);
      setGenerating(false);
    }
  };

  const fetchBatchTickets = async (batchId: number) => {
    const res = await apiRequest<{ tickets: TicketRecord[] }>(`/api/tickets/export?batchId=${batchId}&limit=5000`);
    return res.tickets;
  };

  const handleBatchExport = async (batchId: number, kind: 'ZIP' | 'PDF' | 'CSV' | 'XLSX') => {
    try {
      setError('');
      setExportProgress(`Preparing ${kind}...`);
      const tickets = await fetchBatchTickets(batchId);
      if (kind === 'ZIP') {
        await downloadBulkTicketsZip(tickets, branding, (done, total) => {
          setExportProgress(`Rendering passes: ${done}/${total}`);
        });
      } else if (kind === 'PDF') {
        await downloadBulkTicketsPdf(tickets, branding);
      } else if (kind === 'CSV') {
        exportTicketsCsv(tickets, `batch-${batchId}-tickets.csv`);
      } else {
        exportTicketsExcel(tickets, `batch-${batchId}-tickets.xlsx`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch export failed.');
    } finally {
      setExportProgress('');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
          Automatic Ticket Generation
        </h1>
        <p className="text-sm text-[#525252] mt-1">
          Specify an exact quantity to atomically generate unique ticket IDs, cryptographically random QR tokens, and print-ready passes.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Form */}
        <form onSubmit={handleGenerate} className="lg:col-span-7 rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-5">
          {error && (
            <div className="p-3.5 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs font-medium text-[#171717]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">Target Event *</label>
              <select
                value={eventId}
                onChange={(e) => setEventId(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm bg-white"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name} ({ev.event_date} · {ev.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">Ticket Category *</label>
              <select
                value={categoryId}
                onChange={(e) => handleCategoryChange(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm bg-white"
              >
                {eventCats.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name} ({formatMoney(cat.price, branding.currencySymbol)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">
                Unit Price ({branding.currencySymbol})
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm font-mono tabular-nums"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-[#171717]">Exact Number of Tickets *</label>
                <div className="flex items-center gap-1.5">
                  {[1, 50, 100, 500].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQuantity(String(preset))}
                      className={`px-2 py-0.5 rounded text-xs font-mono cursor-pointer border ${
                        Number(quantity) === preset
                          ? 'bg-[#F58220] text-white border-[#F58220]'
                          : 'bg-white text-[#525252] border-[#E5E5E5] hover:border-[#F58220]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min="1"
                max="10000"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3.5 py-3 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-lg font-mono font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1.5">Initial Status</label>
              <select
                value={distributionStatus}
                onChange={(e) => setDistributionStatus(e.target.value as 'GENERATED' | 'DISTRIBUTED' | 'SOLD')}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm bg-white"
              >
                <option value="GENERATED">Generated Inventory Stock</option>
                <option value="DISTRIBUTED">Distributed Batch</option>
                <option value="SOLD">Marked Sold</option>
              </select>
            </div>

            {parsedQty === 1 && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#171717] mb-1.5">Holder Name (Optional)</label>
                  <input
                    type="text"
                    value={holderName}
                    onChange={(e) => setHolderName(e.target.value)}
                    placeholder="Individual attendee name"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#171717] mb-1.5">Holder Email (Optional)</label>
                  <input
                    type="email"
                    value={holderEmail}
                    onChange={(e) => setHolderEmail(e.target.value)}
                    placeholder="attendee@domain.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
                  />
                </div>
              </>
            )}
          </div>

          {generating && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#171717]">
                <span>Generating {parsedQty.toLocaleString()} cryptographically unique passes...</span>
                <span className="font-mono tabular-nums">{progressPct}%</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#FFF6EE] overflow-hidden">
                <div
                  className="h-full bg-[#F58220] transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={generating || !eventId || !categoryId}
            className="w-full py-3.5 px-6 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>GENERATE {parsedQty > 0 ? parsedQty.toLocaleString() : ''} TICKETS</span>
          </button>
        </form>

        {/* Right Batch Preview */}
        <div className="lg:col-span-5 rounded-2xl border border-[#F58220] bg-[#FFF6EE] p-6 space-y-4">
          <div className="flex items-center gap-2 text-[#F58220]">
            <ShieldCheck className="w-5 h-5" />
            <h2 className="font-display text-base font-bold text-[#171717]">Pre-Generation Batch Preview</h2>
          </div>

          <div className="bg-white rounded-xl border border-[#E5E5E5] divide-y divide-[#E5E5E5] text-sm">
            <div className="px-4 py-3 flex justify-between gap-2">
              <span className="text-[#525252]">Event</span>
              <span className="font-semibold text-[#171717] text-right truncate">{selectedEvent?.name || '-'}</span>
            </div>
            <div className="px-4 py-3 flex justify-between gap-2">
              <span className="text-[#525252]">Category</span>
              <span className="font-semibold text-[#171717]">{selectedCategory?.name || '-'}</span>
            </div>
            <div className="px-4 py-3 flex justify-between gap-2">
              <span className="text-[#525252]">Exact Quantity</span>
              <span className="font-mono font-bold text-[#F58220] tabular-nums">{parsedQty.toLocaleString()}</span>
            </div>
            <div className="px-4 py-3 flex justify-between gap-2">
              <span className="text-[#525252]">Ticket Price</span>
              <span className="font-mono font-semibold text-[#171717] tabular-nums">
                {formatMoney(parsedPrice, branding.currencySymbol)}
              </span>
            </div>
            <div className="px-4 py-3 flex justify-between gap-2">
              <span className="text-[#525252]">Batch Face Value</span>
              <span className="font-mono font-bold text-[#171717] tabular-nums">
                {formatMoney(parsedQty * parsedPrice, branding.currencySymbol)}
              </span>
            </div>
          </div>

          <p className="text-xs text-[#525252] leading-relaxed">
            Every ticket receives a server-generated 144-bit opaque token, SHA-256 hash index, unique serial number, and transactional batch guarantee so zero partial batches occur.
          </p>
        </div>
      </div>

      {/* Generation Success Banner & Sample Pass Preview */}
      {lastResult && (
        <div className="rounded-2xl border-2 border-[#F58220] bg-white p-6 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#F58220] text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[#171717]">
                  Generated Exactly {lastResult.generatedCount.toLocaleString()} Tickets
                </h2>
                <p className="text-xs text-[#525252] mt-0.5">
                  Batch {lastResult.batch.batch_code} · {lastResult.batch.event_name} ({lastResult.batch.category_name})
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleBatchExport(lastResult.batch.id, 'ZIP')}
                className="px-3.5 py-2 rounded-xl bg-[#F58220] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileArchive className="w-3.5 h-3.5" />
                Download Batch ZIP
              </button>
              <button
                type="button"
                onClick={() => handleBatchExport(lastResult.batch.id, 'PDF')}
                className="px-3.5 py-2 rounded-xl border border-[#F58220] text-[#F58220] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF Booklet
              </button>
              <button
                type="button"
                onClick={() => handleBatchExport(lastResult.batch.id, 'XLSX')}
                className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#F58220]" />
                Excel
              </button>
              <button
                type="button"
                onClick={onViewAllTickets}
                className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Open Ticket Registry</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {exportProgress && (
            <div className="text-xs font-mono text-[#F58220] font-semibold">{exportProgress}</div>
          )}

          {lastResult.sampleTickets[0] && (
            <div>
              <div className="text-xs font-semibold text-[#525252] mb-2">
                First Ticket Preview ({lastResult.sampleTickets[0].ticket_number})
              </div>
              <DigitalTicketCard ticket={lastResult.sampleTickets[0]} branding={branding} compactActions />
            </div>
          )}
        </div>
      )}

      {/* Batch History */}
      <div className="rounded-2xl border border-[#E5E5E5] bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E5E5] flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#171717]">Generation Batches</h2>
          {exportProgress && <span className="text-xs font-mono text-[#F58220]">{exportProgress}</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5E5E5] text-xs font-semibold text-[#525252]">
                <th className="py-3 px-6">Batch Code</th>
                <th className="py-3 px-4">Event / Category</th>
                <th className="py-3 px-4 text-right">Quantity</th>
                <th className="py-3 px-4 text-right">Unit Price</th>
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-6 text-right">Bulk Export</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E5] text-sm">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#737373]">
                    No ticket batches generated yet.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id} className="hover:bg-[#FFF6EE]/40">
                    <td className="py-3 px-6 font-mono text-xs font-bold text-[#171717]">{b.batch_code}</td>
                    <td className="py-3 px-4 text-[#171717]">
                      <span>{b.event_name}</span>
                      <span className="text-[#737373] text-xs"> · {b.category_name}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-[#F58220] tabular-nums">
                      {b.generated_qty.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-[#171717] tabular-nums">
                      {formatMoney(b.unit_price, branding.currencySymbol)}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-[#525252]">
                      {new Date(b.created_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-6 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleBatchExport(b.id, 'ZIP')}
                          className="px-2.5 py-1 rounded-lg bg-[#F58220] text-white text-xs font-semibold cursor-pointer"
                        >
                          ZIP
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBatchExport(b.id, 'PDF')}
                          className="px-2.5 py-1 rounded-lg border border-[#F58220] text-[#F58220] text-xs font-semibold cursor-pointer"
                        >
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBatchExport(b.id, 'CSV')}
                          className="px-2.5 py-1 rounded-lg border border-[#E5E5E5] text-[#171717] text-xs font-medium cursor-pointer"
                        >
                          CSV
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
