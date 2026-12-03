// ─── Career OS: Main Entry Point ───
import './css/variables.css';
import './css/base.css';
import './css/components.css';
import './css/pages.css';

import { route, startRouter, navigate, currentBaseRoute } from './js/router.js';
import { onAuthChange, getUser, supabase } from './js/auth.js';
import { API_BASE } from './js/api.js';
import { store } from './js/state.js';
import { renderSidebar, openMobileSidebar, closeMobileSidebar } from './js/components/sidebar.js';
import { showToast } from './js/components/toast.js';
import { renderLogin } from './js/pages/login.js';
import { renderDashboard } from './js/pages/dashboard.js';
import { renderApplications } from './js/pages/applications.js';
import { renderAnalytics } from './js/pages/analytics.js';
import { renderMatcher } from './js/pages/matcher.js';
import { renderSkillGaps } from './js/pages/skill_gaps.js';
import { renderInterview } from './js/pages/interview.js';
import { renderPeers } from './js/pages/peers.js';
import { renderJobs } from './js/pages/jobs.js';
import { renderSettings } from './js/pages/settings.js';

// ── Auth-aware route guards ──
const PUBLIC_ROUTES = new Set(['/login']);

function showAppShell() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const mobileNav = document.getElementById('mobile-nav');
  if (sidebar) sidebar.style.display = 'flex';
  if (overlay) overlay.style.display = '';
  if (mobileNav) mobileNav.style.display = '';
  document.getElementById('app-main')?.classList.add('app-main');
}

function hideAppShell() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const mobileNav = document.getElementById('mobile-nav');
  if (sidebar) sidebar.style.display = 'none';
  if (overlay) overlay.style.display = 'none';
  if (mobileNav) mobileNav.style.display = 'none';
  document.getElementById('app-main')?.classList.remove('app-main');
}

// ── Register routes ──
route('/login', (container) => {
  hideAppShell();
  renderLogin(container);
});

route('/dashboard', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderDashboard(container);
});

route('/applications', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderApplications(container);
});

route('/analytics', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderAnalytics(container);
});

route('/matcher', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderMatcher(container);
});

route('/skill-gaps', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderSkillGaps(container);
});

route('/interview', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  return await renderInterview(container);
});

route('/peers', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderPeers(container);
});

route('/jobs', async (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  await renderJobs(container);
});

route('/settings', (container) => {
  if (!store.get('user')) { navigate('/login'); return; }
  showAppShell();
  renderSidebar();
  renderSettings(container);
});

// ── Prewarm Backend & Database (non-blocking with timeout) ──
function prewarmBackend() {
  try {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10_000);
    fetch(`${API_BASE}/health?ping_db=true`, {
      mode: 'cors',
      signal: controller.signal,
    }).catch(() => {});
  } catch {
    // Ignore prewarm failure
  }
}

// ── Initialize ──
async function init() {
  prewarmBackend();

  const isOAuthRedirect = window.location.hash.includes('access_token=') || window.location.hash.includes('refresh_token=');

  let user = null;
  if (isOAuthRedirect) {
    const { data } = await supabase.auth.getSession();
    user = data?.session?.user ?? (await getUser());
  } else {
    user = await getUser();
  }
  store.set('user', user);

  // Listen for auth changes
  onAuthChange((u) => {
    store.set('user', u);
    const base = currentBaseRoute();
    if (!u && !PUBLIC_ROUTES.has(base)) {
      navigate('/login');
    } else if (u && base === '/login') {
      navigate('/dashboard');
    }
  });

  // Connectivity feedback
  window.addEventListener('offline', () => {
    showToast('You are offline. Cached pages remain available.', 'warning');
  });
  window.addEventListener('online', () => {
    showToast('Connection restored.', 'success', 2500);
  });

  // Mobile sidebar toggle
  document.getElementById('mobile-nav-toggle')?.addEventListener('click', openMobileSidebar);
  document.getElementById('sidebar-overlay')?.addEventListener('click', closeMobileSidebar);

  // Start router
  const initialBase = currentBaseRoute();
  if (!user && !PUBLIC_ROUTES.has(initialBase) && !isOAuthRedirect) {
    navigate('/login');
  } else if (user && (initialBase === '/login' || isOAuthRedirect)) {
    navigate('/dashboard');
  }
  startRouter('app-main');

  // ── Register PWA Service Worker ──
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js')
      .then((reg) => {
        reg.update().catch(() => {});
        console.log('Career OS Service Worker registered with scope:', reg.scope);
      })
      .catch((err) => {
        console.warn('Career OS Service Worker registration failed:', err);
      });
  }

  // ── Track PWA Installation Prompt ──
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.deferredInstallPrompt = e;
    window.dispatchEvent(new CustomEvent('pwa-installable'));
  });

  window.addEventListener('appinstalled', () => {
    window.deferredInstallPrompt = null;
    showToast('Career OS installed!', 'success');
  });
}

init();
