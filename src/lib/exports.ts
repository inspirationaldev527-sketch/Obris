import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type { BrandingConfig, TicketOrder, TicketRecord } from '../types.ts';
import { generateQrDataUrl } from './qr.ts';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatMoney(amount: number, symbol = '₦'): string {
  return `${symbol}${Number(amount || 0).toLocaleString('en-NG', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export async function downloadSingleTicketPdf(ticket: TicketRecord, branding: BrandingConfig): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const qrDataUrl = await generateQrDataUrl(ticket.qr_token, 420);

  // Outer pass card
  doc.setFillColor(255, 255, 255);
  doc.rect(14, 18, 182, 132, 'F');
  doc.setDrawColor(245, 130, 32);
  doc.setLineWidth(0.9);
  doc.roundedRect(14, 18, 182, 132, 4, 4, 'S');

  // Orange header band
  doc.setFillColor(245, 130, 32);
  doc.roundedRect(14, 18, 182, 24, 4, 4, 'F');
  doc.rect(14, 32, 182, 10, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(branding.platformName.toUpperCase(), 22, 30);

  doc.setFontSize(10);
  doc.text('OFFICIAL EVENT ADMISSION PASS', 188, 30, { align: 'right' });

  // Event Title & Category
  doc.setTextColor(23, 23, 23);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  const eventTitle = doc.splitTextToSize(ticket.event_name || 'Scheduled Event', 110);
  doc.text(eventTitle, 22, 54);

  doc.setFillColor(245, 130, 32);
  doc.roundedRect(22, 68, 46, 9, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9.5);
  doc.text((ticket.category_name || 'GENERAL').toUpperCase(), 45, 74, { align: 'center' });

  // Details Grid
  doc.setTextColor(115, 115, 115);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('DATE & TIME', 22, 87);
  doc.text('VENUE', 22, 101);
  doc.text('TICKET HOLDER', 22, 115);
  doc.text('TICKET ID', 22, 129);
  doc.text('PRICE', 76, 129);

  doc.setTextColor(23, 23, 23);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`${ticket.event_date || ''} · ${ticket.start_time || '09:00'}`, 22, 92.5);
  doc.text(doc.splitTextToSize(ticket.venue || 'Main Venue', 105), 22, 106.5);
  doc.text(ticket.holder_name || 'Authorized Bearer', 22, 120.5);
  doc.setFont('courier', 'bold');
  doc.text(ticket.ticket_number, 22, 134.5);
  doc.setFont('helvetica', 'bold');
  doc.text(ticket.price > 0 ? formatMoney(ticket.price, branding.currencySymbol) : 'Complimentary', 76, 134.5);

  // Dashed divider & Large QR Code on right
  doc.setDrawColor(245, 130, 32);
  doc.setLineDashPattern([2, 2], 0);
  doc.line(136, 46, 136, 144);
  doc.setLineDashPattern([], 0);

  doc.addImage(qrDataUrl, 'PNG', 142, 50, 48, 48);
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(82, 82, 82);
  doc.text(ticket.serial_number, 166, 104, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const instr = doc.splitTextToSize(
    'Present this QR code at the entrance gate. Valid for single verified entry only. Do not duplicate.',
    48
  );
  doc.text(instr, 166, 114, { align: 'center' });

  // Footer strip
  doc.setFontSize(8);
  doc.setTextColor(115, 115, 115);
  doc.text(`Issued ${new Date(ticket.created_at).toLocaleString()} · Verified exclusively via ${branding.platformName}`, 14, 160);

  doc.save(`${ticket.ticket_number}.pdf`);
}

export async function downloadBulkTicketsPdf(tickets: TicketRecord[], branding: BrandingConfig): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const batchSlice = tickets.slice(0, 100); // keep browser PDF rendering snappy

  for (let idx = 0; idx < batchSlice.length; idx++) {
    const ticket = batchSlice[idx];
    const slot = idx % 2;
    if (idx > 0 && slot === 0) {
      doc.addPage();
    }
    const yOffset = slot === 0 ? 14 : 152;
    const qrDataUrl = await generateQrDataUrl(ticket.qr_token, 320);

    doc.setDrawColor(245, 130, 32);
    doc.setLineWidth(0.7);
    doc.roundedRect(14, yOffset, 182, 124, 3, 3, 'S');

    doc.setFillColor(245, 130, 32);
    doc.rect(14, yOffset, 182, 18, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(branding.platformName.toUpperCase(), 20, yOffset + 11.5);
    doc.setFontSize(9);
    doc.text(`${(ticket.category_name || 'PASS').toUpperCase()} · ${ticket.ticket_number}`, 190, yOffset + 11.5, {
      align: 'right',
    });

    doc.setTextColor(23, 23, 23);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text(doc.splitTextToSize(ticket.event_name || 'Event Pass', 108), 20, yOffset + 32);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(82, 82, 82);
    doc.text(`Date: ${ticket.event_date || ''} ${ticket.start_time || ''}`, 20, yOffset + 48);
    doc.text(`Venue: ${ticket.venue || ''}`, 20, yOffset + 56);
    doc.text(`Holder: ${ticket.holder_name || 'Authorized Bearer'}`, 20, yOffset + 64);
    doc.text(`Serial: ${ticket.serial_number}`, 20, yOffset + 72);
    doc.text(
      `Price: ${ticket.price > 0 ? formatMoney(ticket.price, branding.currencySymbol) : 'Complimentary'}`,
      20,
      yOffset + 80
    );

    doc.setFontSize(8);
    doc.text('Present QR code at gate for live verification. Single entry only.', 20, yOffset + 108);

    doc.addImage(qrDataUrl, 'PNG', 142, yOffset + 26, 46, 46);
    doc.setFont('courier', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(23, 23, 23);
    doc.text(ticket.ticket_number, 165, yOffset + 78, { align: 'center' });
  }

  doc.save(`tickets-booklet-${batchSlice.length}.pdf`);
}

async function renderTicketPngBlob(ticket: TicketRecord, branding: BrandingConfig): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 480;
  const ctx = canvas.getContext('2d')!;

  // White card
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Orange border
  ctx.strokeStyle = '#F58220';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

  // Orange header bar
  ctx.fillStyle = '#F58220';
  ctx.fillRect(12, 12, canvas.width - 24, 78);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText(branding.platformName.toUpperCase(), 38, 60);
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('OFFICIAL ADMISSION PASS', canvas.width - 38, 58);
  ctx.textAlign = 'left';

  // Event info
  ctx.fillStyle = '#171717';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText((ticket.event_name || 'Event').slice(0, 34), 38, 146);

  // Category pill in orange
  ctx.fillStyle = '#F58220';
  ctx.fillRect(38, 168, 200, 38);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText((ticket.category_name || 'GENERAL').toUpperCase(), 54, 194);

  ctx.fillStyle = '#525252';
  ctx.font = '18px sans-serif';
  ctx.fillText(`DATE: ${ticket.event_date || ''}  ${ticket.start_time || ''}`, 38, 248);
  ctx.fillText(`VENUE: ${(ticket.venue || '').slice(0, 46)}`, 38, 282);
  ctx.fillText(`HOLDER: ${ticket.holder_name || 'Authorized Bearer'}`, 38, 316);

  ctx.fillStyle = '#171717';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(`ID: ${ticket.ticket_number}`, 38, 370);
  ctx.font = '16px monospace';
  ctx.fillStyle = '#737373';
  ctx.fillText(`SERIAL: ${ticket.serial_number}`, 38, 400);

  // QR on right
  const qrUrl = await generateQrDataUrl(ticket.qr_token, 300);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('QR image load failed'));
    img.src = qrUrl;
  });
  ctx.drawImage(img, 690, 120, 260, 260);

  ctx.fillStyle = '#171717';
  ctx.font = 'bold 16px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(ticket.ticket_number, 820, 412);
  ctx.font = '14px sans-serif';
  ctx.fillStyle = '#737373';
  ctx.fillText('Single verified entry only', 820, 436);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas export failed'));
    }, 'image/png');
  });
}

export async function downloadBulkTicketsZip(
  tickets: TicketRecord[],
  branding: BrandingConfig,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  const zip = new JSZip();
  const folder = zip.folder('tickets')!;
  const csvRows = [
    ['Ticket Number', 'Serial Number', 'Event', 'Category', 'Holder Name', 'Holder Email', 'Price', 'Status', 'Created At'].join(
      ','
    ),
  ];

  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i];
    const pngBlob = await renderTicketPngBlob(t, branding);
    folder.file(`${t.ticket_number}.png`, pngBlob);
    csvRows.push(
      [
        t.ticket_number,
        t.serial_number,
        `"${(t.event_name || '').replace(/"/g, '""')}"`,
        `"${(t.category_name || '').replace(/"/g, '""')}"`,
        `"${(t.holder_name || '').replace(/"/g, '""')}"`,
        `"${(t.holder_email || '').replace(/"/g, '""')}"`,
        String(t.price),
        t.status,
        t.created_at,
      ].join(',')
    );
    if (onProgress && (i % 5 === 0 || i === tickets.length - 1)) {
      onProgress(i + 1, tickets.length);
    }
  }

  zip.file('tickets-manifest.csv', csvRows.join('\n'));
  const content = await zip.generateAsync({ type: 'blob' });
  triggerDownload(content, `team-ticketing-tickets-${tickets.length}.zip`);
}

export function exportTicketsCsv(tickets: TicketRecord[], filename = 'tickets-export.csv'): void {
  const headers = [
    'Ticket ID',
    'Serial Number',
    'Event',
    'Category',
    'Holder Name',
    'Holder Email',
    'Price',
    'Distribution',
    'Status',
    'Verified At',
    'Gate',
    'Created At',
  ];
  const lines = [headers.join(',')];
  for (const t of tickets) {
    lines.push(
      [
        t.ticket_number,
        t.serial_number,
        `"${(t.event_name || '').replace(/"/g, '""')}"`,
        `"${(t.category_name || '').replace(/"/g, '""')}"`,
        `"${(t.holder_name || '').replace(/"/g, '""')}"`,
        `"${(t.holder_email || '').replace(/"/g, '""')}"`,
        String(t.price),
        t.distribution_status,
        t.status,
        t.verified_at || '',
        `"${(t.verified_gate_name || '').replace(/"/g, '""')}"`,
        t.created_at,
      ].join(',')
    );
  }
  triggerDownload(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }), filename);
}

export function exportTicketsExcel(tickets: TicketRecord[], filename = 'tickets-export.xlsx'): void {
  const rows = tickets.map((t) => ({
    'Ticket ID': t.ticket_number,
    'Serial Number': t.serial_number,
    Event: t.event_name || '',
    Category: t.category_name || '',
    'Holder Name': t.holder_name || '',
    'Holder Email': t.holder_email || '',
    Price: t.price,
    Distribution: t.distribution_status,
    Status: t.status,
    'Verified At': t.verified_at || '',
    Gate: t.verified_gate_name || '',
    'Created At': t.created_at,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Tickets');
  XLSX.writeFile(wb, filename);
}

export function exportReportWorkbook(
  report: {
    byEvent: Record<string, unknown>[];
    byCategory: Record<string, unknown>[];
    byGate: Record<string, unknown>[];
    byScanner: Record<string, unknown>[];
  },
  filename = 'team-ticketing-analytics-report.xlsx'
): void {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.byEvent), 'Events Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.byCategory), 'Categories');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.byGate), 'Gate Activity');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.byScanner), 'Scanner Activity');
  XLSX.writeFile(wb, filename);
}

export function exportReportCsv(rows: Record<string, unknown>[], filename = 'team-ticketing-report.csv'): void {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const lines = [keys.join(',')];
  for (const r of rows) {
    lines.push(keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(','));
  }
  triggerDownload(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }), filename);
}

export function exportReportPdf(
  report: {
    byEvent: Record<string, unknown>[];
    byCategory: Record<string, unknown>[];
    byGate: Record<string, unknown>[];
    verificationTotals: Record<string, unknown>;
  },
  branding: BrandingConfig
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(245, 130, 32);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(`${branding.platformName} — Ticketing & Verification Report`, 14, 17);

  doc.setTextColor(23, 23, 23);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 36);

  let y = 46;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('1. Event Summary', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  for (const ev of report.byEvent.slice(0, 12)) {
    doc.text(
      `${String(ev.name)} (${String(ev.event_date)}) — Gen: ${String(ev.generated)} | Verified: ${String(ev.verified)} | Unused: ${String(ev.unused)} | Rev: ${formatMoney(Number(ev.revenue || 0), branding.currencySymbol)}`,
      14,
      y
    );
    y += 6;
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('2. Verification & Security Totals', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Confirmed Entries: ${String(report.verificationTotals?.confirmed || 0)}   |   Duplicate Attempts: ${String(report.verificationTotals?.duplicates || 0)}   |   Invalid/Revoked Attempts: ${String(report.verificationTotals?.invalid || 0)}`,
    14,
    y
  );

  y += 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('3. Gate Entry Statistics', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  for (const g of report.byGate.slice(0, 12)) {
    doc.text(
      `${String(g.gate_name)} (${String(g.code)}) — Entries: ${String(g.confirmed_entries)} | Duplicates: ${String(g.duplicate_attempts)} | Invalid: ${String(g.invalid_attempts)}`,
      14,
      y
    );
    y += 6;
  }

  doc.save('team-ticketing-analytics-report.pdf');
}

export function downloadOrderReceiptPdf(order: TicketOrder, tickets: TicketRecord[], branding: BrandingConfig): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(245, 130, 32);
  doc.rect(0, 0, 210, 30, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(`${branding.platformName.toUpperCase()} — OFFICIAL PAYMENT RECEIPT`, 14, 19);

  doc.setTextColor(23, 23, 23);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`Order Reference: ${order.order_reference}`, 14, 42);
  doc.text(`Payment Reference: ${order.payment_reference}`, 14, 48);
  doc.text(`Payment Status: ${order.payment_status}`, 196, 42, { align: 'right' });
  doc.text(`Gateway: ${order.payment_gateway} (${order.gateway_channel || 'online'})`, 196, 48, { align: 'right' });

  doc.setDrawColor(229, 229, 229);
  doc.line(14, 54, 196, 54);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Customer: ${order.customer_name}`, 14, 63);
  doc.text(`Email: ${order.customer_email}`, 14, 69);
  doc.text(`Phone: ${order.customer_phone || 'N/A'}`, 14, 75);
  doc.text(`Event: ${order.event_name || ''}`, 110, 63);
  doc.text(`Date: ${order.event_date || ''} ${order.start_time || ''}`, 110, 69);
  doc.text(`Venue: ${order.venue || ''}`, 110, 75);

  let y = 88;
  doc.setFillColor(255, 246, 238);
  doc.rect(14, y - 5, 182, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Category', 18, y);
  doc.text('Qty', 110, y);
  doc.text('Unit Price', 135, y);
  doc.text('Line Total', 192, y, { align: 'right' });
  y += 9;

  doc.setFont('helvetica', 'normal');
  for (const item of order.items || []) {
    doc.text(item.category_name, 18, y);
    doc.text(String(item.quantity), 110, y);
    doc.text(formatMoney(item.unit_price, branding.currencySymbol), 135, y);
    doc.text(formatMoney(item.line_total, branding.currencySymbol), 192, y, { align: 'right' });
    y += 7;
  }

  doc.line(14, y, 196, y);
  y += 8;
  doc.text('Subtotal:', 135, y);
  doc.text(formatMoney(order.subtotal_amount, branding.currencySymbol), 192, y, { align: 'right' });
  y += 6;
  doc.text('Service Fee:', 135, y);
  doc.text(formatMoney(order.fee_amount, branding.currencySymbol), 192, y, { align: 'right' });
  y += 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Total Paid:', 135, y);
  doc.text(formatMoney(order.total_amount, branding.currencySymbol), 192, y, { align: 'right' });

  y += 14;
  doc.setFontSize(10);
  doc.text(`Issued Passes (${tickets.length})`, 14, y);
  y += 6;
  doc.setFont('courier', 'normal');
  doc.setFontSize(8.5);
  for (const t of tickets.slice(0, 20)) {
    doc.text(`${t.ticket_number} · ${t.category_name || ''} · ${t.holder_name || order.customer_name} · ${t.status}`, 14, y);
    y += 5.5;
    if (y > 275) {
      doc.addPage();
      y = 20;
    }
  }

  doc.save(`${order.order_reference}-receipt.pdf`);
}

export function exportSalesCsv(orders: TicketOrder[], filename = 'team-ticketing-online-sales.csv'): void {
  const headers = [
    'Order Reference',
    'Payment Reference',
    'Event',
    'Customer Name',
    'Customer Email',
    'Customer Phone',
    'Quantity',
    'Subtotal',
    'Fee',
    'Total Amount',
    'Currency',
    'Status',
    'Channel',
    'Paid At',
    'Created At',
  ];
  const lines = [headers.join(',')];
  for (const o of orders) {
    lines.push(
      [
        o.order_reference,
        o.payment_reference,
        `"${(o.event_name || '').replace(/"/g, '""')}"`,
        `"${(o.customer_name || '').replace(/"/g, '""')}"`,
        `"${(o.customer_email || '').replace(/"/g, '""')}"`,
        `"${(o.customer_phone || '').replace(/"/g, '""')}"`,
        String(o.total_quantity),
        String(o.subtotal_amount),
        String(o.fee_amount),
        String(o.total_amount),
        o.currency,
        o.payment_status,
        o.gateway_channel || '',
        o.paid_at || '',
        o.created_at,
      ].join(',')
    );
  }
  triggerDownload(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }), filename);
}

export function exportSalesExcel(orders: TicketOrder[], filename = 'team-ticketing-online-sales.xlsx'): void {
  const rows = orders.map((o) => ({
    'Order Reference': o.order_reference,
    'Payment Reference': o.payment_reference,
    Event: o.event_name || '',
    Customer: o.customer_name,
    Email: o.customer_email,
    Phone: o.customer_phone,
    Quantity: o.total_quantity,
    Subtotal: o.subtotal_amount,
    Fee: o.fee_amount,
    'Total Amount': o.total_amount,
    Currency: o.currency,
    Status: o.payment_status,
    Channel: o.gateway_channel || '',
    'Paid At': o.paid_at || '',
    'Created At': o.created_at,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Online Sales');
  XLSX.writeFile(wb, filename);
}

