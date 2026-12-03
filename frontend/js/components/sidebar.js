// ─── Career OS: Sidebar Component ───
import { navigate, currentBaseRoute } from '../router.js';
import { signOut, getUserDisplayName } from '../auth.js';
import { API_BASE } from '../api.js';
import { store } from '../state.js';
import { escapeHtml } from '../utils/sanitize.js';
import { showAppDownloadModal } from './app_download.js';

const NAV_ITEMS = [
  { path: '/dashboard',    icon: '📊', label: 'Dashboard' },
  { path: '/jobs',         icon: '💼', label: 'Jobs & Interns' },
  { path: '/applications', icon: '📋', label: 'Applications' },
  { path: '/analytics',    icon: '📈', label: 'Analytics' },
  { path: '/matcher',      icon: '🎯', label: 'Matcher' },
  { path: '/skill-gaps',   icon: '⚡', label: 'Skill Gaps' },
  { path: '/interview',    icon: '🎤', label: 'Interview' },
  { path: '/peers',        icon: '👥', label: 'Peer Match' },
  { path: '/settings',     icon: '⚙️', label: 'Settings' },
];

let hashListenerBound = false;
let healthCheckPromise = null;

async function checkApiStatus(force = false) {
  if (!force && store.get('apiStatus')) {
    return store.get('apiStatus');
  }
  if (healthCheckPromise && !force) return healthCheckPromise;

  healthCheckPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${API_BASE}/health`, { mode: 'cors', signal: controller.signal });
      const status = res.ok
        ? { state: 'online', label: 'API Online' }
        : { state: 'waking', label: 'API Starting...' };
      store.set('apiStatus', status);
      return status;
    } catch {
      const status = { state: 'offline', label: 'Server Sleeping / Offline' };
      store.set('apiStatus', status);
      return status;
    } finally {
      clearTimeout(timer);
      healthCheckPromise = null;
    }
  })();

  return healthCheckPromise;
}

function applyApiStatusPill(sidebar, status) {
  const dot = sidebar.querySelector('#api-status-dot');
  const text = sidebar.querySelector('#api-status-label');
  if (!dot || !text || !status) return;
  dot.className = `api-status-dot ${status.state}`;
  text.textContent = status.label;
}

/**
 * Render the sidebar into the app shell. Safe to call on route changes.
 */
export function renderSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;

  const user = store.get('user');
  const email = user?.email || 'User';
  const displayName = getUserDisplayName(user);
  const initial = (displayName || email).charAt(0).toUpperCase();
  const activePath = currentBaseRoute();
  const cachedStatus = store.get('apiStatus') || { state: 'waking', label: 'Checking API...' };

  sidebar.innerHTML = `
    <div class="sidebar-logo">
      <div class="sidebar-logo-icon">C</div>
      <span>Career OS</span>
    </div>

    <nav class="sidebar-nav" aria-label="Main navigation">
      <div class="sidebar-nav-label">Main</div>
      ${NAV_ITEMS.map(item => `
        <a class="sidebar-link ${activePath === item.path ? 'active' : ''}"
           data-path="${item.path}" href="#${item.path}">
          <span class="sidebar-link-icon" aria-hidden="true">${item.icon}</span>
          <span>${item.label}</span>
        </a>
      `).join('')}
    </nav>

    <div class="sidebar-footer">
      <button type="button" class="api-status-pill" id="sidebar-api-status-btn" title="Click to re-check backend health">
        <span class="api-status-dot ${escapeHtml(cachedStatus.state)}" id="api-status-dot"></span>
        <span id="api-status-label">${escapeHtml(cachedStatus.label)}</span>
      </button>

      <button type="button" class="btn btn-secondary btn-sm" id="sidebar-app-btn"
        style="width:100%;margin-bottom:var(--space-2);justify-content:flex-start;gap:var(--space-2);background:rgba(124,108,240,0.12);border-color:var(--border-accent);color:var(--accent-hover);font-size:11.5px">
        📱 Install / Get App
      </button>

      <div class="sidebar-user" id="sidebar-user-btn" title="Account & Settings">
        <div class="sidebar-avatar">${escapeHtml(initial)}</div>
        <div class="sidebar-user-info">
          <div class="sidebar-user-email">${escapeHtml(email)}</div>
        </div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" id="sidebar-logout-btn"
        style="width:100%;margin-top:var(--space-2);justify-content:flex-start;gap:var(--space-2)">
        🚪 Sign Out
      </button>
    </div>
  `;

  sidebar.querySelectorAll('.sidebar-link').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      navigate(link.dataset.path);
      closeMobileSidebar();
    });
  });

  sidebar.querySelector('#sidebar-api-status-btn')?.addEventListener('click', async () => {
    applyApiStatusPill(sidebar, { state: 'waking', label: 'Checking API...' });
    const status = await checkApiStatus(true);
    applyApiStatusPill(sidebar, status);
  });

  sidebar.querySelector('#sidebar-app-btn')?.addEventListener('click', () => {
    showAppDownloadModal();
    closeMobileSidebar();
  });

  sidebar.querySelector('#sidebar-user-btn')?.addEventListener('click', () => {
    navigate('/settings');
    closeMobileSidebar();
  });

  sidebar.querySelector('#sidebar-logout-btn')?.addEventListener('click', async () => {
    await signOut();
    navigate('/login');
  });

  if (!store.get('apiStatus')) {
    checkApiStatus(false).then((status) => applyApiStatusPill(sidebar, status));
  }

  if (!hashListenerBound) {
    window.addEventListener('hashchange', () => {
      const sb = document.getElementById('sidebar');
      if (sb) updateActiveLink(sb);
    });
    store.subscribe('apiStatus', (status) => {
      const sb = document.getElementById('sidebar');
      if (sb) applyApiStatusPill(sb, status);
    });
    hashListenerBound = true;
  }
}

function updateActiveLink(sidebar) {
  const current = currentBaseRoute();
  sidebar.querySelectorAll('.sidebar-link').forEach(link => {
    link.classList.toggle('active', link.dataset.path === current);
  });
}

export function openMobileSidebar() {
  document.getElementById('sidebar')?.classList.add('open');
  document.getElementById('sidebar-overlay')?.classList.add('open');
}

export function closeMobileSidebar() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sidebar-overlay')?.classList.remove('open');
}
