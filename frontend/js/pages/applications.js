// ─── Career OS: Applications Page (Kanban) ───
import { listApplications, createApplication, updateApplication, deleteApplication, generateCoverLetter } from '../api.js';
import { navigate } from '../router.js';
import { showToast } from '../components/toast.js';
import { showModal } from '../components/modal.js';
import { escapeHtml, escapeAttr, safeHttpUrl, formatShortDate, copyToClipboard, downloadTextFile } from '../utils/sanitize.js';

const STAGES = ['applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'];

const STAGE_COLORS = {
  applied:   'var(--stage-applied)',
  screening: 'var(--stage-screening)',
  interview: 'var(--stage-interview)',
  offer:     'var(--stage-offer)',
  rejected:  'var(--stage-rejected)',
  withdrawn: 'var(--stage-withdrawn)',
};

export async function renderApplications(container) {
  let apps = [];
  let filterFollowupOnly = false;
  let searchQuery = '';

  const rerender = () => {
    renderBoard(container, apps, { filterFollowupOnly, searchQuery, onStageChange: moveStage });
    updateFollowupBadge(container, apps);
  };

  async function moveStage(appId, targetStage) {
    const app = apps.find(a => a.id === appId);
    if (!app || app.stage === targetStage) return;

    const prevStage = app.stage;
    app.stage = targetStage;
    rerender();

    try {
      const updated = await updateApplication(appId, { stage: targetStage });
      Object.assign(app, updated);
      rerender();
      showToast(`Moved to ${targetStage}`, 'success');
    } catch (err) {
      app.stage = prevStage;
      rerender();
      showToast(err.message, 'error');
    }
  }

  container.innerHTML = `
    <div class="applications-header">
      <div class="page-header" style="margin-bottom:0">
        <h1>Applications</h1>
        <p>Track your job applications, activity timeline, and follow-up deadlines</p>
      </div>
      <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:center">
        <button type="button" class="btn btn-ghost btn-sm" id="export-csv-btn" title="Export applications to CSV">
          📥 Export CSV
        </button>
        <button type="button" class="btn btn-ghost btn-sm" id="clipper-btn" title="1-Click Web Clipper for LinkedIn, Greenhouse, and Indeed">
          📎 Web Clipper
        </button>
        <button type="button" class="btn btn-ghost btn-sm" id="filter-followup-btn">
          🔔 Follow-ups <span id="followup-badge" style="display:none;background:var(--warning);color:#000;font-size:10px;padding:1px 6px;border-radius:10px;font-weight:700">0</span>
        </button>
        <button type="button" class="btn btn-primary" id="add-app-btn">+ New Application</button>
      </div>
    </div>

    <div class="glass-card-static" style="padding:var(--space-3) var(--space-4);margin-bottom:var(--space-5);display:flex;align-items:center;gap:var(--space-3);flex-wrap:wrap">
      <span aria-hidden="true">🔍</span>
      <input class="input" id="apps-search-input" placeholder="Filter by company, role, location, or notes..." style="flex:1;min-width:220px;padding:var(--space-2) var(--space-3);font-size:var(--text-sm)">
      <span id="apps-count-label" style="font-size:var(--text-xs);color:var(--text-tertiary)"></span>
    </div>

    <div class="kanban-board" id="kanban-board">
      ${STAGES.map(stage => `
        <div class="kanban-column" data-stage="${stage}" style="border-top-color:${STAGE_COLORS[stage]}">
          <div class="kanban-column-header">
            <div class="kanban-column-dot" style="background:${STAGE_COLORS[stage]}"></div>
            <span class="kanban-column-title">${stage}</span>
            <span class="kanban-column-count" data-count="${stage}">0</span>
          </div>
          <div class="kanban-drop-zone" data-stage="${stage}">
            <div class="skeleton skeleton-card" style="height:80px"></div>
          </div>
        </div>
      `).join('')}
    </div>
  `;

  container.querySelector('#add-app-btn').addEventListener('click', () => {
    showAddModal(apps, rerender);
  });

  container.querySelector('#clipper-btn')?.addEventListener('click', () => {
    showClipperModal();
  });

  container.querySelector('#export-csv-btn')?.addEventListener('click', () => {
    exportApplicationsCsv(apps);
  });

  container.querySelector('#apps-search-input')?.addEventListener('input', (e) => {
    searchQuery = e.target.value.toLowerCase().trim();
    rerender();
  });

  const filterBtn = container.querySelector('#filter-followup-btn');
  filterBtn?.addEventListener('click', () => {
    filterFollowupOnly = !filterFollowupOnly;
    filterBtn.classList.toggle('btn-secondary', filterFollowupOnly);
    filterBtn.classList.toggle('btn-ghost', !filterFollowupOnly);
    rerender();
  });

  try {
    apps = await listApplications();
    rerender();
    checkWebClipperParams(apps, rerender);
  } catch (err) {
    showToast(err.message, 'error');
    renderBoard(container, [], { filterFollowupOnly: false, searchQuery: '', onStageChange: moveStage });
  }

  setupDragAndDrop(container, moveStage);
}

function updateFollowupBadge(container, apps) {
  const badge = container.querySelector('#followup-badge');
  if (!badge) return;
  const todayStr = new Date().toISOString().split('T')[0];
  const pendingCount = apps.filter(
    a => a.follow_up_date && a.follow_up_date <= todayStr && !['rejected', 'withdrawn'].includes(a.stage)
  ).length;
  if (pendingCount > 0) {
    badge.textContent = pendingCount;
    badge.style.display = 'inline-block';
  } else {
    badge.style.display = 'none';
  }
}

function checkWebClipperParams(apps, rerender) {
  const raw = window.location.hash || window.location.search;
  if (!raw.includes('clip_title') && !raw.includes('clip_url')) return;

  const urlParams = new URLSearchParams(raw.split('?')[1] || '');
  const clipTitle = urlParams.get('clip_title') || '';
  const clipUrl = urlParams.get('clip_url') || '';
  const clipNotes = urlParams.get('clip_notes') || '';

  if (clipTitle || clipUrl) {
    let company = '';
    let role = clipTitle;
    if (clipTitle.includes(' at ')) {
      const parts = clipTitle.split(' at ');
      role = parts[0].trim();
      company = parts[1].split('|')[0].split('-')[0].trim();
    } else if (clipTitle.includes(' - ')) {
      const parts = clipTitle.split(' - ');
      role = parts[0].trim();
      company = parts[1].split('|')[0].trim();
    }

    showAddModal(apps, rerender, {
      company,
      role,
      url: safeHttpUrl(clipUrl) || '',
      notes: clipNotes ? `Clipped description:\n${clipNotes}` : '',
    });
  }
}

function renderBoard(container, apps, { filterFollowupOnly = false, searchQuery = '', onStageChange } = {}) {
  const todayStr = new Date().toISOString().split('T')[0];

  const matchingApps = apps.filter(a => {
    if (filterFollowupOnly && !a.follow_up_date) return false;
    if (!searchQuery) return true;
    const haystack = [a.company, a.role, a.location, a.notes].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(searchQuery);
  });

  const countLabel = container.querySelector('#apps-count-label');
  if (countLabel) {
    countLabel.textContent = `${matchingApps.length} of ${apps.length} applications`;
  }

  STAGES.forEach(stage => {
    const zone = container.querySelector(`.kanban-drop-zone[data-stage="${stage}"]`);
    const countEl = container.querySelector(`[data-count="${stage}"]`);
    if (!zone || !countEl) return;

    const stageApps = matchingApps.filter(a => a.stage === stage);
    countEl.textContent = stageApps.length;

    if (stageApps.length === 0) {
      zone.innerHTML = `
        <div style="padding:var(--space-4);text-align:center;color:var(--text-tertiary);font-size:var(--text-xs)">
          ${filterFollowupOnly ? 'No follow-ups due' : searchQuery ? 'No matches' : 'No applications'}
        </div>
      `;
      return;
    }

    zone.innerHTML = stageApps.map(app => {
      const date = formatShortDate(app.created_at);
      const validUrl = safeHttpUrl(app.url);

      let followupBadge = '';
      if (app.follow_up_date) {
        if (app.follow_up_date < todayStr) {
          followupBadge = `<span style="font-size:10.5px;background:rgba(239,68,68,0.15);color:var(--danger);padding:2px 6px;border-radius:var(--radius-sm);font-weight:600;display:inline-flex;align-items:center;gap:3px">⚠️ Overdue (${escapeHtml(app.follow_up_date)})</span>`;
        } else if (app.follow_up_date === todayStr) {
          followupBadge = `<span style="font-size:10.5px;background:rgba(245,158,11,0.15);color:var(--warning);padding:2px 6px;border-radius:var(--radius-sm);font-weight:600;display:inline-flex;align-items:center;gap:3px">🔔 Due Today</span>`;
        } else {
          followupBadge = `<span style="font-size:10.5px;background:rgba(59,130,246,0.12);color:var(--info);padding:2px 6px;border-radius:var(--radius-sm);display:inline-flex;align-items:center;gap:3px">📅 Follow-up: ${escapeHtml(app.follow_up_date)}</span>`;
        }
      }

      const timelineCount = Array.isArray(app.timeline) ? app.timeline.length : 0;

      return `
        <div class="glass-card kanban-card slide-up" draggable="true" data-id="${escapeAttr(app.id)}">
          <div class="kanban-card-company">${escapeHtml(app.company)}</div>
          <div class="kanban-card-role">${escapeHtml(app.role)}</div>

          ${followupBadge ? `<div style="margin:var(--space-1) 0 var(--space-2)">${followupBadge}</div>` : ''}

          ${(app.location || app.salary || validUrl || timelineCount > 0) ? `
            <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;margin:var(--space-2) 0">
              ${app.location ? `<span style="font-size:11px;background:rgba(255,255,255,0.05);padding:1px 6px;border-radius:var(--radius-sm);color:var(--text-secondary)">📍 ${escapeHtml(app.location)}</span>` : ''}
              ${app.salary ? `<span style="font-size:11px;background:rgba(52,211,153,0.1);padding:1px 6px;border-radius:var(--radius-sm);color:var(--success)">💰 ${escapeHtml(app.salary)}</span>` : ''}
              ${timelineCount > 0 ? `<span style="font-size:11px;background:rgba(168,85,247,0.1);padding:1px 6px;border-radius:var(--radius-sm);color:var(--accent-solid)">⏱️ ${timelineCount} activities</span>` : ''}
              ${validUrl ? `<a href="${escapeAttr(validUrl)}" target="_blank" rel="noopener noreferrer" class="app-posting-link" style="font-size:11px;color:var(--accent-solid);text-decoration:none">🔗 Posting</a>` : ''}
            </div>
          ` : ''}

          <div class="kanban-card-meta">
            <span>${escapeHtml(date)}</span>
            <div class="kanban-card-actions">
              <select class="input stage-quick-select" data-id="${escapeAttr(app.id)}" aria-label="Change application stage"
                style="font-size:10.5px;padding:2px 22px 2px 6px;min-height:24px;width:auto;background-position:right 6px center">
                ${STAGES.map(s => `<option value="${s}" ${s === app.stage ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
              <button type="button" class="btn-ghost btn-icon btn-sm mock-app-btn" data-id="${escapeAttr(app.id)}" title="Practice Mock Interview for this Role">🎤</button>
              <button type="button" class="btn-ghost btn-icon btn-sm cl-app-btn" data-id="${escapeAttr(app.id)}" title="Generate AI Cover Letter">📜</button>
              <button type="button" class="btn-ghost btn-icon btn-sm edit-app-btn" data-id="${escapeAttr(app.id)}" title="Edit / Activity Timeline">✏️</button>
              <button type="button" class="btn-ghost btn-icon btn-sm delete-app-btn" data-id="${escapeAttr(app.id)}" title="Delete">🗑️</button>
            </div>
          </div>
          ${app.notes ? `<div style="margin-top:var(--space-2);font-size:var(--text-xs);color:var(--text-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(app.notes)}</div>` : ''}
        </div>
      `;
    }).join('');

    zone.querySelectorAll('.app-posting-link').forEach(link => {
      link.addEventListener('click', (e) => e.stopPropagation());
    });

    zone.querySelectorAll('.stage-quick-select').forEach(sel => {
      sel.addEventListener('click', (e) => e.stopPropagation());
      sel.addEventListener('change', (e) => {
        e.stopPropagation();
        if (onStageChange) onStageChange(sel.dataset.id, sel.value);
      });
    });

    zone.querySelectorAll('.mock-app-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = apps.find(a => a.id === btn.dataset.id);
        if (app) {
          navigate(`/interview?topic=${encodeURIComponent(`${app.role} at ${app.company}`)}`);
        }
      });
    });

    zone.querySelectorAll('.cl-app-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = apps.find(a => a.id === btn.dataset.id);
        if (app) showCoverLetterModalForApp(app);
      });
    });

    zone.querySelectorAll('.edit-app-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = apps.find(a => a.id === btn.dataset.id);
        if (app) showEditModal(apps, app, () => {
          renderBoard(container, apps, { filterFollowupOnly, searchQuery, onStageChange });
          updateFollowupBadge(container, apps);
        });
      });
    });

    zone.querySelectorAll('.delete-app-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = apps.find(a => a.id === btn.dataset.id);
        if (app) showDeleteModal(apps, app, () => {
          renderBoard(container, apps, { filterFollowupOnly, searchQuery, onStageChange });
          updateFollowupBadge(container, apps);
        });
      });
    });
  });
}

function setupDragAndDrop(container, onMoveStage) {
  const board = container.querySelector('#kanban-board');

  board.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.kanban-card');
    if (!card) return;
    card.classList.add('dragging');
    e.dataTransfer.setData('text/plain', card.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
  });

  board.addEventListener('dragend', (e) => {
    const card = e.target.closest('.kanban-card');
    if (card) card.classList.remove('dragging');
    board.querySelectorAll('.kanban-drop-zone').forEach(z => z.classList.remove('drag-over'));
  });

  board.querySelectorAll('.kanban-drop-zone').forEach(zone => {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      zone.classList.add('drag-over');
    });

    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget)) {
        zone.classList.remove('drag-over');
      }
    });

    zone.addEventListener('drop', async (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const appId = e.dataTransfer.getData('text/plain');
      const targetStage = zone.dataset.stage;
      await onMoveStage(appId, targetStage);
    });
  });
}

function showAddModal(apps, onUpdated, prefill = {}) {
  const modal = showModal({
    title: 'New Application',
    bodyHTML: `
      <div class="input-group">
        <label for="app-company">Company *</label>
        <input class="input" id="app-company" placeholder="Google, Meta, Startup XYZ..." value="${escapeAttr(prefill.company || '')}" required>
      </div>
      <div class="input-group">
        <label for="app-role">Role *</label>
        <input class="input" id="app-role" placeholder="Software Engineer, Data Analyst..." value="${escapeAttr(prefill.role || '')}" required>
      </div>
      <div class="grid-2">
        <div class="input-group">
          <label for="app-location">Location</label>
          <input class="input" id="app-location" placeholder="Remote, NYC, London..." value="${escapeAttr(prefill.location || '')}">
        </div>
        <div class="input-group">
          <label for="app-salary">Salary / Comp</label>
          <input class="input" id="app-salary" placeholder="$130k - $160k, £80k..." value="${escapeAttr(prefill.salary || '')}">
        </div>
      </div>
      <div class="input-group">
        <label for="app-url">Job URL</label>
        <input type="url" class="input" id="app-url" placeholder="https://careers.company.com/job/123" value="${escapeAttr(prefill.url || '')}">
      </div>
      <div class="grid-2">
        <div class="input-group">
          <label for="app-stage">Stage</label>
          <select class="input" id="app-stage">
            ${STAGES.map(s => `<option value="${s}" ${s === (prefill.stage || 'applied') ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <div class="input-group">
          <label for="app-followup">Follow-Up Reminder</label>
          <input type="date" class="input" id="app-followup" value="${escapeAttr(prefill.follow_up_date || '')}">
        </div>
      </div>
      <div class="input-group">
        <label for="app-deadline">Application Deadline</label>
        <input type="date" class="input" id="app-deadline" value="${escapeAttr(prefill.deadline || '')}">
      </div>
      <div class="input-group">
        <label for="app-notes">Notes</label>
        <textarea class="input" id="app-notes" rows="3" placeholder="Any notes...">${escapeHtml(prefill.notes || '')}</textarea>
      </div>
    `,
    confirmText: 'Add Application',
    onConfirm: async (close) => {
      const company = modal.body.querySelector('#app-company').value.trim();
      const role = modal.body.querySelector('#app-role').value.trim();
      const rawUrl = modal.body.querySelector('#app-url').value.trim();

      if (!company || !role) {
        showToast('Company and Role are required', 'warning');
        return;
      }
      if (rawUrl && !safeHttpUrl(rawUrl)) {
        showToast('Job URL must start with http:// or https://', 'warning');
        return;
      }

      try {
        const newApp = await createApplication({
          company,
          role,
          location: modal.body.querySelector('#app-location').value.trim() || null,
          salary: modal.body.querySelector('#app-salary').value.trim() || null,
          url: rawUrl || null,
          stage: modal.body.querySelector('#app-stage').value,
          follow_up_date: modal.body.querySelector('#app-followup').value || null,
          deadline: modal.body.querySelector('#app-deadline').value || null,
          notes: modal.body.querySelector('#app-notes').value.trim() || null,
        });
        apps.unshift(newApp);
        onUpdated();
        showToast(`Added ${company} — ${role}`, 'success');
        close();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

function showEditModal(apps, app, onUpdated) {
  const timeline = Array.isArray(app.timeline) ? [...app.timeline] : [];

  function renderTimelineListHTML() {
    if (timeline.length === 0) {
      return '<div style="font-size:var(--text-xs);color:var(--text-tertiary);padding:var(--space-2) 0">No interactions logged yet.</div>';
    }
    return timeline.map((item, idx) => `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:var(--space-2);padding:var(--space-2);background:var(--bg-input);border-radius:var(--radius-sm);font-size:var(--text-xs);margin-bottom:var(--space-2);border-left:3px solid var(--accent-solid)">
        <div style="flex:1">
          <span style="font-weight:600;color:var(--text-primary)">${escapeHtml(item.type || 'Activity')}:</span>
          <span style="color:var(--text-secondary);margin-left:4px">${escapeHtml(item.content || '')}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          <span style="color:var(--text-tertiary);font-size:10px">${escapeHtml(item.date || '')}</span>
          <button type="button" class="btn-ghost btn-sm remove-tl-btn" data-idx="${idx}" aria-label="Remove entry" style="padding:0 4px;min-height:20px;font-size:10px">✕</button>
        </div>
      </div>
    `).join('');
  }

  const modal = showModal({
    title: `Edit ${app.company} — ${app.role}`,
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-4);min-width:280px;max-width:680px">
        <div class="grid-2">
          <div class="input-group">
            <label for="edit-company">Company *</label>
            <input class="input" id="edit-company" value="${escapeAttr(app.company)}" required>
          </div>
          <div class="input-group">
            <label for="edit-role">Role *</label>
            <input class="input" id="edit-role" value="${escapeAttr(app.role)}" required>
          </div>
        </div>

        <div class="grid-2">
          <div class="input-group">
            <label for="edit-location">Location</label>
            <input class="input" id="edit-location" value="${escapeAttr(app.location || '')}" placeholder="Remote, NYC...">
          </div>
          <div class="input-group">
            <label for="edit-salary">Salary / Comp</label>
            <input class="input" id="edit-salary" value="${escapeAttr(app.salary || '')}" placeholder="$140k...">
          </div>
        </div>

        <div class="input-group">
          <label for="edit-url">Job URL</label>
          <input type="url" class="input" id="edit-url" value="${escapeAttr(app.url || '')}" placeholder="https://...">
        </div>

        <div class="grid-3">
          <div class="input-group">
            <label for="edit-stage">Stage</label>
            <select class="input" id="edit-stage">
              ${STAGES.map(s => `<option value="${s}" ${s === app.stage ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
          <div class="input-group">
            <label for="edit-followup">Follow-Up Date</label>
            <input type="date" class="input" id="edit-followup" value="${escapeAttr(app.follow_up_date || '')}">
          </div>
          <div class="input-group">
            <label for="edit-deadline">Deadline</label>
            <input type="date" class="input" id="edit-deadline" value="${escapeAttr(app.deadline || '')}">
          </div>
        </div>

        <div class="input-group">
          <label for="edit-notes">Notes</label>
          <textarea class="input" id="edit-notes" rows="2">${escapeHtml(app.notes || '')}</textarea>
        </div>

        <!-- Activity Timeline -->
        <div style="border-top:1px solid var(--border-subtle);padding-top:var(--space-4)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-2);flex-wrap:wrap;gap:var(--space-2)">
            <label style="font-size:var(--text-xs);font-weight:var(--weight-semibold);color:var(--text-primary)">
              ⏱️ Activity Timeline &amp; Interaction Log
            </label>
            <button type="button" class="btn btn-ghost btn-sm" id="modal-cl-btn" style="font-size:var(--text-xs)">
              📜 Generate Cover Letter
            </button>
          </div>

          <div id="timeline-list-container" style="max-height:160px;overflow-y:auto;margin-bottom:var(--space-3)">
            ${renderTimelineListHTML()}
          </div>

          <div style="display:flex;gap:var(--space-2);background:var(--bg-input);padding:var(--space-2);border-radius:var(--radius-md);flex-wrap:wrap">
            <select class="input" id="timeline-type" style="width:145px;font-size:var(--text-xs);padding:var(--space-1) var(--space-2)">
              <option value="📞 Recruiter Call">📞 Recruiter Call</option>
              <option value="💻 Tech Screen">💻 Tech Screen</option>
              <option value="🤝 Final Round">🤝 Final Round</option>
              <option value="📧 Email Follow-up">📧 Email Follow-up</option>
              <option value="📝 Note">📝 Note</option>
            </select>
            <input class="input" id="timeline-content" placeholder="e.g. Cleared round 1, system design scheduled..." style="flex:1;min-width:160px;font-size:var(--text-xs);padding:var(--space-1) var(--space-2)">
            <button type="button" class="btn btn-secondary btn-sm" id="timeline-add-btn" style="font-size:var(--text-xs);flex-shrink:0">
              Log
            </button>
          </div>
        </div>
      </div>
    `,
    confirmText: 'Save Changes',
    onConfirm: async (close) => {
      const company = modal.body.querySelector('#edit-company').value.trim();
      const role = modal.body.querySelector('#edit-role').value.trim();
      const rawUrl = modal.body.querySelector('#edit-url').value.trim();

      if (!company || !role) {
        showToast('Company and Role are required', 'warning');
        return;
      }
      if (rawUrl && !safeHttpUrl(rawUrl)) {
        showToast('Job URL must start with http:// or https://', 'warning');
        return;
      }

      try {
        const updates = {
          company,
          role,
          location: modal.body.querySelector('#edit-location').value.trim() || null,
          salary: modal.body.querySelector('#edit-salary').value.trim() || null,
          url: rawUrl || null,
          stage: modal.body.querySelector('#edit-stage').value,
          follow_up_date: modal.body.querySelector('#edit-followup').value || null,
          deadline: modal.body.querySelector('#edit-deadline').value || null,
          notes: modal.body.querySelector('#edit-notes').value.trim() || null,
          timeline,
        };
        const updated = await updateApplication(app.id, updates);
        Object.assign(app, updated);
        onUpdated();
        showToast('Application updated', 'success');
        close();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });

  const modalEl = modal.body;
  const addTimelineBtn = modalEl.querySelector('#timeline-add-btn');
  const timelineContentInput = modalEl.querySelector('#timeline-content');
  const timelineTypeSelect = modalEl.querySelector('#timeline-type');
  const timelineListEl = modalEl.querySelector('#timeline-list-container');
  const modalClBtn = modalEl.querySelector('#modal-cl-btn');

  function refreshTimeline() {
    timelineListEl.innerHTML = renderTimelineListHTML();
    timelineListEl.querySelectorAll('.remove-tl-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        if (!Number.isNaN(idx)) {
          timeline.splice(idx, 1);
          refreshTimeline();
        }
      });
    });
  }

  refreshTimeline();

  addTimelineBtn?.addEventListener('click', () => {
    const text = timelineContentInput.value.trim();
    if (!text) return;
    const type = timelineTypeSelect.value;
    const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    timeline.unshift({ type, content: text, date });
    timelineContentInput.value = '';
    refreshTimeline();
    showToast('Activity logged — click Save Changes to persist', 'info');
  });

  modalClBtn?.addEventListener('click', () => {
    showCoverLetterModalForApp(app);
  });
}

function showCoverLetterModalForApp(app) {
  const modal = showModal({
    title: `📜 AI Cover Letter — ${app.company}`,
    confirmText: 'Done',
    cancelText: 'Close',
    onConfirm: (close) => close(),
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-3);min-width:280px;max-width:700px">
        <p style="font-size:var(--text-xs);color:var(--text-secondary);margin:0">
          Generating targeted cover letter for <strong>${escapeHtml(app.role)}</strong> at <strong>${escapeHtml(app.company)}</strong>.
        </p>

        <div style="display:flex;gap:var(--space-2);align-items:center;flex-wrap:wrap">
          <label for="app-cl-tone" style="font-size:var(--text-xs);color:var(--text-secondary)">Tone:</label>
          <select class="input" id="app-cl-tone" style="font-size:var(--text-xs);padding:var(--space-1) var(--space-2);flex:1;min-width:160px">
            <option value="confident" selected>Confident &amp; Results-Driven</option>
            <option value="enthusiastic">Enthusiastic &amp; Culturally Aligned</option>
            <option value="executive">Executive &amp; Strategic</option>
            <option value="technical">Technical &amp; Architectural</option>
            <option value="concise">Direct &amp; Concise</option>
          </select>
          <button type="button" class="btn btn-primary btn-sm" id="app-cl-generate-btn" style="font-size:var(--text-xs)">
            ⚡ Generate
          </button>
        </div>

        <div id="app-cl-loading" style="display:none;text-align:center;padding:var(--space-4)">
          <div class="spinner" style="margin:0 auto var(--space-2)"></div>
          <div style="font-size:var(--text-xs);color:var(--text-secondary)">Drafting letter with Groq AI...</div>
        </div>

        <div id="app-cl-result" style="display:none;flex-direction:column;gap:var(--space-2)">
          <div style="display:flex;justify-content:flex-end;gap:var(--space-2)">
            <button type="button" class="btn btn-ghost btn-sm" id="app-cl-copy-btn" style="font-size:var(--text-xs)">📋 Copy</button>
            <button type="button" class="btn btn-ghost btn-sm" id="app-cl-download-btn" style="font-size:var(--text-xs)">📥 Download</button>
          </div>
          <textarea class="input" id="app-cl-textarea" rows="11" style="font-size:var(--text-xs);line-height:var(--leading-relaxed)"></textarea>
        </div>
      </div>
    `,
  });

  const bodyEl = modal.body;
  const genBtn = bodyEl.querySelector('#app-cl-generate-btn');
  const loadEl = bodyEl.querySelector('#app-cl-loading');
  const resEl = bodyEl.querySelector('#app-cl-result');
  const txtEl = bodyEl.querySelector('#app-cl-textarea');
  const toneSelect = bodyEl.querySelector('#app-cl-tone');
  const copyBtn = bodyEl.querySelector('#app-cl-copy-btn');
  const downBtn = bodyEl.querySelector('#app-cl-download-btn');

  genBtn?.addEventListener('click', async () => {
    genBtn.disabled = true;
    loadEl.style.display = 'block';
    resEl.style.display = 'none';

    try {
      const res = await generateCoverLetter({
        company: app.company,
        role: app.role,
        tone: toneSelect.value,
        jdText: app.notes || '',
      });
      txtEl.value = res.cover_letter || '';
      resEl.style.display = 'flex';
      showToast('Cover letter ready!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      genBtn.disabled = false;
      loadEl.style.display = 'none';
    }
  });

  copyBtn?.addEventListener('click', async () => {
    const text = txtEl.value.trim();
    if (!text) return;
    await copyToClipboard(text);
    showToast('Copied to clipboard!', 'success');
  });

  downBtn?.addEventListener('click', () => {
    const text = txtEl.value.trim();
    if (!text) return;
    const slug = (app.company || 'company').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`cover-letter-${slug}.txt`, text);
  });
}

function showClipperModal() {
  const origin = window.location.origin || 'https://career-os-two-woad.vercel.app';
  const appBase = origin.includes('localhost') && window.location.protocol === 'https:'
    ? 'https://career-os-two-woad.vercel.app'
    : origin;
  const bookmarkletCode = `javascript:(function(){var t=document.title,u=window.location.href,s=window.getSelection()?window.getSelection().toString():'';window.open('${appBase}/#/applications?clip_title='+encodeURIComponent(t)+'&clip_url='+encodeURIComponent(u)+'&clip_notes='+encodeURIComponent(s),'_blank');})();`;

  const modal = showModal({
    title: '📎 1-Click Web Clipper Bookmarklet',
    confirmText: 'Done',
    hideCancel: true,
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-4);min-width:280px;max-width:560px">
        <p style="font-size:var(--text-sm);color:var(--text-secondary);margin:0;line-height:var(--leading-relaxed)">
          Clip any job posting from LinkedIn, Greenhouse, Lever, or Indeed directly into your Career OS Kanban board with 1 click.
        </p>

        <div style="background:var(--bg-input);padding:var(--space-4);border-radius:var(--radius-lg);border:1px dashed var(--accent-solid);text-align:center">
          <div style="font-size:var(--text-xs);color:var(--text-tertiary);margin-bottom:var(--space-2)">
            Drag this button to your Bookmarks Toolbar:
          </div>
          <a class="btn btn-primary" id="clipper-bookmarklet-link" href="${escapeAttr(bookmarkletCode)}" style="display:inline-flex;align-items:center;gap:var(--space-2);cursor:grab">
            📌 + Save to Career OS
          </a>
        </div>

        <div style="font-size:var(--text-xs);color:var(--text-secondary);line-height:var(--leading-relaxed)">
          <strong>How to use:</strong>
          <ol style="padding-left:var(--space-4);margin-top:var(--space-2);display:flex;flex-direction:column;gap:var(--space-1)">
            <li>Drag the button above to your browser's bookmarks bar.</li>
            <li>When viewing any job posting online, click <strong>"+ Save to Career OS"</strong> in your bookmarks.</li>
            <li>Career OS will automatically open with the company, role title, and posting URL pre-filled!</li>
          </ol>
        </div>
      </div>
    `,
  });

  modal.body.querySelector('#clipper-bookmarklet-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    showToast('Drag this button onto your browser bookmarks bar!', 'info');
  });
}

function showDeleteModal(apps, app, onUpdated) {
  showModal({
    title: 'Delete Application',
    bodyHTML: `<p>Are you sure you want to delete <strong>${escapeHtml(app.company)} — ${escapeHtml(app.role)}</strong>? This cannot be undone.</p>`,
    confirmText: 'Delete',
    danger: true,
    onConfirm: async (close) => {
      try {
        await deleteApplication(app.id);
        const idx = apps.findIndex(a => a.id === app.id);
        if (idx > -1) apps.splice(idx, 1);
        onUpdated();
        showToast('Application deleted', 'success');
        close();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

function exportApplicationsCsv(apps) {
  if (!apps || apps.length === 0) {
    showToast('No applications to export yet.', 'info');
    return;
  }
  const cols = ['company', 'role', 'stage', 'location', 'salary', 'deadline', 'follow_up_date', 'url', 'notes', 'created_at'];
  const csvEscape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = [
    cols.join(','),
    ...apps.map(a => cols.map(c => csvEscape(a[c])).join(',')),
  ];
  const dateStr = new Date().toISOString().split('T')[0];
  downloadTextFile(`career-os-applications-${dateStr}.csv`, lines.join('\n'), 'text/csv;charset=utf-8;');
  showToast('Applications exported as CSV!', 'success');
}
