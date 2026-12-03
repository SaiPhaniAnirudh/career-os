// ─── Career OS: Live Jobs & Internships Feed Page ───
import { listLiveJobs, lookupCompanyBoard, prepareJobMatch, createApplication, listApplications } from '../api.js';
import { navigate } from '../router.js';
import { showToast } from '../components/toast.js';
import { escapeHtml, escapeAttr, safeHttpUrl, formatShortDate } from '../utils/sanitize.js';
import { getPreferences } from '../utils/preferences.js';

const FEATURED_BOARDS = [
  { label: 'Razorpay', provider: 'greenhouse', slug: 'razorpaysoftwareprivatelimited' },
  { label: 'Stripe', provider: 'greenhouse', slug: 'stripe' },
  { label: 'Databricks', provider: 'greenhouse', slug: 'databricks' },
  { label: 'MongoDB', provider: 'greenhouse', slug: 'mongodb' },
  { label: 'Rubrik', provider: 'greenhouse', slug: 'rubrik' },
  { label: 'Supabase', provider: 'ashby', slug: 'supabase' },
  { label: 'Meesho', provider: 'lever', slug: 'meesho' },
  { label: 'CRED', provider: 'lever', slug: 'cred' },
];

export async function renderJobs(container) {
  const prefs = getPreferences();
  let currentLocation = prefs.preferredLocation || 'all';
  let currentType = 'all';
  let currentSort = 'match';
  let currentQuery = '';
  let trackedUrls = new Set();
  let loadedJobs = [];

  container.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:var(--space-4)">
      <div>
        <h1>Jobs &amp; Internships</h1>
        <p>Live, original company postings &amp; internships matched against your resume and skills</p>
      </div>
      <div style="display:flex;gap:var(--space-2);flex-wrap:wrap">
        <button type="button" class="btn btn-secondary btn-sm" id="jobs-company-toggle-btn">
          🏢 Check Company Board
        </button>
        <button type="button" class="btn btn-primary btn-sm" id="jobs-refresh-btn">
          🔄 Refresh Live Feed
        </button>
      </div>
    </div>

    <!-- Resume Fit Banner -->
    <div id="jobs-resume-banner" style="margin-bottom:var(--space-5)"></div>

    <!-- Company Board Direct Lookup Drawer -->
    <div id="company-lookup-panel" class="glass-card-static" style="display:none;padding:var(--space-4) var(--space-5);margin-bottom:var(--space-5);border-left:3px solid var(--accent-solid)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);flex-wrap:wrap;gap:var(--space-2)">
        <strong style="font-size:var(--text-sm)">🔍 Inspect Direct Company ATS Board (Greenhouse / Lever / Ashby)</strong>
        <button type="button" class="btn btn-ghost btn-sm" id="jobs-reset-feed-btn" style="font-size:11px">Back to Full Feed</button>
      </div>
      <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;margin-bottom:var(--space-3)">
        <select class="input" id="ats-provider-select" style="width:140px;font-size:var(--text-xs);padding:var(--space-2)">
          <option value="greenhouse">Greenhouse</option>
          <option value="ashby">Ashby</option>
          <option value="lever">Lever</option>
        </select>
        <input class="input" id="ats-slug-input" placeholder="Company board slug (e.g. stripe, databricks, supabase, meesho)" style="flex:1;min-width:220px;font-size:var(--text-xs);padding:var(--space-2)">
        <button type="button" class="btn btn-primary btn-sm" id="ats-fetch-btn">Fetch Openings</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <span style="font-size:11px;color:var(--text-tertiary)">Quick check:</span>
        ${FEATURED_BOARDS.map(b => `
          <button type="button" class="btn btn-ghost btn-sm quick-board-chip" data-provider="${b.provider}" data-slug="${b.slug}" style="font-size:11px;padding:2px 8px;border:1px solid var(--border-subtle)">
            ${escapeHtml(b.label)}
          </button>
        `).join('')}
      </div>
    </div>

    <!-- Search & Filter Toolbar -->
    <div class="glass-card-static" style="padding:var(--space-4) var(--space-5);margin-bottom:var(--space-6);display:flex;flex-direction:column;gap:var(--space-3)">
      <div style="display:flex;gap:var(--space-3);flex-wrap:wrap;align-items:center">
        <div style="display:flex;align-items:center;gap:var(--space-2);flex:1;min-width:230px">
          <span aria-hidden="true">🔍</span>
          <input class="input" id="jobs-search-input" placeholder="Search title, skill, company, or city (e.g. python, intern, hyderabad)..." style="padding:var(--space-2) var(--space-3);font-size:var(--text-sm)">
        </div>
        <select class="input" id="jobs-sort-select" aria-label="Sort jobs" style="width:auto;font-size:var(--text-xs);padding:var(--space-2) 28px var(--space-2) var(--space-3)">
          <option value="match" selected>Sort: Best Resume Match</option>
          <option value="recent">Sort: Most Recent</option>
        </select>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-3)">
        <!-- Location pills -->
        <div style="display:flex;gap:6px;flex-wrap:wrap" id="loc-filter-pills">
          ${[
            ['all', 'All Locations'],
            ['india', '🇮🇳 India'],
            ['hyderabad', '📍 Hyderabad'],
            ['bengaluru', '📍 Bengaluru'],
            ['remote', '🌍 Remote'],
          ].map(([key, label]) => `
            <button type="button" class="btn btn-sm ${currentLocation === key ? 'btn-primary' : 'btn-ghost'} loc-pill" data-loc="${key}" style="font-size:11.5px">
              ${label}
            </button>
          `).join('')}
        </div>

        <!-- Type pills -->
        <div style="display:flex;gap:6px;flex-wrap:wrap" id="type-filter-pills">
          ${[
            ['all', 'All Types'],
            ['internship', '🎓 Internships'],
            ['new_grad', '🌱 New Grad'],
            ['full_time', '💼 Full-Time'],
          ].map(([key, label]) => `
            <button type="button" class="btn btn-sm ${currentType === key ? 'btn-secondary' : 'btn-ghost'} type-pill" data-type="${key}" style="font-size:11.5px">
              ${label}
            </button>
          `).join('')}
        </div>
      </div>

      <div style="font-size:var(--text-xs);color:var(--text-tertiary)" id="jobs-status-count">
        Fetching live company job boards...
      </div>
    </div>

    <div id="jobs-grid" style="display:grid;grid-template-columns:repeat(auto-fill, minmax(330px, 1fr));gap:var(--space-5)">
      ${skeletonJobCards(6)}
    </div>
  `;

  const gridEl = container.querySelector('#jobs-grid');
  const countEl = container.querySelector('#jobs-status-count');
  const bannerEl = container.querySelector('#jobs-resume-banner');
  const lookupPanel = container.querySelector('#company-lookup-panel');

  // Preload tracked application URLs so we show "Applied" state
  listApplications().then((apps) => {
    trackedUrls = new Set((apps || []).map(a => (a.url || '').trim()).filter(Boolean));
  }).catch(() => {});

  async function loadFeed(forceRefresh = false) {
    gridEl.innerHTML = skeletonJobCards(6);
    if (countEl) countEl.textContent = 'Querying live Greenhouse, Ashby, Lever, Remotive & Himalayas feeds...';
    try {
      const data = await listLiveJobs({
        q: currentQuery,
        location: currentLocation,
        type: currentType,
        sort: currentSort,
        limit: 60,
        refresh: forceRefresh,
      });
      loadedJobs = data.jobs || [];
      renderResumeBanner(bannerEl, data);
      if (countEl) {
        countEl.textContent = `Showing ${loadedJobs.length} of ${data.total_matched || loadedJobs.length} matching openings (${data.total_available || 0} live jobs across ${data.sources_count || 0} feeds)`;
      }
      renderJobCards(gridEl, loadedJobs, trackedUrls);
    } catch (err) {
      showToast(err.message, 'error');
      gridEl.innerHTML = `
        <div class="glass-card-static empty-state" style="grid-column:1/-1">
          <div class="empty-state-icon">⚠️</div>
          <h3>Could not load live jobs</h3>
          <p>${escapeHtml(err.message)}</p>
          <button type="button" class="btn btn-secondary btn-sm" id="jobs-retry-btn">Try Again</button>
        </div>
      `;
      gridEl.querySelector('#jobs-retry-btn')?.addEventListener('click', () => loadFeed(false));
    }
  }

  async function runCompanyLookup(provider, slug) {
    if (!slug) {
      showToast('Enter a company board slug (e.g. stripe, databricks, supabase)', 'warning');
      return;
    }
    gridEl.innerHTML = skeletonJobCards(4);
    if (countEl) countEl.textContent = `Fetching live openings from ${provider} board "${slug}"...`;
    try {
      const data = await lookupCompanyBoard({ provider, slug });
      loadedJobs = data.jobs || [];
      if (countEl) {
        countEl.textContent = `Showing ${loadedJobs.length} live openings from ${slug} (${provider})`;
      }
      renderJobCards(gridEl, loadedJobs, trackedUrls);
    } catch (err) {
      showToast(err.message, 'error');
      gridEl.innerHTML = `
        <div class="glass-card-static empty-state" style="grid-column:1/-1">
          <div class="empty-state-icon">🏢</div>
          <h3>Board Not Found</h3>
          <p>${escapeHtml(err.message)}</p>
        </div>
      `;
    }
  }

  // Event listeners
  container.querySelector('#jobs-company-toggle-btn')?.addEventListener('click', () => {
    lookupPanel.style.display = lookupPanel.style.display === 'none' ? 'block' : 'none';
  });

  container.querySelector('#jobs-reset-feed-btn')?.addEventListener('click', () => {
    lookupPanel.style.display = 'none';
    loadFeed(false);
  });

  container.querySelector('#jobs-refresh-btn')?.addEventListener('click', () => loadFeed(true));

  container.querySelector('#ats-fetch-btn')?.addEventListener('click', () => {
    const provider = container.querySelector('#ats-provider-select').value;
    const slug = container.querySelector('#ats-slug-input').value.trim().toLowerCase();
    runCompanyLookup(provider, slug);
  });

  container.querySelectorAll('.quick-board-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const { provider, slug } = btn.dataset;
      container.querySelector('#ats-provider-select').value = provider;
      container.querySelector('#ats-slug-input').value = slug;
      runCompanyLookup(provider, slug);
    });
  });

  let searchDebounce = null;
  container.querySelector('#jobs-search-input')?.addEventListener('input', (e) => {
    currentQuery = e.target.value.trim();
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => loadFeed(false), 320);
  });

  container.querySelector('#jobs-sort-select')?.addEventListener('change', (e) => {
    currentSort = e.target.value;
    loadFeed(false);
  });

  container.querySelectorAll('.loc-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.loc-pill').forEach(b => {
        b.classList.remove('btn-primary');
        b.classList.add('btn-ghost');
      });
      btn.classList.remove('btn-ghost');
      btn.classList.add('btn-primary');
      currentLocation = btn.dataset.loc;
      loadFeed(false);
    });
  });

  container.querySelectorAll('.type-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.type-pill').forEach(b => {
        b.classList.remove('btn-secondary');
        b.classList.add('btn-ghost');
      });
      btn.classList.remove('btn-ghost');
      btn.classList.add('btn-secondary');
      currentType = btn.dataset.type;
      loadFeed(false);
    });
  });

  await loadFeed(false);
}

function renderResumeBanner(bannerEl, data) {
  if (!bannerEl) return;
  const count = data.user_skills_count || 0;
  if (data.resume_used || count > 0) {
    bannerEl.innerHTML = `
      <div class="glass-card-static" style="padding:var(--space-3) var(--space-5);border-left:4px solid var(--success);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-3)">
        <div style="font-size:var(--text-xs);color:var(--text-secondary)">
          <strong style="color:var(--text-primary)">🎯 Personalized to Your Resume &amp; Skills</strong> — Scoring jobs against <strong>${count} extracted skills</strong>.
        </div>
        <a class="btn btn-ghost btn-sm" href="#/matcher" style="font-size:11px">Update Resume →</a>
      </div>
    `;
  } else {
    bannerEl.innerHTML = `
      <div class="glass-card" style="padding:var(--space-3) var(--space-5);border-left:4px solid var(--warning);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-3)">
        <div style="font-size:var(--text-xs);color:var(--text-secondary)">
          <strong style="color:var(--text-primary)">Upload your resume to unlock Match % rankings</strong> — Showing live openings; upload a resume in Matcher or set skills in Peer Profile to personalize.
        </div>
        <a class="btn btn-primary btn-sm" href="#/matcher" style="font-size:11px">Upload Resume</a>
      </div>
    `;
  }
}

function renderJobCards(gridEl, jobs, trackedUrls) {
  if (!jobs || jobs.length === 0) {
    gridEl.innerHTML = `
      <div class="glass-card-static empty-state" style="grid-column:1/-1">
        <div class="empty-state-icon">💼</div>
        <h3>No matching openings found for these filters</h3>
        <p>Try switching location to All Locations or India, or check another company board directly.</p>
      </div>
    `;
    return;
  }

  const typeLabelMap = {
    internship: { text: '🎓 Internship', cls: 'badge-screening' },
    new_grad: { text: '🌱 New Grad', cls: 'badge-interview' },
    full_time: { text: '💼 Full-Time', cls: 'badge-applied' },
  };

  gridEl.innerHTML = jobs.map((job, idx) => {
    const score = Number(job.match_score) || 0;
    const scoreColor = score >= 65 ? 'var(--success)' : score >= 35 ? 'var(--warning)' : 'var(--info)';
    const scoreBg = score >= 65 ? 'var(--success-bg)' : score >= 35 ? 'var(--warning-bg)' : 'var(--info-bg)';
    const typeMeta = typeLabelMap[job.job_type] || typeLabelMap.full_time;
    const isTracked = trackedUrls.has(job.apply_url);
    const matched = job.matched_skills || [];
    const missing = job.missing_skills || [];

    return `
      <article class="glass-card-static slide-up" style="display:flex;flex-direction:column;justify-content:space-between;padding:var(--space-5);gap:var(--space-3)">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:var(--space-2);margin-bottom:var(--space-2)">
            <div style="min-width:0">
              <div style="font-size:var(--text-xs);font-weight:600;color:var(--accent-hover);display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span>${escapeHtml(job.company)}</span>
                <span style="font-size:10px;color:var(--text-tertiary);background:rgba(255,255,255,0.05);padding:1px 6px;border-radius:var(--radius-sm)">${escapeHtml(job.source)}</span>
              </div>
              <h3 style="font-size:var(--text-base);margin:4px 0 0;line-height:var(--leading-tight);color:var(--text-primary)">
                ${escapeHtml(job.title)}
              </h3>
            </div>
            ${score > 0 ? `
              <span style="font-size:11px;font-weight:700;color:${scoreColor};background:${scoreBg};padding:3px 8px;border-radius:var(--radius-full);white-space:nowrap;flex-shrink:0;font-variant-numeric:tabular-nums">
                ⚡ ${score}% Match
              </span>
            ` : ''}
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:var(--space-2);font-size:11px">
            <span class="badge ${typeMeta.cls}">${typeMeta.text}</span>
            <span style="background:rgba(255,255,255,0.05);padding:2px 7px;border-radius:var(--radius-sm);color:var(--text-secondary)">
              📍 ${escapeHtml(job.location)}
            </span>
            ${job.salary ? `<span style="background:var(--success-bg);padding:2px 7px;border-radius:var(--radius-sm);color:var(--success)">💰 ${escapeHtml(job.salary)}</span>` : ''}
            ${job.posted_at ? `<span style="color:var(--text-tertiary);padding:2px 4px">${escapeHtml(formatShortDate(job.posted_at))}</span>` : ''}
          </div>

          ${job.snippet ? `<p style="font-size:11.5px;color:var(--text-tertiary);line-height:1.45;margin:0 0 var(--space-2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${escapeHtml(job.snippet)}</p>` : ''}

          ${(matched.length > 0 || missing.length > 0) ? `
            <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:var(--space-2)">
              ${matched.slice(0, 4).map(s => `<span style="font-size:10.5px;padding:1px 6px;border-radius:var(--radius-sm);background:var(--success-bg);color:var(--success)">✓ ${escapeHtml(s)}</span>`).join('')}
              ${missing.slice(0, 3).map(s => `<span style="font-size:10.5px;padding:1px 6px;border-radius:var(--radius-sm);background:rgba(255,255,255,0.04);color:var(--text-tertiary)">+ ${escapeHtml(s)}</span>`).join('')}
            </div>
          ` : ''}
        </div>

        <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;padding-top:var(--space-2);border-top:1px solid var(--border-subtle)">
          <button type="button" class="btn ${isTracked ? 'btn-secondary' : 'btn-primary'} btn-sm apply-track-btn" data-idx="${idx}" style="flex:1;justify-content:center;font-size:11.5px">
            ${isTracked ? '✅ Applied & Tracked' : '🚀 Apply & Track'}
          </button>
          <button type="button" class="btn btn-secondary btn-sm deep-match-job-btn" data-idx="${idx}" title="Load full JD into Resume Matcher" style="font-size:11.5px">
            🎯 Match
          </button>
          <button type="button" class="btn btn-ghost btn-sm mock-job-btn" data-idx="${idx}" title="Practice Mock Interview for this role" style="font-size:11.5px">
            🎤
          </button>
        </div>
      </article>
    `;
  }).join('');

  gridEl.querySelectorAll('.apply-track-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const job = jobs[Number(btn.dataset.idx)];
      if (!job) return;
      const validUrl = safeHttpUrl(job.apply_url);
      if (!validUrl) {
        showToast('Invalid application URL.', 'error');
        return;
      }

      window.open(validUrl, '_blank', 'noopener,noreferrer');

      if (trackedUrls.has(validUrl)) {
        showToast('Opened official application link (already tracked in Applications).', 'info');
        return;
      }

      btn.disabled = true;
      try {
        await createApplication({
          company: job.company,
          role: job.title,
          location: job.location,
          salary: job.salary || null,
          url: validUrl,
          stage: 'applied',
          match_score: job.match_score || null,
          notes: `Applied via Career OS Jobs (${job.source}).\nMatched skills: ${(job.matched_skills || []).join(', ')}`,
        });
        trackedUrls.add(validUrl);
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-secondary');
        btn.textContent = '✅ Applied & Tracked';
        showToast(`Opened ${job.company} & tracked on Kanban board!`, 'success');
      } catch (err) {
        showToast(`Opened link; tracking failed: ${err.message}`, 'warning');
      } finally {
        btn.disabled = false;
      }
    });
  });

  gridEl.querySelectorAll('.deep-match-job-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const job = jobs[Number(btn.dataset.idx)];
      if (!job) return;
      btn.disabled = true;
      const orig = btn.textContent;
      btn.textContent = '...';
      try {
        const res = await prepareJobMatch({
          title: job.title,
          company: job.company,
          source: job.source,
          board_slug: job.board_slug,
          external_id: job.external_id,
          description_text: job.description_text,
        });
        if (res.jd?.id) {
          navigate(`/matcher?jd_id=${encodeURIComponent(res.jd.id)}`);
        }
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
  });

  gridEl.querySelectorAll('.mock-job-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const job = jobs[Number(btn.dataset.idx)];
      if (job) {
        navigate(`/interview?topic=${encodeURIComponent(`${job.title} at ${job.company}`)}`);
      }
    });
  });
}

function skeletonJobCards(n) {
  return Array.from({ length: n }, () =>
    '<div class="glass-card-static" style="height:210px;padding:var(--space-5)"><div class="skeleton skeleton-card" style="height:100%"></div></div>'
  ).join('');
}
