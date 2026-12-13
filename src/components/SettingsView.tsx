import React, { useEffect, useState } from 'react';
import { Save, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { SystemSettings } from '../types.ts';

interface SettingsViewProps {
  onSettingsUpdated: () => Promise<void>;
}

const CURRENCIES = [
  { code: 'NGN', symbol: '₦', label: 'Nigerian Naira (₦)' },
  { code: 'USD', symbol: '$', label: 'US Dollar ($)' },
  { code: 'GBP', symbol: '£', label: 'British Pound (£)' },
  { code: 'EUR', symbol: '€', label: 'Euro (€)' },
  { code: 'GHS', symbol: '₵', label: 'Ghanaian Cedi (₵)' },
  { code: 'KES', symbol: 'KSh', label: 'Kenyan Shilling (KSh)' },
  { code: 'ZAR', symbol: 'R', label: 'South African Rand (R)' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({ onSettingsUpdated }) => {
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    apiRequest<{ settings: SystemSettings }>('/api/settings')
      .then((res) => setSettings(res.settings))
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Unable to load settings.'));
  }, []);

  if (loadError) {
    return (
      <div className="rounded-2xl border border-[#171717] bg-[#FFF6EE] p-6 text-sm text-[#171717]">
        {loadError}
      </div>
    );
  }

  if (!settings) {
    return <div className="h-64 rounded-2xl border border-[#E5E5E5] bg-white animate-pulse" />;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedBanner(false);
    try {
      const res = await apiRequest<{ settings: SystemSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      await onSettingsUpdated();
      setSavedBanner(true);
      window.setTimeout(() => setSavedBanner(false), 3000);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSettings((p) => (p ? { ...p, platform_logo_url: reader.result as string } : p));
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#171717] tracking-tight">
          System Settings
        </h1>
        <p className="text-sm text-[#525252] mt-1">
          Configure platform branding, currency, ticket numbering rules, verification policies, email delivery, and PDF layout defaults.
        </p>
      </div>

      {savedBanner && (
        <div className="rounded-xl border border-[#F58220] bg-[#FFF6EE] px-4 py-3 text-sm font-semibold text-[#171717] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#F58220]" />
          <span>System settings saved and applied across all modules.</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Branding & Localization */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-[#171717]">Platform Identity &amp; Currency</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Platform Name</label>
              <input
                type="text"
                value={settings.platform_name}
                onChange={(e) => setSettings({ ...settings, platform_name: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] focus:border-[#F58220] focus:outline-none text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Default Currency</label>
              <select
                value={settings.currency}
                onChange={(e) => {
                  const chosen = CURRENCIES.find((c) => c.code === e.target.value) || CURRENCIES[0];
                  setSettings({ ...settings, currency: chosen.code, currency_symbol: chosen.symbol });
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] bg-white text-sm"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Time Zone</label>
              <select
                value={settings.timezone}
                onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] bg-white text-sm"
              >
                <option value="Africa/Lagos">Africa/Lagos (WAT, UTC+1)</option>
                <option value="UTC">UTC</option>
                <option value="Europe/London">Europe/London (GMT/BST)</option>
                <option value="America/New_York">America/New_York (EST/EDT)</option>
                <option value="Africa/Johannesburg">Africa/Johannesburg (SAST)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Platform Logo</label>
              <input
                type="file"
                accept="image/*"
                onChange={handleLogoUpload}
                className="block w-full text-xs text-[#525252] file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border file:border-[#F58220] file:bg-white file:text-[#F58220] file:font-semibold"
              />
            </div>
          </div>
        </div>

        {/* Ticket Numbering & Design */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
          <h2 className="font-display text-base font-bold text-[#171717]">Ticket Numbering &amp; PDF Defaults</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Ticket Prefix</label>
              <input
                type="text"
                maxLength={8}
                value={settings.ticket_prefix}
                onChange={(e) => setSettings({ ...settings, ticket_prefix: e.target.value.toUpperCase() })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] font-mono text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Numbering Format</label>
              <select
                value={settings.ticket_number_format}
                onChange={(e) => setSettings({ ...settings, ticket_number_format: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] font-mono text-xs bg-white"
              >
                <option value="{PREFIX}-{YEAR}-{SEQ6}">{`{PREFIX}-{YEAR}-{SEQ6}`}</option>
                <option value="{PREFIX}-{SEQ6}">{`{PREFIX}-{SEQ6}`}</option>
                <option value="{PREFIX}{YEAR}{SEQ5}">{`{PREFIX}{YEAR}{SEQ5}`}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">PDF Paper Size</label>
              <select
                value={settings.pdf_paper_size}
                onChange={(e) => setSettings({ ...settings, pdf_paper_size: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] text-sm bg-white"
              >
                <option value="A4">A4 Standard</option>
                <option value="LETTER">US Letter</option>
              </select>
            </div>
          </div>
        </div>

        {/* Verification & Scanner Rules */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-3">
          <h2 className="font-display text-base font-bold text-[#171717]">
            Verification Rules &amp; Scanner Permissions
          </h2>
          <label className="flex items-center justify-between py-2 border-b border-[#E5E5E5] cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[#171717]">Require Explicit CONFIRM ENTRY Step</div>
              <div className="text-xs text-[#737373]">
                Tickets remain UNUSED after scanning until the operator clicks CONFIRM ENTRY.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.require_confirm_entry === 1}
              onChange={(e) => setSettings({ ...settings, require_confirm_entry: e.target.checked ? 1 : 0 })}
              className="w-4 h-4 accent-[#F58220]"
            />
          </label>

          <label className="flex items-center justify-between py-2 border-b border-[#E5E5E5] cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[#171717]">Allow Manual Ticket ID Verification</div>
              <div className="text-xs text-[#737373]">
                Permit gate operators to type a Ticket ID when damaged screens prevent camera focus.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.scanner_allow_manual_id === 1}
              onChange={(e) => setSettings({ ...settings, scanner_allow_manual_id: e.target.checked ? 1 : 0 })}
              className="w-4 h-4 accent-[#F58220]"
            />
          </label>

          <label className="flex items-center justify-between py-2 cursor-pointer">
            <div>
              <div className="text-sm font-medium text-[#171717]">Allow QR Image File Upload</div>
              <div className="text-xs text-[#737373]">
                Allow operators to decode QR tickets from uploaded image files.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.scanner_allow_image_upload === 1}
              onChange={(e) => setSettings({ ...settings, scanner_allow_image_upload: e.target.checked ? 1 : 0 })}
              className="w-4 h-4 accent-[#F58220]"
            />
          </label>
        </div>

        {/* Online Sales & Paystack Checkout */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[#171717]">
                Public Ticket Sales &amp; Paystack Checkout
              </h2>
              <p className="text-xs text-[#737373]">
                Configure temporary inventory reservation timers and online processing fees. API keys are managed securely via server Secrets.
              </p>
            </div>
            <input
              type="checkbox"
              checked={(settings.paystack_enabled ?? 1) === 1}
              onChange={(e) => setSettings({ ...settings, paystack_enabled: e.target.checked ? 1 : 0 })}
              className="w-4 h-4 accent-[#F58220]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">
                Ticket Reservation Hold (Minutes)
              </label>
              <input
                type="number"
                min="5"
                max="60"
                value={settings.reservation_minutes ?? 15}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    reservation_minutes: Math.max(5, Math.min(60, Number(e.target.value || 15))),
                  })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">
                Default Processing Fee (%)
              </label>
              <input
                type="number"
                min="0"
                max="25"
                step="0.5"
                value={settings.service_fee_percent ?? 2.5}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    service_fee_percent: Math.max(0, Math.min(25, Number(e.target.value || 0))),
                  })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E5] text-sm"
              />
            </div>
          </div>
        </div>

        {/* Email Delivery Config */}
        <div className="rounded-2xl border border-[#E5E5E5] bg-white p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[#171717]">Email Notification Configuration</h2>
              <p className="text-xs text-[#737373]">Enable dispatching digital passes directly to ticket holders.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.email_enabled === 1}
              onChange={(e) => setSettings({ ...settings, email_enabled: e.target.checked ? 1 : 0 })}
              className="w-4 h-4 accent-[#F58220]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Sender Name</label>
              <input
                type="text"
                value={settings.email_sender_name}
                onChange={(e) => setSettings({ ...settings, email_sender_name: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">Sender Email</label>
              <input
                type="email"
                value={settings.email_sender_address}
                onChange={(e) => setSettings({ ...settings, email_sender_address: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#171717] mb-1">SMTP Host</label>
              <input
                type="text"
                placeholder="smtp.example.org"
                value={settings.smtp_host}
                onChange={(e) => setSettings({ ...settings, smtp_host: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#E5E5E5] text-sm font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-3 rounded-xl bg-[#F58220] hover:bg-[#DF7114] text-white font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
