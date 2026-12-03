// ─── Career OS: Sanitization & Shared UI Utilities ───

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape untrusted text for safe insertion into HTML body or attributes. */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/** Escape untrusted text for safe HTML attribute insertion. */
export function escapeAttr(value) {
  return escapeHtml(value);
}

/**
 * Validate that a URL uses http: or https: before rendering it in an href.
 * Prevents `javascript:` or `data:` XSS links.
 */
export function safeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/** Format an ISO timestamp safely into a short human-readable date. */
export function formatShortDate(isoStr) {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Copy text to clipboard with fallback for restricted environments. */
export async function copyToClipboard(text) {
  const value = String(text ?? '');
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    textarea.remove();
  }
  return ok;
}

/** Trigger a client-side file download cleanly. */
export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8;') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

/**
 * Safely convert lightweight markdown (headings, bold, bullets) into HTML.
 * Escapes all raw HTML first to prevent XSS.
 */
export function formatSafeMarkdown(rawText) {
  const escaped = escapeHtml(rawText || '');
  const lines = escaped.split(/\r?\n/);
  const out = [];
  let inList = false;

  const formatInline = (line) =>
    line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const heading = trimmed.replace(/^#{1,3}\s+/, '');
      out.push(`<h4>${formatInline(heading)}</h4>`);
    } else if (/^[-*•]\s+/.test(trimmed)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      const item = trimmed.replace(/^[-*•]\s+/, '');
      out.push(`<li>${formatInline(item)}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<p>${formatInline(trimmed)}</p>`);
    }
  }

  if (inList) out.push('</ul>');
  return out.join('');
}
