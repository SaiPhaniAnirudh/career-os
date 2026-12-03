// ─── Career OS: Hash-Based SPA Router ───

const routes = new Map();
let currentCleanup = null;

/**
 * Register a route. `handler` receives the container element and should
 * return a cleanup function (or void).
 */
export function route(path, handler) {
  routes.set(path, handler);
}

/** Navigate to a hash route. */
export function navigate(path) {
  window.location.hash = path;
}

/** Get the current full hash route path (including query string). */
export function currentRoute() {
  return window.location.hash.slice(1) || '/';
}

/** Get the current base route path without query parameters. */
export function currentBaseRoute() {
  return currentRoute().split('?')[0] || '/';
}

/** Start the router — listens for hash changes and renders into `container`. */
export function startRouter(containerId) {
  const container = document.getElementById(containerId);
  if (!container) {
    console.error(`Router: container #${containerId} not found`);
    return;
  }

  async function handleRoute() {
    const rawHash = window.location.hash;
    if (rawHash.includes('access_token=') || rawHash.includes('refresh_token=')) {
      // Allow auth system to parse tokens from hash without clobbering
      return;
    }

    const basePath = currentBaseRoute();

    if (typeof currentCleanup === 'function') {
      try {
        currentCleanup();
      } catch (err) {
        console.warn('Route cleanup error:', err);
      }
      currentCleanup = null;
    }

    const handler = routes.get(basePath);
    if (handler) {
      container.innerHTML = '';
      container.classList.remove('fade-in');
      void container.offsetWidth;
      container.classList.add('fade-in');
      currentCleanup = await handler(container);
    } else {
      navigate('/dashboard');
    }
  }

  window.addEventListener('hashchange', handleRoute);
  handleRoute();
}
