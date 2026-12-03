// ─── Career OS: Modal Component ───
import { escapeHtml } from '../utils/sanitize.js';

const activeStack = [];
let keydownBound = false;

function handleGlobalKeydown(e) {
  if (e.key === 'Escape' && activeStack.length > 0) {
    const top = activeStack[activeStack.length - 1];
    top.close();
  }
}

/**
 * Show a modal dialog. Supports safe stacking without duplicate ID collisions.
 * @param {Object} opts
 * @param {string} opts.title - Modal title (escaped automatically)
 * @param {string} opts.bodyHTML - HTML content for the body
 * @param {string} [opts.confirmText='Save'] - Confirm button text
 * @param {string} [opts.cancelText='Cancel'] - Cancel button text
 * @param {boolean} [opts.danger=false] - Use danger styling for confirm
 * @param {boolean} [opts.hideCancel=false] - Hide cancel button
 * @param {Function} opts.onConfirm - Called on confirm click (receives close fn)
 * @returns {{ close: Function, body: HTMLElement, overlay: HTMLElement }}
 */
export function showModal(opts) {
  const {
    title,
    bodyHTML,
    confirmText = 'Save',
    cancelText = 'Cancel',
    danger = false,
    hideCancel = false,
    onConfirm,
  } = opts;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');

  const btnClass = danger ? 'btn btn-danger' : 'btn btn-primary';

  overlay.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button type="button" class="btn-ghost btn-icon" data-modal-close aria-label="Close dialog">✕</button>
      </div>
      <div class="modal-body">
        ${bodyHTML}
      </div>
      <div class="modal-footer">
        ${hideCancel ? '' : `<button type="button" class="btn btn-secondary" data-modal-cancel>${escapeHtml(cancelText)}</button>`}
        <button type="button" class="${btnClass}" data-modal-confirm>${escapeHtml(confirmText)}</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const body = overlay.querySelector('.modal-body');
  const closeBtn = overlay.querySelector('[data-modal-close]');
  const cancelBtn = overlay.querySelector('[data-modal-cancel]');
  const confirmBtn = overlay.querySelector('[data-modal-confirm]');

  if (!keydownBound) {
    document.addEventListener('keydown', handleGlobalKeydown);
    keydownBound = true;
  }

  let closed = false;
  const entry = { overlay, close };
  activeStack.push(entry);

  function close() {
    if (closed) return;
    closed = true;
    const idx = activeStack.indexOf(entry);
    if (idx !== -1) activeStack.splice(idx, 1);
    overlay.remove();
    if (activeStack.length === 0 && keydownBound) {
      document.removeEventListener('keydown', handleGlobalKeydown);
      keydownBound = false;
    }
  }

  closeBtn?.addEventListener('click', close);
  cancelBtn?.addEventListener('click', close);

  confirmBtn?.addEventListener('click', async () => {
    if (!onConfirm) {
      close();
      return;
    }
    if (confirmBtn.disabled) return;
    const prevHTML = confirmBtn.innerHTML;
    try {
      const result = onConfirm(close);
      if (result && typeof result.then === 'function') {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span>';
        await result;
      }
    } finally {
      if (!closed && confirmBtn.isConnected) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = prevHTML;
      }
    }
  });

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  return { close, body, overlay };
}
