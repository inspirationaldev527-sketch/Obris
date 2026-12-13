import React, { useEffect, useState } from 'react';
import { Calendar, MapPin, Printer, Download, Share2, Mail, Check, User } from 'lucide-react';
import { generateQrDataUrl, buildQrVerificationPayload } from '../lib/qr.ts';
import { downloadSingleTicketPdf, formatMoney } from '../lib/exports.ts';
import { apiRequest } from '../lib/api.ts';
import type { BrandingConfig, TicketRecord } from '../types.ts';

interface DigitalTicketCardProps {
  ticket: TicketRecord;
  branding: BrandingConfig;
  compactActions?: boolean;
}

export const DigitalTicketCard: React.FC<DigitalTicketCardProps> = ({
  ticket,
  branding,
  compactActions = false,
}) => {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [emailInput, setEmailInput] = useState(ticket.holder_email || '');
  const [showEmailBox, setShowEmailBox] = useState(false);
  const [emailStatus, setEmailStatus] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  useEffect(() => {
    let mounted = true;
    generateQrDataUrl(ticket.qr_token, 360)
      .then((url) => {
        if (mounted) setQrUrl(url);
      })
      .catch(() => {
        if (mounted) setQrUrl('');
      });
    return () => {
      mounted = false;
    };
  }, [ticket.qr_token]);

  const handleShare = async () => {
    const shareText = `${ticket.event_name} — ${ticket.category_name} Pass (${ticket.ticket_number})`;
    const shareUrl = buildQrVerificationPayload(ticket.qr_token);
    if (navigator.share) {
      try {
        await navigator.share({ title: shareText, text: shareText, url: shareUrl });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingEmail(true);
    setEmailStatus('');
    try {
      const res = await apiRequest<{ message: string }>(`/api/tickets/${ticket.id}/send-email`, {
        method: 'POST',
        body: JSON.stringify({ recipientEmail: emailInput }),
      });
      setEmailStatus(res.message);
      setShowEmailBox(false);
    } catch (err) {
      setEmailStatus(err instanceof Error ? err.message : 'Unable to send email.');
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Printable Orange & White Admission Pass */}
      <div className="print-break-inside-avoid rounded-2xl border-2 border-[#F58220] bg-white overflow-hidden">
        {/* Top Orange Header */}
        <div className="bg-[#F58220] text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {ticket.event_banner || branding.platformLogoUrl ? (
              <img
                src={ticket.event_banner || branding.platformLogoUrl}
                alt={ticket.event_name || branding.platformName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-lg object-cover bg-white shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-white text-[#F58220] font-display font-bold text-sm flex items-center justify-center shrink-0">
                {(ticket.event_name || branding.platformName).slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-white/90 truncate">
                {branding.platformName} · Official Admission Pass
              </div>
              <div className="font-display font-bold text-base truncate">
                {ticket.event_name || 'Scheduled Event'}
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="px-3 py-1 rounded-lg bg-white text-[#F58220] font-display font-bold text-xs uppercase tracking-wide">
              {ticket.category_name || 'GENERAL'}
            </div>
          </div>
        </div>

        {/* Pass Body: Left Metadata, Right Large Scannable QR */}
        <div className="grid grid-cols-1 md:grid-cols-12">
          <div className="md:col-span-7 p-6 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium text-[#737373]">TICKET IDENTIFICATION</div>
                  <div className="font-mono text-lg font-bold text-[#171717] tracking-tight tabular-nums">
                    {ticket.ticket_number}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-medium text-[#737373]">ADMISSION VALUE</div>
                  <div className="font-mono text-base font-bold text-[#F58220] tabular-nums">
                    {ticket.price > 0 ? formatMoney(ticket.price, branding.currencySymbol) : 'Complimentary'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[#E5E5E5]">
                <div>
                  <div className="text-[11px] font-medium text-[#737373] inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-[#F58220]" /> DATE &amp; TIME
                  </div>
                  <div className="text-sm font-semibold text-[#171717] mt-0.5">
                    {ticket.event_date || 'TBA'} · {ticket.start_time || '09:00'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-[#737373] inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-[#F58220]" /> VENUE
                  </div>
                  <div className="text-sm font-semibold text-[#171717] mt-0.5">
                    {ticket.venue || 'Main Venue'}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#E5E5E5] flex items-center justify-between gap-4">
                <div>
                  <div className="text-[11px] font-medium text-[#737373] inline-flex items-center gap-1">
                    <User className="w-3 h-3 text-[#F58220]" /> PASS HOLDER
                  </div>
                  <div className="text-sm font-semibold text-[#171717] mt-0.5">
                    {ticket.holder_name || 'Authorized Bearer'}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-medium text-[#737373]">STATUS</div>
                  <div
                    className={`text-xs font-mono font-bold mt-0.5 ${
                      ticket.status === 'UNUSED' ? 'text-[#F58220]' : 'text-[#171717]'
                    }`}
                  >
                    {ticket.status}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#FFF6EE] border border-[#F58220]/25 px-4 py-3 text-xs text-[#525252] leading-relaxed">
              <strong className="text-[#171717]">Gate Verification Instructions:</strong> Present this QR code at any authorized entrance gate. Valid for single verified admission only.
            </div>
          </div>

          {/* Perforated Divider & QR Code Zone */}
          <div className="md:col-span-5 border-t md:border-t-0 md:border-l border-dashed border-[#F58220] bg-[#FFF6EE]/40 p-6 flex flex-col items-center justify-center text-center">
            <div className="p-3 bg-white rounded-2xl border border-[#F58220]/40">
              {qrUrl ? (
                <img src={qrUrl} alt={`QR code for ${ticket.ticket_number}`} className="w-44 h-44 sm:w-48 sm:h-48" />
              ) : (
                <div className="w-44 h-44 bg-white animate-pulse" />
              )}
            </div>
            <div className="mt-3 font-mono text-xs font-bold text-[#171717]">{ticket.serial_number}</div>
            <div className="mt-1 text-[11px] text-[#737373]">Cryptographically Verified Pass</div>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="no-print flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => downloadSingleTicketPdf(ticket, branding)}
          className="px-3.5 py-2 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Download PDF
        </button>
        <button
          type="button"
          onClick={handlePrint}
          className="px-3.5 py-2 rounded-xl border border-[#F58220] text-[#F58220] hover:bg-[#FFF6EE] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Printer className="w-3.5 h-3.5" />
          Print Pass
        </button>
        <button
          type="button"
          onClick={handleShare}
          className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#F58220]" /> : <Share2 className="w-3.5 h-3.5 text-[#F58220]" />}
          {copied ? 'Link Copied' : 'Share Ticket'}
        </button>
        {!compactActions && (
          <button
            type="button"
            onClick={() => setShowEmailBox((v) => !v)}
            className="px-3.5 py-2 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Mail className="w-3.5 h-3.5 text-[#F58220]" />
            Send via Email
          </button>
        )}
      </div>

      {showEmailBox && (
        <form onSubmit={handleSendEmail} className="no-print flex flex-col sm:flex-row gap-2 pt-1">
          <input
            type="email"
            required
            placeholder="recipient@domain.com"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            className="flex-1 px-3.5 py-2 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs"
          />
          <button
            type="submit"
            disabled={sendingEmail}
            className="px-4 py-2 rounded-xl bg-[#F58220] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {sendingEmail ? 'Sending...' : 'Dispatch Email'}
          </button>
        </form>
      )}

      {emailStatus && (
        <div className="no-print text-xs text-[#171717] bg-[#FFF6EE] border border-[#F58220]/30 rounded-xl px-3.5 py-2">
          {emailStatus}
        </div>
      )}
    </div>
  );
};
