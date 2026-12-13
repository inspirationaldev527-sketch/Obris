import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  SwitchCamera,
  Flashlight,
  Upload,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  WifiOff,
  RotateCcw,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AuthUser, GateRecord } from '../types.ts';

interface VerificationResponse {
  outcome: 'VALID' | 'ALREADY_USED' | 'INVALID' | 'CONFIRMED';
  reason?: string;
  scanTime?: string;
  verifiedAt?: string;
  scannerName?: string;
  gateName?: string;
  ticket?: {
    id: number;
    ticketNumber: string;
    serialNumber?: string;
    eventName: string;
    categoryName: string;
    holderName: string;
    eventDate: string;
    venue?: string;
    accessPermissions?: string;
    status: string;
    verifiedAt?: string;
    verifiedByName?: string;
    verifiedGateName?: string;
  };
}

interface ScannerViewProps {
  user: AuthUser;
  gates: GateRecord[];
  onVerified?: () => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({ user, gates, onVerified }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });

  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const [selectedGateId, setSelectedGateId] = useState<number>(user.assignedGateId || gates[0]?.id || 0);
  const [manualInput, setManualInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<VerificationResponse | null>(null);
  const [networkError, setNetworkError] = useState('');

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScanning(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const verifyCode = useCallback(
    async (rawCode: string) => {
      const cleaned = rawCode.trim();
      if (!cleaned) return;

      if (!navigator.onLine) {
        setNetworkError('CONNECTION REQUIRED: Verification paused while offline. Reconnect to verify against the database.');
        return;
      }

      setVerifying(true);
      setNetworkError('');
      try {
        const res = await apiRequest<VerificationResponse>('/api/scanner/scan', {
          method: 'POST',
          body: JSON.stringify({
            qrInput: cleaned,
            gateId: selectedGateId || undefined,
          }),
        });
        setResult(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Verification error.';
        if (msg.includes('CONNECTION REQUIRED')) {
          setNetworkError(msg);
        } else {
          setResult({
            outcome: 'INVALID',
            reason: msg,
            scanTime: new Date().toISOString(),
            scannerName: user.name,
          });
        }
      } finally {
        setVerifying(false);
      }
    },
    [selectedGateId, user.name]
  );

  const scanFrame = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (code && code.data) {
          const now = Date.now();
          if (code.data !== lastScannedRef.current.value || now - lastScannedRef.current.at > 3000) {
            lastScannedRef.current = { value: code.data, at: now };
            stopCamera();
            verifyCode(code.data);
            return;
          }
        }
      }
    }

    rafRef.current = requestAnimationFrame(scanFrame);
  }, [stopCamera, verifyCode]);

  const startCamera = useCallback(
    async (explicitDeviceId?: string, explicitFacing?: 'environment' | 'user') => {
      setCameraError('');
      setResult(null);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera API requires a secure HTTPS context or supported browser. Use Manual Ticket ID or Upload QR Image below.'
        );
        return;
      }

      stopCamera();

      try {
        const chosenFacing = explicitFacing || facingMode;
        const videoConstraints: MediaTrackConstraints = explicitDeviceId
          ? { deviceId: { exact: explicitDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: chosenFacing }, width: { ideal: 1280 }, height: { ideal: 720 } };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        }

        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = allDevices.filter((d) => d.kind === 'videoinput');
        setDevices(videoDevices);
        if (track && !explicitDeviceId) {
          const settings = track.getSettings();
          if (settings.deviceId) setSelectedDeviceId(settings.deviceId);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setScanning(true);
        rafRef.current = requestAnimationFrame(scanFrame);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to access camera.';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser settings, or upload a QR image below.'
          );
        } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('device')) {
          setCameraError('No camera device detected on this device. Connect a USB webcam or upload a QR image below.');
        } else {
          setCameraError(`Camera initialization error: ${msg}`);
        }
      }
    },
    [facingMode, scanFrame, stopCamera]
  );

  const handleSwitchCamera = async () => {
    if (devices.length > 1) {
      const idx = devices.findIndex((d) => d.deviceId === selectedDeviceId);
      const next = devices[(idx + 1) % devices.length];
      setSelectedDeviceId(next.deviceId);
      await startCamera(next.deviceId);
    } else {
      const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
      setFacingMode(nextFacing);
      await startCamera(undefined, nextFacing);
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCameraError('');
    setResult(null);

    const img = new Image();
    const url = URL.createObjectURL(file);
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not read uploaded image.'));
        img.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!code || !code.data) {
        setCameraError('No readable QR code was detected in the uploaded image.');
        return;
      }
      await verifyCode(code.data);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Unable to decode image.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleConfirmEntry = async () => {
    if (!result?.ticket?.id) return;
    if (!navigator.onLine) {
      setNetworkError('CONNECTION REQUIRED: Cannot confirm entry offline.');
      return;
    }

    setConfirming(true);
    setNetworkError('');
    try {
      const res = await apiRequest<VerificationResponse>('/api/scanner/confirm-entry', {
        method: 'POST',
        body: JSON.stringify({
          ticketId: result.ticket.id,
          gateId: selectedGateId || undefined,
        }),
      });
      setResult(res);
      onVerified?.();
    } catch (err) {
      const errObj = err as Error & { data?: VerificationResponse };
      if (errObj.data && errObj.data.outcome === 'ALREADY_USED') {
        setResult(errObj.data);
      } else {
        setNetworkError(err instanceof Error ? err.message : 'Unable to confirm entry.');
      }
    } finally {
      setConfirming(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyCode(manualInput);
  };

  const availableGates =
    user.role === 'SCANNER' && user.assignedEventId
      ? gates.filter((g) => g.event_id === user.assignedEventId)
      : gates;

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
            QR Ticket Scanner
          </h1>
          <p className="text-sm text-[#525252] mt-1">
            Live database verification. Tickets require explicit confirmation before admission is recorded.
          </p>
        </div>

        {/* Active Gate Selector */}
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-[#525252] whitespace-nowrap">Gate:</label>
          <select
            disabled={Boolean(user.role === 'SCANNER' && user.assignedGateId)}
            value={selectedGateId}
            onChange={(e) => setSelectedGateId(Number(e.target.value))}
            className="px-3 py-2 rounded-xl border border-[#E5E5E5] bg-white text-xs font-semibold text-[#171717]"
          >
            {availableGates.length === 0 && <option value={0}>Main Verification Desk</option>}
            {availableGates.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Offline Connection Required Alert */}
      {(!isOnline || networkError) && (
        <div className="rounded-2xl border-2 border-[#171717] bg-[#FFF6EE] p-5 flex items-start gap-3">
          <WifiOff className="w-6 h-6 text-[#F58220] shrink-0 mt-0.5" />
          <div>
            <div className="font-display font-bold text-base text-[#171717]">CONNECTION REQUIRED</div>
            <p className="text-sm text-[#525252] mt-0.5">
              {networkError ||
                'Internet connectivity is unavailable. Live server verification is required to prevent duplicate entry fraud.'}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Camera & Input Column */}
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-2xl border border-[#E5E5E5] bg-white p-5 space-y-4">
            {/* Viewport */}
            <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#171717] flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${scanning ? 'block' : 'hidden'}`}
              />
              <canvas ref={canvasRef} className="hidden" />

              {!scanning && (
                <div className="text-center p-6 text-white">
                  <Camera className="w-10 h-10 text-[#F58220] mx-auto mb-3" />
                  <p className="font-display font-semibold text-sm">Camera Standby</p>
                  <p className="text-xs text-white/75 mt-1">
                    Click Start Scanner to activate rear mobile camera or desktop webcam.
                  </p>
                </div>
              )}

              {scanning && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-52 h-52 sm:w-60 sm:h-60 border-2 border-[#F58220] rounded-2xl" />
                </div>
              )}
            </div>

            {cameraError && (
              <div className="p-3.5 rounded-xl border border-[#171717] bg-[#FFF6EE] text-xs text-[#171717] leading-relaxed">
                {cameraError}
              </div>
            )}

            {/* Scanner Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {!scanning ? (
                <button
                  type="button"
                  onClick={() => startCamera(selectedDeviceId || undefined)}
                  className="flex-1 min-w-[140px] py-2.5 px-4 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  Start Scanner
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="flex-1 min-w-[140px] py-2.5 px-4 rounded-xl bg-[#171717] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CameraOff className="w-4 h-4" />
                  Stop Scanner
                </button>
              )}

              <button
                type="button"
                onClick={handleSwitchCamera}
                className="py-2.5 px-3.5 rounded-xl border border-[#E5E5E5] hover:border-[#F58220] text-[#171717] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <SwitchCamera className="w-4 h-4 text-[#F58220]" />
                Switch Camera
              </button>

              {torchSupported && (
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  className={`py-2.5 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                    torchOn
                      ? 'bg-[#F58220] text-white border-[#F58220]'
                      : 'border-[#E5E5E5] text-[#171717] hover:border-[#F58220]'
                  }`}
                >
                  <Flashlight className="w-4 h-4" />
                  {torchOn ? 'Torch On' : 'Torch'}
                </button>
              )}
            </div>

            {devices.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold text-[#525252] mb-1">Camera Device</label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => {
                    setSelectedDeviceId(e.target.value);
                    if (scanning) startCamera(e.target.value);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5E5E5] text-xs bg-white"
                >
                  {devices.map((d, idx) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Upload QR Image + Manual Ticket ID */}
            <div className="pt-3 border-t border-[#E5E5E5] space-y-3">
              <label className="w-full py-2.5 px-4 rounded-xl border border-dashed border-[#F58220] bg-[#FFF6EE] text-[#171717] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer hover:bg-[#FFEDE0] transition-colors">
                <Upload className="w-4 h-4 text-[#F58220]" />
                <span>Upload QR Code Image to Verify</span>
                <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
              </label>

              <form onSubmit={handleManualSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#737373] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Manual Ticket ID (e.g. OP-2027-000001) or Token"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-xs font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={verifying || !manualInput.trim()}
                  className="px-4 py-2.5 rounded-xl bg-[#F58220] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {verifying ? 'Checking...' : 'Verify ID'}
                </button>
              </form>
            </div>
          </div>
        </div>

        {/* Verification Screen Column — Three Principal Outcomes */}
        <div className="lg:col-span-6">
          {!result ? (
            <div className="rounded-2xl border border-[#E5E5E5] bg-white p-8 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[#FFF6EE] text-[#F58220] flex items-center justify-center mx-auto mb-3">
                <Search className="w-6 h-6" />
              </div>
              <h2 className="font-display text-lg font-bold text-[#171717]">Ready for Gate Verification</h2>
              <p className="text-sm text-[#525252] mt-1 max-w-sm mx-auto leading-relaxed">
                Scan an attendee QR code, upload a ticket image, or enter a Ticket ID to validate authenticity against the live database.
              </p>
            </div>
          ) : result.outcome === 'VALID' ? (
            /* A. AUTHENTIC AND VALID TICKET */
            <div className="rounded-2xl border-2 border-[#F58220] bg-white overflow-hidden">
              <div className="bg-[#F58220] text-white px-6 py-5 flex items-center gap-3">
                <CheckCircle2 className="w-8 h-8 shrink-0" />
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-white/90">
                    Authentic Database Match
                  </div>
                  <h2 className="font-display text-2xl font-bold tracking-tight">TICKET VERIFIED</h2>
                </div>
              </div>

              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-xs text-[#737373]">Ticket ID</div>
                    <div className="font-mono font-bold text-[#171717] mt-0.5">{result.ticket?.ticketNumber}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Ticket Category</div>
                    <div className="font-bold text-[#F58220] mt-0.5">{result.ticket?.categoryName}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-xs text-[#737373]">Event Name</div>
                    <div className="font-semibold text-[#171717] mt-0.5">{result.ticket?.eventName}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Ticket Holder</div>
                    <div className="font-semibold text-[#171717] mt-0.5">{result.ticket?.holderName}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Event Date</div>
                    <div className="font-mono text-[#171717] mt-0.5">{result.ticket?.eventDate}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Verification Time</div>
                    <div className="font-mono text-xs text-[#171717] mt-0.5">
                      {result.scanTime ? new Date(result.scanTime).toLocaleTimeString() : 'Now'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Entry Status</div>
                    <div className="font-mono font-bold text-[#F58220] mt-0.5">UNUSED — AWAITING ENTRY</div>
                  </div>
                </div>

                <div className="pt-4 border-t border-[#E5E5E5] flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    disabled={confirming}
                    onClick={handleConfirmEntry}
                    className="flex-1 py-3.5 px-6 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-display font-bold text-base flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-5 h-5" />
                    <span>{confirming ? 'CONFIRMING...' : 'CONFIRM ENTRY'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResult(null);
                      setManualInput('');
                    }}
                    className="py-3.5 px-4 rounded-xl border border-[#E5E5E5] text-[#525252] text-sm font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          ) : result.outcome === 'CONFIRMED' ? (
            /* ENTRY CONFIRMED STATE */
            <div className="rounded-2xl border-2 border-[#F58220] bg-[#FFF6EE] p-6 space-y-5">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#F58220] text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#171717]">ENTRY CONFIRMED</h2>
                  <p className="text-xs text-[#525252]">
                    {result.ticket?.ticketNumber} marked USED at {result.gateName}
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-[#E5E5E5] p-4 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[#737373]">Holder</span>
                  <div className="font-semibold text-[#171717]">{result.ticket?.holderName}</div>
                </div>
                <div>
                  <span className="text-[#737373]">Category</span>
                  <div className="font-semibold text-[#F58220]">{result.ticket?.categoryName}</div>
                </div>
                <div>
                  <span className="text-[#737373]">Confirmed At</span>
                  <div className="font-mono text-[#171717]">
                    {result.verifiedAt ? new Date(result.verifiedAt).toLocaleTimeString() : 'Now'}
                  </div>
                </div>
                <div>
                  <span className="text-[#737373]">Scanner</span>
                  <div className="font-semibold text-[#171717]">{result.scannerName}</div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setManualInput('');
                  startCamera(selectedDeviceId || undefined);
                }}
                className="w-full py-3 px-5 rounded-xl bg-[#F58220] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Scan Next Ticket
              </button>
            </div>
          ) : result.outcome === 'ALREADY_USED' ? (
            /* B. ALREADY USED TICKET */
            <div className="rounded-2xl border-2 border-dashed border-[#F58220] bg-white overflow-hidden">
              <div className="bg-[#FFF6EE] border-b border-[#F58220] px-6 py-5 flex items-center gap-3">
                <AlertTriangle className="w-8 h-8 text-[#F58220] shrink-0" />
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#F58220]">
                    Duplicate Entry Warning
                  </div>
                  <h2 className="font-display text-2xl font-bold text-[#171717]">TICKET ALREADY USED</h2>
                </div>
              </div>

              <div className="p-6 space-y-4">
                <p className="text-sm font-medium text-[#171717]">
                  Do not admit. This ticket was already verified and marked USED.
                </p>

                <div className="rounded-xl border border-[#E5E5E5] p-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <div className="text-xs text-[#737373]">Ticket ID</div>
                    <div className="font-mono font-bold text-[#171717]">{result.ticket?.ticketNumber}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Original Entry Time</div>
                    <div className="font-mono font-semibold text-[#171717]">
                      {result.ticket?.verifiedAt ? new Date(result.ticket.verifiedAt).toLocaleString() : 'Recorded'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Previous Gate</div>
                    <div className="font-semibold text-[#171717]">{result.ticket?.verifiedGateName || 'Gate Recorded'}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#737373]">Previous Scanner</div>
                    <div className="font-semibold text-[#171717]">{result.ticket?.verifiedByName || 'Staff'}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setManualInput('');
                  }}
                  className="w-full py-3 px-5 rounded-xl bg-[#171717] text-white font-semibold text-sm cursor-pointer"
                >
                  Dismiss &amp; Scan Next
                </button>
              </div>
            </div>
          ) : (
            /* C. INVALID OR FRAUDULENT TICKET */
            <div className="rounded-2xl border-2 border-[#171717] bg-white overflow-hidden">
              <div className="bg-[#171717] text-white px-6 py-5 flex items-center gap-3">
                <ShieldAlert className="w-8 h-8 text-[#F58220] shrink-0" />
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#F58220]">
                    Security Warning
                  </div>
                  <h2 className="font-display text-2xl font-bold">INVALID TICKET</h2>
                </div>
              </div>

              <div className="p-6 space-y-4">
                <p className="text-sm font-semibold text-[#171717]">
                  {result.reason || 'Ticket not found or verification failed.'}
                </p>

                <div className="rounded-xl bg-[#FFF6EE] border border-[#E5E5E5] p-4 grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-[#737373]">Scanning Time</span>
                    <div className="font-mono text-[#171717] mt-0.5">
                      {result.scanTime ? new Date(result.scanTime).toLocaleString() : new Date().toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <span className="text-[#737373]">Scanner Identity</span>
                    <div className="font-semibold text-[#171717] mt-0.5">{result.scannerName || user.name}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setManualInput('');
                  }}
                  className="w-full py-3 px-5 rounded-xl bg-[#171717] text-white font-semibold text-sm cursor-pointer"
                >
                  Clear &amp; Scan Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
