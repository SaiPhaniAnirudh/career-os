// ─── Career OS: Dashboard Page ───
import { listApplications, getSkillGaps, listLiveJobs, createApplication } from '../api.js';
import { getUserDisplayName } from '../auth.js';
import { store } from '../state.js';
import { navigate } from '../router.js';
import { showToast } from '../components/toast.js';
import { escapeHtml, escapeAttr, safeHttpUrl, formatShortDate } from '../utils/sanitize.js';
import { getPreferences } from '../utils/preferences.js';

export async function renderDashboard(container) {
  const displayName = getUserDisplayName(store.get('user'));

  container.innerHTML = `
    <div class="page-header">
      <h1>Welcome back, ${escapeHtml(displayName)}</h1>
      <p>Your career command center at a glance</p>
    </div>

    <div id="dashboard-followups-alert" style="display:none;margin-bottom:var(--space-6)"></div>

    <div class="dashboard-grid" id="dashboard-stats">
      ${skeletonCards(4)}
    </div>

    <div class="glass-card-static" id="dashboard-pipeline-card" style="display:none;padding:var(--space-5);margin-bottom:var(--space-6)"></div>

    <div class="quick-actions" id="dashboard-actions">
      <div class="glass-card quick-action" data-action="applications" role="button" tabindex="0">
        <div class="quick-action-icon">📋</div>
        <div class="quick-action-title">Track Application</div>
        <div class="quick-action-desc">Add a new job application to your board</div>
      </div>
      <div class="glass-card quick-action" data-action="analytics" role="button" tabindex="0">
        <div class="quick-action-icon">📈</div>
        <div class="quick-action-title">Conversion Funnel</div>
        <div class="quick-action-desc">Analyze pipeline conversion and stage drop-offs</div>
      </div>
      <div class="glass-card quick-action" data-action="matcher" role="button" tabindex="0">
        <div class="quick-action-icon">🎯</div>
        <div class="quick-action-title">Match &amp; Optimize</div>
        <div class="quick-action-desc">Match resume and rewrite bullets with AI</div>
      </div>
      <div class="glass-card quick-action" data-action="interview" role="button" tabindex="0">
        <div class="quick-action-icon">🎤</div>
        <div class="quick-action-title">Mock Interview</div>
        <div class="quick-action-desc">Practice with AI voice and instant feedback</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(300px, 1fr));gap:var(--space-6);margin-top:var(--space-8)">
      <div class="dashboard-activity glass-card-static" id="dashboard-activity">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3)">
          <h3 style="margin:0">Recent Activity</h3>
          <a href="#/applications" style="font-size:var(--text-xs);color:var(--accent-solid)">Open Board →</a>
        </div>
        <div id="activity-list">
          <div class="skeleton skeleton-text" style="width:90%"></div>
          <div class="skeleton skeleton-text" style="width:70%"></div>
          <div class="skeleton skeleton-text" style="width:80%"></div>
        </div>
      </div>

      <div class="dashboard-activity glass-card-static" id="dashboard-skill-gaps">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3)">
          <h3 style="margin:0">Top Skill Gaps</h3>
          <a href="#/skill-gaps" style="font-size:var(--text-xs);color:var(--accent-solid)">View All →</a>
        </div>
        <div id="skill-gaps-summary-list">
          <div class="skeleton skeleton-text" style="width:85%"></div>
          <div class="skeleton skeleton-text" style="width:65%"></div>
          <div class="skeleton skeleton-text" style="width:75%"></div>
        </div>
      </div>
    </div>

    <div class="glass-card-static" id="dashboard-live-jobs" style="margin-top:var(--space-6);padding:var(--space-6)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-4);flex-wrap:wrap;gap:var(--space-2)">
        <div>
          <h3 style="margin:0">💼 Live Jobs &amp; Internships Matched to You</h3>
          <p style="margin:2px 0 0;font-size:var(--text-xs);color:var(--text-tertiary)">Real open roles &amp; internships from company career boards</p>
        </div>
        <a href="#/jobs" class="btn btn-secondary btn-sm">Explore All Jobs →</a>
      </div>
      <div id="dashboard-jobs-list" style="display:grid;grid-template-columns:repeat(auto-fit, minmax(260px, 1fr));gap:var(--space-4)">
        <div class="skeleton skeleton-card" style="height:110px"></div>
        <div class="skeleton skeleton-card" style="height:110px"></div>
        <div class="skeleton skeleton-card" style="height:110px"></div>
      </div>
    </div>
  `;

  container.querySelectorAll('.quick-action').forEach(el => {
    const go = () => navigate(`/${el.dataset.action}`);
    el.addEventListener('click', go);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go();
      }
    });
  });

  const [appsRes, gapsRes] = await Promise.allSettled([
    listApplications(),
    getSkillGaps(),
  ]);

  if (appsRes.status === 'fulfilled') {
    const apps = appsRes.value || [];
    renderStats(container, apps);
    renderPipelineBar(container, apps);
    renderFollowupAlert(container, apps);
    renderActivity(container, apps);
  } else {
    showToast(appsRes.reason?.message || 'Failed to load dashboard data.', 'error');
    renderStats(container, []);
    renderActivity(container, []);
  }

  if (gapsRes.status === 'fulfilled') {
    renderSkillGapsSummary(container, gapsRes.value);
  } else {
    renderSkillGapsSummary(container, { matches_considered: 0, gaps: [] });
  }

  // Load live matched jobs non-blockingly so dashboard stats render immediately
  const prefs = getPreferences();
  listLiveJobs({ location: prefs.preferredLocation || 'all', limit: 4 })
    .then((data) => renderLiveJobsSpotlight(container, data))
    .catch(() => renderLiveJobsSpotlight(container, { jobs: [] }));
}

function renderFollowupAlert(container, apps) {
  const alertEl = container.querySelector('#dashboard-followups-alert');
  if (!alertEl) return;

  const todayStr = new Date().toISOString().split('T')[0];
  const due = apps.filter(
    a => a.follow_up_date && a.follow_up_date <= todayStr && !['rejected', 'withdrawn'].includes(a.stage)
  );
  if (due.length === 0) {
    alertEl.style.display = 'none';
    return;
  }

  const overdueCount = due.filter(a => a.follow_up_date < todayStr).length;
  const companies = due.slice(0, 3).map(a => escapeHtml(a.company)).join(', ');

  alertEl.style.display = 'block';
  alertEl.innerHTML = `
    <div class="glass-card" style="padding:var(--space-4) var(--space-5);border-left:4px solid ${overdueCount > 0 ? 'var(--danger)' : 'var(--warning)'};display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-3)">
      <div>
        <strong style="color:var(--text-primary)">
          ${overdueCount > 0 ? '⚠️ Follow-up Reminders Overdue' : '🔔 Follow-ups Due Today'} (${due.length})
        </strong>
        <p style="font-size:var(--text-xs);color:var(--text-secondary);margin-top:2px">
          Active applications awaiting check-in: ${companies}${due.length > 3 ? ` +${due.length - 3} more` : ''}.
        </p>
      </div>
      <a class="btn btn-secondary btn-sm" href="#/applications">Review Follow-ups →</a>
    </div>
  `;
}

function renderStats(container, apps) {
  const total = apps.length;
  const stages = {};
  apps.forEach(a => {
    stages[a.stage] = (stages[a.stage] || 0) + 1;
  });

  const progressedCount = (stages.screening || 0) + (stages.interview || 0) + (stages.offer || 0);
  const responseRate = total > 0 ? Math.round((progressedCount / total) * 100) : 0;

  const statsEl = container.querySelector('#dashboard-stats');
  if (!statsEl) return;
  statsEl.innerHTML = `
    <div class="glass-card-static dashboard-stat slide-up">
      <div class="dashboard-stat-header">
        <div class="dashboard-stat-icon" style="background:var(--info-bg);color:var(--info)">📋</div>
      </div>
      <div class="stat-value">${total}</div>
      <div class="stat-label">Total Applications</div>
    </div>

    <div class="glass-card-static dashboard-stat slide-up" style="animation-delay:50ms">
      <div class="dashboard-stat-header">
        <div class="dashboard-stat-icon" style="background:var(--warning-bg);color:var(--warning)">💬</div>
      </div>
      <div class="stat-value">${stages.interview || 0}</div>
      <div class="stat-label">In Interview</div>
    </div>

    <div class="glass-card-static dashboard-stat slide-up" style="animation-delay:100ms">
      <div class="dashboard-stat-header">
        <div class="dashboard-stat-icon" style="background:var(--success-bg);color:var(--success)">🎉</div>
      </div>
      <div class="stat-value">${stages.offer || 0}</div>
      <div class="stat-label">Offers Received</div>
    </div>

    <div class="glass-card-static dashboard-stat slide-up" style="animation-delay:150ms">
      <div class="dashboard-stat-header">
        <div class="dashboard-stat-icon" style="background:rgba(167,139,250,0.1);color:#a78bfa">📊</div>
      </div>
      <div class="stat-value">${responseRate}%</div>
      <div class="stat-label">Response Rate</div>
    </div>
  `;
}

function renderPipelineBar(container, apps) {
  const card = container.querySelector('#dashboard-pipeline-card');
  if (!card || !apps || apps.length === 0) return;

  const stages = [
    { key: 'applied', label: 'Applied', color: 'var(--stage-applied)' },
    { key: 'screening', label: 'Screening', color: 'var(--stage-screening)' },
    { key: 'interview', label: 'Interview', color: 'var(--stage-interview)' },
    { key: 'offer', label: 'Offer', color: 'var(--stage-offer)' },
    { key: 'rejected', label: 'Rejected', color: 'var(--stage-rejected)' },
    { key: 'withdrawn', label: 'Withdrawn', color: 'var(--stage-withdrawn)' },
  ];

  const counts = {};
  apps.forEach(a => {
    const s = a.stage || 'applied';
    counts[s] = (counts[s] || 0) + 1;
  });

  const nonZero = stages.filter(s => (counts[s.key] || 0) > 0);
  if (nonZero.length === 0) return;

  card.style.display = 'block';
  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);flex-wrap:wrap;gap:var(--space-2)">
      <h3 style="margin:0;font-size:var(--text-base)">Pipeline Stage Breakdown</h3>
      <a href="#/analytics" style="font-size:var(--text-xs);color:var(--accent-solid)">View Funnel →</a>
    </div>
    <div class="pipeline-bar">
      ${nonZero.map(s => {
        const pct = ((counts[s.key] / apps.length) * 100).toFixed(1);
        return `<div class="pipeline-segment" title="${s.label}: ${counts[s.key]} (${pct}%)" style="width:${pct}%;background:${s.color}"></div>`;
      }).join('')}
    </div>
    <div class="pipeline-legend">
      ${nonZero.map(s => `
        <span class="pipeline-legend-item">
          <span class="pipeline-legend-dot" style="background:${s.color}"></span>
          <span>${s.label}: <strong>${counts[s.key]}</strong></span>
        </span>
      `).join('')}
    </div>
  `;
}

function renderActivity(container, apps) {
  const activityEl = container.querySelector('#activity-list');
  if (!activityEl) return;
  const recent = apps.slice(0, 5);

  if (recent.length === 0) {
    activityEl.innerHTML = `
      <div class="empty-state" style="padding:var(--space-6)">
        <p>No applications yet. Start tracking your job search!</p>
      </div>
    `;
    return;
  }

  activityEl.innerHTML = recent.map(app => {
    const date = formatShortDate(app.created_at);
    const stageKey = ['applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'].includes(app.stage)
      ? app.stage
      : 'applied';

    return `
      <div class="activity-item">
        <div class="activity-dot" style="background:var(--stage-${stageKey})"></div>
        <div>
          <div><strong>${escapeHtml(app.company)}</strong> — ${escapeHtml(app.role)}</div>
          <div class="activity-time">${escapeHtml(date)} · ${escapeHtml(app.stage || 'applied')}</div>
        </div>
      </div>
    `;
  }).join('');
}

function renderSkillGapsSummary(container, data) {
  const summaryEl = container.querySelector('#skill-gaps-summary-list');
  if (!summaryEl) return;

  const gaps = (data.gaps || []).slice(0, 5);
  if (gaps.length === 0) {
    summaryEl.innerHTML = `
      <div class="empty-state" style="padding:var(--space-6)">
        <p>No skill gaps yet. Run the <a href="#/matcher" style="color:var(--accent-solid)">Resume Matcher</a> to detect missing keywords.</p>
      </div>
    `;
    return;
  }

  summaryEl.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:var(--space-2)">
      ${gaps.map((g, idx) => `
        <a href="#/interview?topic=${encodeURIComponent(g.skill)}" style="display:flex;justify-content:space-between;align-items:center;padding:var(--space-2) var(--space-3);background:rgba(255,255,255,0.02);border:1px solid var(--border-subtle);border-radius:var(--radius-md);color:inherit;text-decoration:none" title="Click to practice ${escapeHtml(g.skill)} in Mock Interview">
          <div style="display:flex;align-items:center;gap:var(--space-2)">
            <span style="font-size:var(--text-xs);color:var(--text-tertiary);font-family:var(--font-mono)">#${idx + 1}</span>
            <span style="font-size:var(--text-sm);font-weight:var(--weight-medium);text-transform:capitalize;color:var(--text-primary)">${escapeHtml(g.skill)}</span>
          </div>
          <span style="font-size:var(--text-xs);color:var(--danger);background:var(--danger-bg);padding:2px 8px;border-radius:var(--radius-full)">
            Missing ${g.times_missing}x
          </span>
        </a>
      `).join('')}
    </div>
  `;
}

function renderLiveJobsSpotlight(container, data) {
  const listEl = container.querySelector('#dashboard-jobs-list');
  if (!listEl) return;
  const jobs = (data.jobs || []).slice(0, 4);

  if (jobs.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;padding:var(--space-4)">
        <p style="margin:0">Explore open roles &amp; internships on the <a href="#/jobs">Jobs &amp; Internships</a> board.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = jobs.map((job, idx) => {
    const score = Number(job.match_score) || 0;
    return `
      <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:var(--space-4);display:flex;flex-direction:column;justify-content:space-between;gap:var(--space-2)">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2)">
            <span style="font-size:11px;font-weight:600;color:var(--accent-hover)">${escapeHtml(job.company)}</span>
            ${score > 0 ? `<span style="font-size:10.5px;font-weight:700;color:var(--success);background:var(--success-bg);padding:1px 7px;border-radius:var(--radius-full)">${score}% fit</span>` : ''}
          </div>
          <div style="font-weight:600;font-size:var(--text-sm);color:var(--text-primary);margin:4px 0">${escapeHtml(job.title)}</div>
          <div style="font-size:11px;color:var(--text-tertiary)">📍 ${escapeHtml(job.location)} · ${escapeHtml(job.job_type === 'internship' ? '🎓 Internship' : job.job_type === 'new_grad' ? '🌱 New Grad' : '💼 Full-Time')}</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm dash-apply-job-btn" data-idx="${idx}" style="width:100%;justify-content:center;font-size:11.5px;margin-top:var(--space-1)">
          🚀 Apply &amp; Track
        </button>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.dash-apply-job-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const job = jobs[Number(btn.dataset.idx)];
      const validUrl = safeHttpUrl(job?.apply_url);
      if (!validUrl) return;
      window.open(validUrl, '_blank', 'noopener,noreferrer');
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
          notes: `Applied via Career OS Dashboard (${job.source}).`,
        });
        btn.textContent = '✅ Tracked';
        showToast(`Applied & tracked ${job.company}!`, 'success');
      } catch (err) {
        showToast(`Opened link; tracking note: ${err.message}`, 'info');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function skeletonCards(n) {
  return Array.from({ length: n }, () =>
    '<div class="glass-card-static dashboard-stat"><div class="skeleton skeleton-card"></div></div>'
  ).join('');
}
