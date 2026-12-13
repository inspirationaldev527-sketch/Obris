import QRCode from 'qrcode';

export function buildQrVerificationPayload(qrToken: string): string {
  // Opaque cryptographically random verification URL — zero customer PII inside QR code
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?t=${encodeURIComponent(qrToken)}`;
}

export async function generateQrDataUrl(qrToken: string, width = 320): Promise<string> {
  const payload = buildQrVerificationPayload(qrToken);
  return QRCode.toDataURL(payload, {
    width,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#171717',
      light: '#FFFFFF',
    },
  });
}

export async function generateQrCanvas(canvas: HTMLCanvasElement, qrToken: string, width = 320): Promise<void> {
  const payload = buildQrVerificationPayload(qrToken);
  await QRCode.toCanvas(canvas, payload, {
    width,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#171717',
      light: '#FFFFFF',
    },
  });
}
