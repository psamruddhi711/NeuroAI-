import { useState } from "react";
import { Check, Copy, MessageSquare } from "lucide-react";

const STATUS_STYLES = {
  sent: {
    badge: "bg-green-100 text-green-800 border-green-200",
    label: "SMS Sent",
  },
  not_configured: {
    badge: "bg-amber-100 text-amber-900 border-amber-200",
    label: "SMS Not Configured",
  },
  failed: {
    badge: "bg-red-100 text-red-800 border-red-200",
    label: "SMS Failed",
  },
  skipped: {
    badge: "bg-slate-100 text-slate-700 border-slate-200",
    label: "Existing Account",
  },
};

export default function CredentialSmsStatus({ patient, compact = false }) {
  const [copied, setCopied] = useState(false);

  if (!patient?.portal_email && !patient?.temporary_password && !patient?.sms_status) {
    return null;
  }

  const statusKey = patient.sms_status || "not_configured";
  const style = STATUS_STYLES[statusKey] || STATUS_STYLES.not_configured;

  const handleCopy = async () => {
    const loginUrl = `${window.location.origin}/login`;
    const lines = [
      `NeuroAI Patient Portal Login`,
      `URL: ${loginUrl}`,
      patient.portal_email ? `Portal Email: ${patient.portal_email}` : null,
      patient.temporary_password ? `Temporary Password: ${patient.temporary_password}` : null,
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts
    }
  };

  return (
    <div
      className={
        compact
          ? "w-full flex flex-wrap items-center justify-between gap-3 pt-2 mt-1 border-t border-blue-200/70"
          : "mt-4 pt-4 border-t border-slate-200 flex flex-col gap-2"
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-medium ${style.badge}`}
        >
          <MessageSquare size={13} />
          {style.label}
          {patient.sms_to && statusKey === "sent" ? ` (${patient.sms_to})` : ""}
        </span>
        {patient.sms_detail && (
          <span className="text-slate-600">{patient.sms_detail}</span>
        )}
      </div>

      {patient.temporary_password && (
        <div>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 transition cursor-pointer"
          >
            {copied ? <Check size={14} className="text-green-600" /> : <Copy size={14} />}
            {copied ? "Copied Login Details" : "Copy Login Details"}
          </button>
        </div>
      )}
    </div>
  );
}
