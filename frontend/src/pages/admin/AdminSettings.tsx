import React from 'react';
import { Settings, ShieldCheck, Database, Cpu, Lock, CheckCircle2 } from 'lucide-react';

export const AdminSettings: React.FC = () => {
  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
          <Settings className="h-6 w-6 text-rose-500" />
          System Settings &amp; Platform Architecture
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Review enterprise configurations, cryptographic safeguards, and queue/SMTP parameters.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 pb-2 border-b border-slate-800">
            <Database className="h-5 w-5 text-indigo-400" />
            <h3 className="text-sm font-bold text-slate-200">Database &amp; Queue Architecture</h3>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Database Engine</span>
              <span className="font-semibold text-slate-200">PostgreSQL (Prisma ORM)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Background Queue</span>
              <span className="text-slate-200">pg-boss (PostgreSQL-backed, no Redis)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Isolation Model</span>
              <span className="text-emerald-400 font-medium">Tenant-Bound Foreign Keys (userId)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Connection State</span>
              <span className="text-emerald-400 flex items-center gap-1 font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" /> Healthy
              </span>
            </div>
          </div>
        </div>

        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 pb-2 border-b border-slate-800">
            <Lock className="h-5 w-5 text-rose-500" />
            <h3 className="text-sm font-bold text-slate-200">Cryptographic Enforcement</h3>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Password Hashing</span>
              <span className="text-slate-200 font-mono">Bcrypt (12 Salt Rounds)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">SMTP Credential Storage</span>
              <span className="text-emerald-400 font-mono font-medium">AES-256-GCM + Key Versioning</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Unsubscribe Links</span>
              <span className="text-slate-200 font-mono">HMAC-SHA256 Signed (RFC 8058)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">SSRF Protection</span>
              <span className="text-emerald-400 font-medium">IPv4/IPv6 + DNS Pinning + Port Allowlist</span>
            </div>
          </div>
        </div>

        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 pb-2 border-b border-slate-800">
            <Cpu className="h-5 w-5 text-purple-400" />
            <h3 className="text-sm font-bold text-slate-200">Composition &amp; Quality Engine</h3>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Draft Generation</span>
              <span className="text-purple-300 font-mono">Deterministic Templates + SlopMonster</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Human Guardrail Policy</span>
              <span className="text-amber-400 font-medium">Explicit Approval Gate Enforced</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Outbound Protocol</span>
              <span className="text-emerald-400">Nodemailer SMTP (List-Unsubscribe + Message-ID)</span>
            </div>
          </div>
        </div>

        <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 pb-2 border-b border-slate-800">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <h3 className="text-sm font-bold text-slate-200">Inbound Bounce &amp; Reply Sync</h3>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">IMAP Poller</span>
              <span className="text-slate-300 font-mono">imapflow + mailparser (Per-Mailbox Optional)</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Hard Bounces</span>
              <span className="text-slate-300">Auto-Suppressed + Follow-Ups Cancelled</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-800/60">
              <span className="text-slate-400">Detected Replies</span>
              <span className="text-slate-300">Marked REPLIED + Follow-Ups Cancelled</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
