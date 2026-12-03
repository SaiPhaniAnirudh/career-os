// ─── Career OS: Toast Notification System ───

let containerEl = null;

function ensureContainer() {
  if (containerEl && document.body.contains(containerEl)) return containerEl;
  containerEl = document.createElement('div');
  containerEl.className = 'toast-container';
  containerEl.id = 'toast-container';
  containerEl.setAttribute('aria-live', 'polite');
  document.body.appendChild(containerEl);
  return containerEl;
}

const ICONS = {
  success: '✓',
  error: '✕',
  warning: '⚠',
  info: 'ℹ',
};

/**
 * Show a toast notification.
 * @param {string} message
 * @param {'success'|'error'|'warning'|'info'} type
 * @param {number} duration - ms before auto-dismiss (0 = no auto)
 */
export function showToast(message, type = 'info', duration = 4000) {
  const container = ensureContainer();

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const iconEl = document.createElement('span');
  iconEl.className = 'toast-icon';
  iconEl.textContent = ICONS[type] || ICONS.info;

  const textEl = document.createElement('span');
  textEl.textContent = String(message ?? '');

  const dismissEl = document.createElement('button');
  dismissEl.type = 'button';
  dismissEl.className = 'toast-dismiss';
  dismissEl.setAttribute('aria-label', 'Dismiss notification');
  dismissEl.textContent = '✕';
  dismissEl.addEventListener('click', () => toast.remove());

  toast.append(iconEl, textEl, dismissEl);
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => {
      if (!toast.isConnected) return;
      toast.classList.add('toast-exit');
      setTimeout(() => toast.remove(), 200);
    }, duration);
  }
}
