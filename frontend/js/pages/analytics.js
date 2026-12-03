// ─── Career OS: Analytics & Conversion Funnel Page ───
import { getApplicationAnalytics } from '../api.js';
import { escapeHtml } from '../utils/sanitize.js';
import { getPreferences, savePreferences, CURRENCY_META, formatMoney } from '../utils/preferences.js';

export async function renderAnalytics(container) {
  container.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:var(--space-4)">
      <div>
        <h1>Conversion Funnel &amp; Analytics</h1>
        <p>Comprehensive breakdown of your hiring pipeline stages, conversion rates, and velocity</p>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="refresh-analytics-btn">
        🔄 Refresh Metrics
      </button>
    </div>

    <div id="analytics-content">
      <div style="text-align:center;padding:var(--space-8)">
        <div class="spinner" style="margin:0 auto var(--space-4)"></div>
        <p style="color:var(--text-secondary)">Loading pipeline analytics...</p>
      </div>
    </div>
  `;

  const contentEl = container.querySelector('#analytics-content');
  const refreshBtn = container.querySelector('#refresh-analytics-btn');

  refreshBtn.addEventListener('click', () => loadAnalytics());

  async function loadAnalytics() {
    refreshBtn.disabled = true;
    try {
      const data = await getApplicationAnalytics();
      renderDashboardData(data);
    } catch (err) {
      contentEl.innerHTML = `
        <div class="glass-card-static empty-state">
          <div class="empty-state-icon">⚠️</div>
          <h3>Failed to load analytics</h3>
          <p style="color:var(--text-secondary)">${escapeHtml(err.message)}</p>
          <button type="button" class="btn btn-secondary btn-sm" id="retry-analytics-btn" style="margin-top:var(--space-4)">
            Retry
          </button>
        </div>
      `;
      contentEl.querySelector('#retry-analytics-btn')?.addEventListener('click', loadAnalytics);
    } finally {
      refreshBtn.disabled = false;
    }
  }

  function renderDashboardData(data) {
    const total = data.total_applications || 0;
    const active = data.active_applications || 0;
    const metrics = data.metrics || {};
    const funnel = data.funnel || [];
    const stageCounts = data.stage_counts || {};

    if (total === 0) {
      contentEl.innerHTML = `
        <div class="glass-card-static empty-state">
          <div class="empty-state-icon">📈</div>
          <h3>No applications tracked yet</h3>
          <p style="color:var(--text-secondary);max-width:440px;margin:var(--space-2) auto var(--space-4)">
            Add your job applications in the Applications tracker to automatically generate your conversion funnel, drop-off rates, and pipeline velocity metrics.
          </p>
          <a class="btn btn-primary" href="#/applications">Track First Application</a>
        </div>
      `;
      return;
    }

    const offerRate = metrics.overall_offer_rate || 0;
    const interviewRate = metrics.interview_rate || 0;
    const avgDays = metrics.average_active_days || 0;
    const recent7 = metrics.recent_7_days || 0;

    let coachingHeadline = 'Healthy Pipeline Conversion';
    let coachingTip = 'Your pipeline is progressing smoothly across stages. Keep applying and following up consistently.';
    let coachingBadge = 'var(--success)';

    const screeningCount = (funnel[1] && funnel[1].count) || 0;
    const interviewCount = (funnel[2] && funnel[2].count) || 0;
    const offerCount = (funnel[3] && funnel[3].count) || 0;

    if (total >= 3 && screeningCount / total < 0.25) {
      coachingHeadline = '⚠️ High Resume Drop-off at Screening';
      coachingTip = 'Less than 25% of your applications reach screening. Run our Resume Matcher and AI Bullet Optimizer to align your bullets with ATS keywords.';
      coachingBadge = 'var(--warning)';
    } else if (screeningCount >= 2 && interviewCount / screeningCount < 0.3) {
      coachingHeadline = '⚠️ Recruiter Screen Drop-off';
      coachingTip = 'Candidates are dropping off after the initial recruiter screen. Refine your 60-second elevator pitch and behavioral stories.';
      coachingBadge = 'var(--warning)';
    } else if (interviewCount >= 2 && offerCount === 0) {
      coachingHeadline = '🎯 Interview-to-Offer Bottleneck';
      coachingTip = 'You are landing technical interviews! Sharpen system design and live coding practice in our Mock Interview simulator.';
      coachingBadge = 'var(--accent-solid)';
    } else if (offerCount >= 1) {
      coachingHeadline = '🎉 Strong Offer Velocity!';
      coachingTip = 'You have secured offers in this search cycle. Leverage competing offers to negotiate salary and equity packages.';
      coachingBadge = 'var(--success)';
    }

    const stageColors = {
      Applied: 'linear-gradient(90deg, #3b82f6, #60a5fa)',
      Screening: 'linear-gradient(90deg, #8b5cf6, #a78bfa)',
      Interview: 'linear-gradient(90deg, #ec4899, #f472b6)',
      Offer: 'linear-gradient(90deg, #10b981, #34d399)',
    };

    contentEl.innerHTML = `
      <!-- KPI Cards -->
      <div class="analytics-grid">
        <div class="glass-card-static stat-card" style="padding:var(--space-5)">
          <div class="stat-card-label" style="font-size:var(--text-xs);color:var(--text-secondary)">Total Applications</div>
          <div class="stat-card-value" style="font-size:var(--text-3xl);font-weight:700;margin:var(--space-1) 0">${total}</div>
          <div class="stat-card-sub" style="font-size:var(--text-xs);color:var(--text-tertiary)">${active} active in pipeline</div>
        </div>

        <div class="glass-card-static stat-card" style="padding:var(--space-5)">
          <div class="stat-card-label" style="font-size:var(--text-xs);color:var(--text-secondary)">Interview Rate</div>
          <div class="stat-card-value" style="font-size:var(--text-3xl);font-weight:700;margin:var(--space-1) 0;color:#60a5fa">${interviewRate}%</div>
          <div class="stat-card-sub" style="font-size:var(--text-xs);color:var(--text-tertiary)">${interviewCount} reached interview</div>
        </div>

        <div class="glass-card-static stat-card" style="padding:var(--space-5)">
          <div class="stat-card-label" style="font-size:var(--text-xs);color:var(--text-secondary)">Offer Rate</div>
          <div class="stat-card-value" style="font-size:var(--text-3xl);font-weight:700;margin:var(--space-1) 0;color:#4ade80">${offerRate}%</div>
          <div class="stat-card-sub" style="font-size:var(--text-xs);color:var(--text-tertiary)">${offerCount} total offers received</div>
        </div>

        <div class="glass-card-static stat-card" style="padding:var(--space-5)">
          <div class="stat-card-label" style="font-size:var(--text-xs);color:var(--text-secondary)">Pipeline Velocity</div>
          <div class="stat-card-value" style="font-size:var(--text-3xl);font-weight:700;margin:var(--space-1) 0;color:#f59e0b">${avgDays}d</div>
          <div class="stat-card-sub" style="font-size:var(--text-xs);color:var(--text-tertiary)">${recent7} added in last 7 days</div>
        </div>
      </div>

      <!-- Conversion Funnel Section -->
      <div class="grid-2-1" style="margin-bottom:var(--space-6)">
        <!-- Funnel Visualization Card -->
        <div class="glass-card-static" style="padding:var(--space-6)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-5);flex-wrap:wrap;gap:var(--space-2)">
            <h3 style="margin:0">Pipeline Conversion Funnel</h3>
            <span style="font-size:var(--text-xs);color:var(--text-tertiary)">Cumulative stage conversion</span>
          </div>

          <div style="display:flex;flex-direction:column;gap:var(--space-4)">
            ${funnel.map((f, i) => {
              const maxCount = Math.max(1, funnel[0]?.count || total);
              const barWidth = Math.max(12, Math.round((f.count / maxCount) * 100));
              const isFirst = i === 0;
              const dropPct = f.drop_off_pct || 0;

              return `
                <div class="funnel-stage-row">
                  <div class="funnel-stage-meta">
                    <div class="funnel-stage-name">${escapeHtml(f.stage)}</div>
                    <div class="funnel-stage-count">${f.count} applications</div>
                  </div>

                  <div class="funnel-stage-bar-wrap">
                    <div class="funnel-stage-bar" style="width:${barWidth}%;background:${stageColors[f.stage] || 'var(--accent-solid)'}">
                      ${f.count}
                    </div>
                  </div>

                  <div class="funnel-drop-badge" style="${isFirst ? 'background:rgba(255,255,255,0.05);color:var(--text-secondary);border-color:transparent' : ''}">
                    ${isFirst ? '100% Entry' : `-${dropPct}% drop`}
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <!-- Conversion Highlights -->
          <div class="grid-3" style="margin-top:var(--space-6);padding-top:var(--space-4);border-top:1px solid var(--border-subtle);text-align:center">
            <div>
              <div style="font-size:var(--text-xs);color:var(--text-tertiary)">Applied → Screen</div>
              <div style="font-weight:var(--weight-bold);color:#8b5cf6;font-size:var(--text-md);margin-top:2px">
                ${funnel[1]?.conversion_from_prev || 0}%
              </div>
            </div>
            <div>
              <div style="font-size:var(--text-xs);color:var(--text-tertiary)">Screen → Interview</div>
              <div style="font-weight:var(--weight-bold);color:#ec4899;font-size:var(--text-md);margin-top:2px">
                ${funnel[2]?.conversion_from_prev || 0}%
              </div>
            </div>
            <div>
              <div style="font-size:var(--text-xs);color:var(--text-tertiary)">Interview → Offer</div>
              <div style="font-weight:var(--weight-bold);color:#10b981;font-size:var(--text-md);margin-top:2px">
                ${funnel[3]?.conversion_from_prev || 0}%
              </div>
            </div>
          </div>
        </div>

        <!-- Strategy & Bottlenecks Card -->
        <div style="display:flex;flex-direction:column;gap:var(--space-4)">
          <div class="glass-card-static" style="padding:var(--space-5);border-left:4px solid ${coachingBadge}">
            <div style="font-size:var(--text-xs);text-transform:uppercase;letter-spacing:0.5px;color:var(--text-tertiary);margin-bottom:var(--space-1)">
              Pipeline Insight
            </div>
            <h4 style="margin:0 0 var(--space-2);color:var(--text-primary)">
              ${coachingHeadline}
            </h4>
            <p style="font-size:var(--text-sm);color:var(--text-secondary);line-height:var(--leading-relaxed);margin:0">
              ${coachingTip}
            </p>
          </div>

          <div class="glass-card-static" style="padding:var(--space-5);flex:1">
            <h4 style="margin:0 0 var(--space-3)">Current Stage Snapshot</h4>
            <div style="display:flex;flex-direction:column;gap:var(--space-2)">
              ${Object.entries(stageCounts).map(([st, cnt]) => {
                const badgeClass = ['applied', 'screening', 'interview', 'offer', 'rejected', 'withdrawn'].includes(st)
                  ? `badge-${st}`
                  : 'badge-applied';
                return `
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:var(--text-xs);padding:var(--space-2) 0;border-bottom:1px solid rgba(255,255,255,0.03)">
                    <span style="text-transform:capitalize;color:var(--text-secondary)">${escapeHtml(st)}</span>
                    <span class="badge ${badgeClass}">${cnt}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      </div>

      <!-- Additional Insights Grid -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(280px, 1fr));gap:var(--space-6);margin-bottom:var(--space-8)">
        <!-- Top Locations -->
        <div class="glass-card-static" style="padding:var(--space-5)">
          <h4 style="margin:0 0 var(--space-3)">Top Target Locations</h4>
          ${(metrics.top_locations && metrics.top_locations.length > 0) ? `
            <div style="display:flex;flex-direction:column;gap:var(--space-2)">
              ${metrics.top_locations.map(loc => `
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:var(--text-sm)">
                  <span>📍 ${escapeHtml(loc.location)}</span>
                  <span style="color:var(--text-tertiary);font-size:var(--text-xs)">${loc.count} apps</span>
                </div>
              `).join('')}
            </div>
          ` : `
            <p style="color:var(--text-tertiary);font-size:var(--text-sm)">Add locations to applications to see location demographics.</p>
          `}
        </div>

        <!-- Activity Velocity & Reminders -->
        <div class="glass-card-static" style="padding:var(--space-5)">
          <h4 style="margin:0 0 var(--space-3)">Activity, Cadence &amp; Reminders</h4>
          <div style="display:flex;flex-direction:column;gap:var(--space-3);font-size:var(--text-sm)">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span style="color:var(--text-secondary)">Last 7 Days Applications</span>
              <strong>${metrics.recent_7_days || 0}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span style="color:var(--text-secondary)">Last 30 Days Applications</span>
              <strong>${metrics.recent_30_days || 0}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span style="color:var(--text-secondary)">Applications with Stated Salary</span>
              <strong>${metrics.has_salary_count || 0} / ${total}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span style="color:var(--text-secondary)">Pending / Overdue Follow-ups</span>
              <strong style="color:${(metrics.overdue_followups || 0) > 0 ? 'var(--danger)' : 'var(--text-primary)'}">
                ${(metrics.overdue_followups || 0) + (metrics.due_today_followups || 0)}
              </strong>
            </div>
          </div>
        </div>
      </div>

      <!-- Offer Comparison & Compensation Calculator -->
      <div class="glass-card-static" style="padding:var(--space-6);margin-bottom:var(--space-8)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-4);flex-wrap:wrap;gap:var(--space-2)">
          <div>
            <h3 style="margin:0 0 var(--space-1)">💰 Offer Comparison &amp; Total Compensation (TC) Calculator</h3>
            <p style="margin:0;font-size:var(--text-xs);color:var(--text-secondary)">
              Side-by-side breakdown of base salary, equity/ESOP vesting, target bonus, and 4-year trajectory in INR (LPA), USD, GBP, or EUR.
            </p>
          </div>
          <div style="display:flex;gap:var(--space-2);align-items:center;flex-wrap:wrap">
            <select class="input" id="tc-currency-select" aria-label="Compensation currency" style="width:auto;font-size:var(--text-xs);padding:4px 28px 4px 10px">
              ${Object.values(CURRENCY_META).map(c => `<option value="${c.code}">${c.label}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-secondary btn-sm" id="reset-offers-btn">Reset Defaults</button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(280px, 1fr));gap:var(--space-6)">
          <!-- Offer A -->
          <div id="offer-card-a" style="background:var(--bg-input);padding:var(--space-4);border-radius:var(--radius-lg);border:1px solid var(--border-subtle);transition:border-color var(--duration-fast), box-shadow var(--duration-fast)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);gap:var(--space-2)">
              <input class="input" id="off-a-name" value="Offer A (e.g. MNC / GCC)" style="font-weight:600;font-size:var(--text-sm);padding:var(--space-1) var(--space-2);width:65%">
              <span id="off-a-badge" style="font-size:var(--text-xs);color:var(--accent-solid);font-weight:600">Company A</span>
            </div>

            <div class="grid-2" style="font-size:var(--text-xs)">
              <div>
                <label for="off-a-base">Base Salary (<span class="tc-sym">₹</span>)</label>
                <input class="input" id="off-a-base" type="number" min="0" value="1800000" style="padding:var(--space-1) var(--space-2)">
              </div>
              <div>
                <label for="off-a-bonus">Variable / Bonus (%)</label>
                <input class="input" id="off-a-bonus" type="number" min="0" max="500" value="15" style="padding:var(--space-1) var(--space-2)">
              </div>
              <div>
                <label for="off-a-signon">Joining / Sign-on (<span class="tc-sym">₹</span>)</label>
                <input class="input" id="off-a-signon" type="number" min="0" value="200000" style="padding:var(--space-1) var(--space-2)">
              </div>
              <div>
                <label for="off-a-equity">4-Yr Equity / ESOP (<span class="tc-sym">₹</span>)</label>
                <input class="input" id="off-a-equity" type="number" min="0" value="1600000" style="padding:var(--space-1) var(--space-2)">
              </div>
            </div>

            <div style="margin-top:var(--space-4);padding-top:var(--space-3);border-top:1px solid rgba(255,255,255,0.06)">
              <div style="display:flex;justify-content:space-between;font-size:var(--text-xs);margin-bottom:4px;gap:var(--space-2)">
                <span style="color:var(--text-secondary)">Year 1 Total Comp:</span>
                <strong id="off-a-y1" style="font-size:var(--text-sm);color:var(--success)">—</strong>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:var(--text-xs);margin-bottom:4px;gap:var(--space-2)">
                <span style="color:var(--text-secondary)">Annual Ongoing TC:</span>
                <span id="off-a-annual" style="color:var(--text-primary)">—</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:var(--text-xs);gap:var(--space-2)">
                <span style="color:var(--text-secondary)">4-Year Cumulative:</span>
                <strong id="off-a-4yr" style="color:var(--accent-solid)">—</strong>
              </div>
            </div>
          </div>

          <!-- Offer B -->
          <div id="offer-card-b" class="offer-card-winner" style="background:var(--bg-input);padding:var(--space-4);border-radius:var(--radius-lg);border:1px solid var(--border-subtle);transition:border-color var(--duration-fast), box-shadow var(--duration-fast)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);gap:var(--space-2)">
              <input class="input" id="off-b-name" value="Offer B (e.g. Product Startup)" style="font-weight:600;font-size:var(--text-sm);padding:var(--space-1) var(--space-2);width:65%">
              <span id="off-b-badge" style="font-size:var(--text-xs);color:var(--success);font-weight:600">🏆 Higher Y1</span>
            </div>

            <div class="grid-2" style="font-size:var(--text-xs)">
              <div>
                <label for="off-b-base">Base Salary (<span class="tc-sym">₹</span>)</label>
                <input class="input" id="off-b-base" type="number" min="0" value="2200000" style="padding:var(--space-1) var(--space-2)">
              </div>
              <div>
                <label for="off-b-bonus">Variable / Bonus (%)</label>
                <input class="input" id="off-b-bonus" type="number" min="0" max="500" value="10" style="padding:var(--space-1) var(--space-2)">
              </div>
              <div>
                <label for="off-b-signon">Joining / Sign-on (<span class="tc-sym">₹</span>)</label>
                <input class="input" id="off-b-signon" type="number" min="0" value="300000" style="padding:var(--space-1) var(--space-2)">
              </div>
              <div>
                <label for="off-b-equity">4-Yr Equity / ESOP (<span class="tc-sym">₹</span>)</label>
                <input class="input" id="off-b-equity" type="number" min="0" value="1200000" style="padding:var(--space-1) var(--space-2)">
              </div>
            </div>

            <div style="margin-top:var(--space-4);padding-top:var(--space-3);border-top:1px solid rgba(255,255,255,0.06)">
              <div style="display:flex;justify-content:space-between;font-size:var(--text-xs);margin-bottom:4px;gap:var(--space-2)">
                <span style="color:var(--text-secondary)">Year 1 Total Comp:</span>
                <strong id="off-b-y1" style="font-size:var(--text-sm);color:var(--success)">—</strong>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:var(--text-xs);margin-bottom:4px;gap:var(--space-2)">
                <span style="color:var(--text-secondary)">Annual Ongoing TC:</span>
                <span id="off-b-annual" style="color:var(--text-primary)">—</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:var(--text-xs);gap:var(--space-2)">
                <span style="color:var(--text-secondary)">4-Year Cumulative:</span>
                <strong id="off-b-4yr" style="color:var(--accent-solid)">—</strong>
              </div>
            </div>
          </div>
        </div>

        <!-- Delta comparison pill -->
        <div id="offer-delta-pill" style="margin-top:var(--space-4);padding:var(--space-3);background:rgba(52,211,153,0.1);border-radius:var(--radius-md);font-size:var(--text-xs);color:var(--success);text-align:center;font-weight:600">
          Calculating...
        </div>
      </div>
    `;

    setupOfferCalculator(contentEl);
  }

  function setupOfferCalculator(el) {
    const CURRENCY_DEFAULTS = {
      INR: { aBase: '1800000', aBonus: '15', aSign: '200000', aEq: '1600000', bBase: '2200000', bBonus: '10', bSign: '300000', bEq: '1200000' },
      USD: { aBase: '145000', aBonus: '15', aSign: '15000', aEq: '120000', bBase: '160000', bBonus: '10', bSign: '25000', bEq: '80000' },
      GBP: { aBase: '85000', aBonus: '12', aSign: '10000', aEq: '60000', bBase: '95000', bBonus: '10', bSign: '12000', bEq: '40000' },
      EUR: { aBase: '90000', aBonus: '12', aSign: '10000', aEq: '60000', bBase: '100000', bBonus: '10', bSign: '15000', bEq: '50000' },
    };

    const currSelect = el.querySelector('#tc-currency-select');
    let currentCurrency = getPreferences().currency || 'INR';
    if (!CURRENCY_META[currentCurrency]) currentCurrency = 'INR';
    if (currSelect) currSelect.value = currentCurrency;

    const inputs = [
      '#off-a-name', '#off-a-base', '#off-a-bonus', '#off-a-signon', '#off-a-equity',
      '#off-b-name', '#off-b-base', '#off-b-bonus', '#off-b-signon', '#off-b-equity',
    ];

    function numVal(sel) {
      return Math.max(0, Number(el.querySelector(sel)?.value) || 0);
    }

    function applyDefaultsForCurrency(code) {
      const d = CURRENCY_DEFAULTS[code] || CURRENCY_DEFAULTS.INR;
      el.querySelector('#off-a-name').value = code === 'INR' ? 'Offer A (e.g. MNC / GCC)' : 'Offer A (e.g. Enterprise)';
      el.querySelector('#off-a-base').value = d.aBase;
      el.querySelector('#off-a-bonus').value = d.aBonus;
      el.querySelector('#off-a-signon').value = d.aSign;
      el.querySelector('#off-a-equity').value = d.aEq;

      el.querySelector('#off-b-name').value = code === 'INR' ? 'Offer B (e.g. Product Startup)' : 'Offer B (e.g. Growth Startup)';
      el.querySelector('#off-b-base').value = d.bBase;
      el.querySelector('#off-b-bonus').value = d.bBonus;
      el.querySelector('#off-b-signon').value = d.bSign;
      el.querySelector('#off-b-equity').value = d.bEq;
    }

    function recalc() {
      const sym = (CURRENCY_META[currentCurrency] || CURRENCY_META.INR).symbol;
      el.querySelectorAll('.tc-sym').forEach(s => { s.textContent = sym; });

      const aBase = numVal('#off-a-base');
      const aBonus = numVal('#off-a-bonus');
      const aSignon = numVal('#off-a-signon');
      const aEquity = numVal('#off-a-equity');

      const bBase = numVal('#off-b-base');
      const bBonus = numVal('#off-b-bonus');
      const bSignon = numVal('#off-b-signon');
      const bEquity = numVal('#off-b-equity');

      const aAnnualBonus = aBase * (aBonus / 100);
      const aAnnualEquity = aEquity / 4;
      const aY1 = aBase + aAnnualBonus + aSignon + aAnnualEquity;
      const aAnnualOngoing = aBase + aAnnualBonus + aAnnualEquity;
      const a4Yr = (aBase + aAnnualBonus) * 4 + aSignon + aEquity;

      const bAnnualBonus = bBase * (bBonus / 100);
      const bAnnualEquity = bEquity / 4;
      const bY1 = bBase + bAnnualBonus + bSignon + bAnnualEquity;
      const bAnnualOngoing = bBase + bAnnualBonus + bAnnualEquity;
      const b4Yr = (bBase + bAnnualBonus) * 4 + bSignon + bEquity;

      el.querySelector('#off-a-y1').textContent = formatMoney(aY1, currentCurrency);
      el.querySelector('#off-a-annual').textContent = `${formatMoney(aAnnualOngoing, currentCurrency)} / yr`;
      el.querySelector('#off-a-4yr').textContent = formatMoney(a4Yr, currentCurrency);

      el.querySelector('#off-b-y1').textContent = formatMoney(bY1, currentCurrency);
      el.querySelector('#off-b-annual').textContent = `${formatMoney(bAnnualOngoing, currentCurrency)} / yr`;
      el.querySelector('#off-b-4yr').textContent = formatMoney(b4Yr, currentCurrency);

      const deltaPill = el.querySelector('#offer-delta-pill');
      const cardA = el.querySelector('#offer-card-a');
      const cardB = el.querySelector('#offer-card-b');
      const badgeA = el.querySelector('#off-a-badge');
      const badgeB = el.querySelector('#off-b-badge');
      const diffY1 = bY1 - aY1;
      const diff4Yr = b4Yr - a4Yr;
      const aName = el.querySelector('#off-a-name')?.value.trim() || 'Offer A';
      const bName = el.querySelector('#off-b-name')?.value.trim() || 'Offer B';

      cardA?.classList.toggle('offer-card-winner', diffY1 < -100);
      cardB?.classList.toggle('offer-card-winner', diffY1 > 100);
      if (badgeA) {
        badgeA.textContent = diffY1 < -100 ? '🏆 Higher Y1' : 'Company A';
        badgeA.style.color = diffY1 < -100 ? 'var(--success)' : 'var(--accent-solid)';
      }
      if (badgeB) {
        badgeB.textContent = diffY1 > 100 ? '🏆 Higher Y1' : 'Company B';
        badgeB.style.color = diffY1 > 100 ? 'var(--success)' : 'var(--accent-solid)';
      }

      if (Math.abs(diffY1) < 100 && Math.abs(diff4Yr) < 100) {
        deltaPill.textContent = '⚖️ Both offers are virtually identical in Year 1 and 4-Year total compensation.';
      } else if (diffY1 >= 0) {
        const pct = aY1 > 0 ? ((diffY1 / aY1) * 100).toFixed(1) : '0.0';
        const fourYrNote = diff4Yr >= 0
          ? `+${formatMoney(diff4Yr, currentCurrency)} over 4 yrs`
          : `-${formatMoney(Math.abs(diff4Yr), currentCurrency)} over 4 yrs`;
        deltaPill.textContent = `💡 ${bName} delivers +${formatMoney(diffY1, currentCurrency)} (+${pct}%) higher Year 1 TC (${fourYrNote}).`;
      } else {
        const absDiff = Math.abs(diffY1);
        const pct = bY1 > 0 ? ((absDiff / bY1) * 100).toFixed(1) : '0.0';
        const fourYrNote = diff4Yr <= 0
          ? `+${formatMoney(Math.abs(diff4Yr), currentCurrency)} over 4 yrs`
          : `-${formatMoney(diff4Yr, currentCurrency)} over 4 yrs`;
        deltaPill.textContent = `💡 ${aName} delivers +${formatMoney(absDiff, currentCurrency)} (+${pct}%) higher Year 1 TC (${fourYrNote}).`;
      }
    }

    currSelect?.addEventListener('change', (e) => {
      currentCurrency = e.target.value;
      savePreferences({ currency: currentCurrency });
      applyDefaultsForCurrency(currentCurrency);
      recalc();
    });

    inputs.forEach(sel => {
      el.querySelector(sel)?.addEventListener('input', recalc);
    });

    el.querySelector('#reset-offers-btn')?.addEventListener('click', () => {
      applyDefaultsForCurrency(currentCurrency);
      recalc();
    });

    if (currentCurrency !== 'INR') {
      applyDefaultsForCurrency(currentCurrency);
    }
    recalc();
  }

  await loadAnalytics();
}
