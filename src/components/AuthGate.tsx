import React, { useState } from 'react';
import { QrCode, ShieldCheck, ScanLine, ArrowRight, ArrowLeft, Lock, Mail, User } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import type { AuthUser, BrandingConfig } from '../types.ts';

interface AuthGateProps {
  adminConfigured: boolean;
  envPasscodeActive: boolean;
  branding: BrandingConfig;
  initialMode?: 'ADMIN' | 'SCANNER';
  onBackToPublic?: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  adminConfigured,
  envPasscodeActive,
  branding,
  initialMode = 'ADMIN',
  onBackToPublic,
  onAuthenticated,
}) => {
  const showSetupInitially = !adminConfigured && !envPasscodeActive;
  const [mode, setMode] = useState<'SETUP' | 'ADMIN' | 'SCANNER'>(
    showSetupInitially ? 'SETUP' : initialMode
  );
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [seedDemo, setSeedDemo] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'SETUP') {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/setup-admin', {
          method: 'POST',
          body: JSON.stringify({ name, email: identifier, password, seedDemo }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            role: mode === 'SCANNER' ? 'SCANNER' : 'ADMIN',
            identifier,
            password,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col lg:flex-row">
      {/* Left Brand Panel — Pure #F58220 Orange & White */}
      <div className="lg:w-[46%] bg-[#F58220] text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white text-[#F58220] flex items-center justify-center">
              <QrCode className="w-6 h-6" />
            </div>
            <span className="font-display text-2xl font-bold tracking-tight whitespace-nowrap">
              {branding.platformName || 'TEAM TICKETING'}
            </span>
          </div>

          <div className="mt-14 max-w-md">
            <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight tracking-tight [text-wrap:balance]">
              Enterprise QR Ticketing &amp; Gate Verification
            </h1>
            <p className="mt-4 text-white/90 text-base leading-relaxed">
              Generate cryptographically unique admission batches, issue print-ready digital passes, and enforce atomic single-entry gate verification in real time.
            </p>
          </div>
        </div>

        <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-8 border-t border-white/25">
          <div className="bg-white/10 rounded-xl p-4">
            <ShieldCheck className="w-5 h-5 mb-2" />
            <div className="font-display font-semibold text-sm">Anti-Fraud Token Engine</div>
            <p className="text-xs text-white/85 mt-1 leading-relaxed">
              Unpredictable server-hashed QR tokens with concurrent gate lock protection.
            </p>
          </div>
          <div className="bg-white/10 rounded-xl p-4">
            <ScanLine className="w-5 h-5 mb-2" />
            <div className="font-display font-semibold text-sm">Live Situation Room</div>
            <p className="text-xs text-white/85 mt-1 leading-relaxed">
              Real-time WebSocket gate telemetry, duplicate alerts, and explicit entry confirmation.
            </p>
          </div>
        </div>
      </div>

      {/* Right Auth Card — Crisp White Surface */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12 bg-white">
        <div className="w-full max-w-md">
          {onBackToPublic && (
            <button
              type="button"
              onClick={onBackToPublic}
              className="mb-6 inline-flex items-center gap-1.5 text-xs font-semibold text-[#525252] hover:text-[#F58220] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Public Ticket Marketplace</span>
            </button>
          )}
          {!showSetupInitially && (
            <div className="flex items-center gap-1 p-1 bg-[#FFF6EE] border border-[#F58220]/25 rounded-xl mb-8">
              <button
                type="button"
                onClick={() => {
                  setMode('ADMIN');
                  setError('');
                }}
                className={`flex-1 py-2.5 px-4 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'ADMIN' ? 'bg-[#F58220] text-white' : 'text-[#525252] hover:text-[#171717]'
                }`}
              >
                Administrator
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('SCANNER');
                  setError('');
                }}
                className={`flex-1 py-2.5 px-4 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'SCANNER' ? 'bg-[#F58220] text-white' : 'text-[#525252] hover:text-[#171717]'
                }`}
              >
                Gate Scanner
              </button>
            </div>
          )}

          <div>
            <h2 className="font-display text-2xl font-bold text-[#171717]">
              {mode === 'SETUP'
                ? 'Initialize Administrator Account'
                : mode === 'SCANNER'
                  ? 'Scanner Gate Sign In'
                  : 'Administrator Sign In'}
            </h2>
            <p className="mt-1.5 text-sm text-[#525252]">
              {mode === 'SETUP'
                ? 'Claim your primary administrator credentials to unlock the ticketing command center.'
                : mode === 'SCANNER'
                  ? 'Sign in with your assigned gate scanner credentials.'
                  : 'Enter your administrator credentials to manage events, tickets, and live gates.'}
            </p>
          </div>

          {error && (
            <div className="mt-5 p-3.5 rounded-xl border border-[#171717] bg-[#FFF6EE] text-[#171717] text-sm font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'SETUP' && (
              <div>
                <label className="block text-sm font-medium text-[#171717] mb-1.5">Full Name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Adebayo Ogunleye"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm text-[#171717]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-[#171717] mb-1.5">
                {mode === 'SCANNER' ? 'Scanner Username' : 'Administrator Email'}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={mode === 'SCANNER' ? 'text' : 'email'}
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={mode === 'SCANNER' ? 'e.g. gate_a_officer' : 'admin@organization.org'}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm text-[#171717]"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#171717] mb-1.5">
                {mode === 'SETUP' ? 'Create Password' : 'Password'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={mode === 'SETUP' ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm text-[#171717]"
                />
              </div>
            </div>

            {mode === 'SETUP' && (
              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-[#E5E5E5] bg-[#FFF6EE] cursor-pointer">
                <input
                  type="checkbox"
                  checked={seedDemo}
                  onChange={(e) => setSeedDemo(e.target.checked)}
                  className="mt-0.5 accent-[#F58220] w-4 h-4"
                />
                <span className="text-xs text-[#525252] leading-relaxed">
                  Initialize workspace with sample event (<strong className="text-[#171717]">Annual Conference 2027</strong>), ticket categories, Gates A &amp; B, and 14 starter tickets.
                </span>
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-5 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'SETUP'
                    ? 'Claim Admin & Launch Platform'
                    : mode === 'SCANNER'
                      ? 'Open Gate Scanner'
                      : 'Sign In to Dashboard'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {mode === 'SETUP' && (
            <p className="mt-4 text-xs text-[#737373] leading-relaxed">
              This initial setup locks automatically once claimed. You can also configure an environment override via <code className="font-mono text-[#171717]">ADMIN_PASSCODE</code>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
