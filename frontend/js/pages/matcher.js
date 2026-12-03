// ─── Career OS: Matcher Page ───
import {
  uploadResume,
  uploadResumeText,
  submitJD,
  scrapeJD,
  optimizeResumeBullets,
  runMatch,
  generateCoverLetter,
  listResumes,
  listJDs,
  listMatches,
  deepFitCritique,
  buildATSResume,
  createApplication,
} from '../api.js';
import { showToast } from '../components/toast.js';
import { showModal } from '../components/modal.js';
import { escapeHtml, escapeAttr, safeHttpUrl, formatShortDate, copyToClipboard, downloadTextFile } from '../utils/sanitize.js';

export async function renderMatcher(container) {
  let resumeId = null;
  let jdId = null;
  let resumeReady = false;
  let jdReady = false;
  let scrapedMeta = { title: '', url: '' };

  container.innerHTML = `
    <div class="page-header">
      <h1>Resume Matcher</h1>
      <p>See how well your resume matches a job description and optimize bullet points with AI</p>
    </div>

    <div class="stepper" id="matcher-stepper">
      <div class="stepper-step active" id="step-resume">
        <span class="stepper-num">1</span>
        <div>
          <div style="font-weight:600;color:var(--text-primary)">Upload Resume</div>
          <div style="font-size:11px">PDF, pasted text, or saved</div>
        </div>
      </div>
      <div class="stepper-step" id="step-jd">
        <span class="stepper-num">2</span>
        <div>
          <div style="font-weight:600;color:var(--text-primary)">Add Job Description</div>
          <div style="font-size:11px">Paste, URL scrape, or saved</div>
        </div>
      </div>
      <div class="stepper-step" id="step-match">
        <span class="stepper-num">3</span>
        <div>
          <div style="font-weight:600;color:var(--text-primary)">Analyze &amp; Optimize</div>
          <div style="font-size:11px">Score, bullets, cover letter &amp; ATS</div>
        </div>
      </div>
    </div>

    <div class="matcher-panels">
      <!-- Resume Panel -->
      <div class="glass-card-static matcher-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);margin-bottom:var(--space-3);flex-wrap:wrap">
          <h3 style="margin:0">📄 Your Resume</h3>
          <select class="input" id="saved-resumes-select" style="display:none;font-size:var(--text-xs);padding:4px 28px 4px 8px;width:auto;max-width:210px" aria-label="Load saved resume">
            <option value="">Load saved resume...</option>
          </select>
        </div>

        <div class="matcher-upload-area" id="resume-upload-area">
          <div class="matcher-upload-icon">📤</div>
          <div><strong>Drop your PDF here</strong> or click to browse</div>
          <div style="font-size:var(--text-xs);color:var(--text-tertiary);margin-top:var(--space-2)">PDF files up to 5 MB</div>
          <input type="file" id="resume-file-input" accept=".pdf" style="display:none">
        </div>

        <div style="text-align:center;color:var(--text-tertiary);margin:var(--space-4) 0;font-size:var(--text-sm)">
          — or paste your resume text —
        </div>

        <textarea class="input" id="resume-text" rows="6"
          placeholder="Paste your resume text here..."></textarea>
        <button type="button" class="btn btn-secondary btn-sm" id="resume-text-btn" style="margin-top:var(--space-3)">
          Upload Text
        </button>
      </div>

      <!-- JD Panel with Tabs -->
      <div class="glass-card-static matcher-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);flex-wrap:wrap;gap:var(--space-2)">
          <h3 style="margin:0">📝 Job Description</h3>
          <div style="display:flex;gap:var(--space-2);align-items:center;flex-wrap:wrap">
            <select class="input" id="saved-jds-select" style="display:none;font-size:var(--text-xs);padding:4px 28px 4px 8px;width:auto;max-width:190px" aria-label="Load saved job description">
              <option value="">Load saved JD...</option>
            </select>
            <div style="display:flex;gap:4px;background:var(--bg-input);padding:3px;border-radius:var(--radius-md);border:1px solid var(--border-subtle)">
              <button class="btn btn-ghost btn-sm" id="jd-tab-paste" type="button" style="padding:2px 10px;font-size:var(--text-xs);background:var(--accent-glow);color:var(--accent-solid)">Paste</button>
              <button class="btn btn-ghost btn-sm" id="jd-tab-url" type="button" style="padding:2px 10px;font-size:var(--text-xs)">🔗 Import URL</button>
            </div>
          </div>
        </div>

        <!-- Paste section -->
        <div id="jd-paste-section">
          <textarea class="input" id="jd-text" rows="11"
            placeholder="Paste the job description here...&#10;&#10;Include the full posting — requirements, responsibilities, qualifications..."></textarea>
          <button type="button" class="btn btn-secondary btn-sm" id="jd-submit-btn" style="margin-top:var(--space-3)">
            Submit JD
          </button>
        </div>

        <!-- URL Scraper section -->
        <div id="jd-url-section" style="display:none">
          <p style="font-size:var(--text-xs);color:var(--text-secondary);margin-bottom:var(--space-3);line-height:var(--leading-relaxed)">
            Directly ingest public job postings from Greenhouse, Lever, Ashby, Workday, or company careers pages.
          </p>
          <div class="input-group">
            <input class="input" id="jd-url-input" type="url" placeholder="https://boards.greenhouse.io/company/jobs/12345" />
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="jd-scrape-btn" style="margin-top:var(--space-3)">
            ⚡ Fetch &amp; Scrape Job
          </button>
          <div id="jd-scrape-status" style="margin-top:var(--space-3);display:none;font-size:var(--text-xs);padding:var(--space-3);background:var(--bg-input);border-radius:var(--radius-md);border-left:3px solid var(--accent-solid)">
          </div>
        </div>
      </div>
    </div>

    <div style="text-align:center;margin-bottom:var(--space-6)">
      <button type="button" class="btn btn-primary btn-lg" id="run-match-btn" disabled>
        🎯 Run Match Analysis
      </button>
      <p id="match-status" style="font-size:var(--text-sm);color:var(--text-tertiary);margin-top:var(--space-2)">
        Upload a resume and paste or scrape a JD to get started
      </p>
    </div>

    <div id="match-result"></div>

    <div id="match-history-section" style="margin-top:var(--space-8);display:none"></div>
  `;

  const uploadArea = container.querySelector('#resume-upload-area');
  const fileInput = container.querySelector('#resume-file-input');
  const matchBtn = container.querySelector('#run-match-btn');
  const statusEl = container.querySelector('#match-status');
  const resumeTextEl = container.querySelector('#resume-text');
  const jdTextEl = container.querySelector('#jd-text');
  const savedResumesSel = container.querySelector('#saved-resumes-select');
  const savedJdsSel = container.querySelector('#saved-jds-select');

  // Populate saved resumes, JDs, & match history non-blockingly
  let savedResumes = [];
  let savedJds = [];
  const urlQuery = (window.location.hash || '').split('?')[1] || '';
  const queryParams = new URLSearchParams(urlQuery);
  const prefillJdId = queryParams.get('jd_id');

  Promise.allSettled([listResumes(), listJDs(), listMatches()]).then(([resRes, jdRes, matchHistRes]) => {
    if (resRes.status === 'fulfilled' && Array.isArray(resRes.value) && resRes.value.length > 0) {
      savedResumes = resRes.value;
      savedResumesSel.style.display = '';
      savedResumesSel.innerHTML = '<option value="">Load saved resume...</option>' + savedResumes.map((r, i) => {
        const preview = (r.raw_text || '').split('\n')[0].trim().slice(0, 28) || `Resume #${i + 1}`;
        return `<option value="${escapeAttr(r.id)}">${escapeHtml(formatShortDate(r.created_at))} — ${escapeHtml(preview)}</option>`;
      }).join('');
      if (prefillJdId && !resumeId) {
        const latestR = savedResumes[0];
        resumeId = latestR.id;
        resumeReady = true;
        resumeTextEl.value = latestR.raw_text || '';
        savedResumesSel.value = latestR.id;
        uploadArea.classList.add('has-file');
        uploadArea.innerHTML = '<div class="matcher-upload-icon">✅</div><div><strong>Latest resume loaded</strong></div>';
      }
    }
    if (jdRes.status === 'fulfilled' && Array.isArray(jdRes.value) && jdRes.value.length > 0) {
      savedJds = jdRes.value;
      savedJdsSel.style.display = '';
      savedJdsSel.innerHTML = '<option value="">Load saved JD...</option>' + savedJds.map((j, i) => {
        const preview = (j.raw_text || '').split('\n')[0].trim().slice(0, 28) || `JD #${i + 1}`;
        return `<option value="${escapeAttr(j.id)}">${escapeHtml(formatShortDate(j.created_at))} — ${escapeHtml(preview)}</option>`;
      }).join('');
      if (prefillJdId) {
        const targetJd = savedJds.find(j => j.id === prefillJdId);
        if (targetJd) {
          jdId = targetJd.id;
          jdReady = true;
          jdTextEl.value = targetJd.raw_text || '';
          savedJdsSel.value = targetJd.id;
        }
      }
    }
    if (prefillJdId) updateMatchButton();

    if (matchHistRes.status === 'fulfilled' && Array.isArray(matchHistRes.value) && matchHistRes.value.length > 0) {
      renderMatchHistory(container, matchHistRes.value);
    }
  });

  savedResumesSel?.addEventListener('change', () => {
    const selected = savedResumes.find(r => r.id === savedResumesSel.value);
    if (!selected) return;
    resumeId = selected.id;
    resumeReady = true;
    resumeTextEl.value = selected.raw_text || '';
    uploadArea.classList.add('has-file');
    uploadArea.innerHTML = `
      <div class="matcher-upload-icon">✅</div>
      <div><strong>Saved resume loaded</strong> (${(selected.parsed_skills || []).length} skills)</div>
    `;
    updateMatchButton();
    showToast('Saved resume loaded', 'success');
  });

  savedJdsSel?.addEventListener('change', () => {
    const selected = savedJds.find(j => j.id === savedJdsSel.value);
    if (!selected) return;
    jdId = selected.id;
    jdReady = true;
    jdTextEl.value = selected.raw_text || '';
    scrapedMeta = { title: '', url: '' };
    updateMatchButton();
    showToast('Saved job description loaded', 'success');
  });

  uploadArea.addEventListener('click', () => fileInput.click());

  uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.style.borderColor = 'var(--accent-solid)';
  });
  uploadArea.addEventListener('dragleave', () => {
    uploadArea.style.borderColor = '';
  });
  uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadArea.style.borderColor = '';
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) handleFileUpload(fileInput.files[0]);
  });

  function syncSavedSelect(selectEl, list, item, fallbackPrefix) {
    if (!item?.id) return;
    const filtered = list.filter(x => x.id !== item.id);
    filtered.unshift(item);
    list.length = 0;
    list.push(...filtered);
    if (selectEl) {
      selectEl.style.display = '';
      const isResume = fallbackPrefix === 'Resume';
      selectEl.innerHTML = `<option value="">Load saved ${isResume ? 'resume' : 'JD'}...</option>` + list.map((entry, i) => {
        const preview = (entry.raw_text || '').split('\n')[0].trim().slice(0, 28) || `${fallbackPrefix} #${i + 1}`;
        return `<option value="${escapeAttr(entry.id)}">${escapeHtml(formatShortDate(entry.created_at))} — ${escapeHtml(preview)}</option>`;
      }).join('');
      selectEl.value = item.id;
    }
  }

  container.querySelector('#resume-text-btn').addEventListener('click', async () => {
    const text = resumeTextEl.value.trim();
    if (!text) {
      showToast('Please paste your resume text', 'warning');
      return;
    }
    try {
      const res = await uploadResumeText(text);
      resumeId = res.id;
      resumeReady = true;
      syncSavedSelect(savedResumesSel, savedResumes, res, 'Resume');
      uploadArea.classList.add('has-file');
      uploadArea.innerHTML = `
        <div class="matcher-upload-icon">✅</div>
        <div><strong>Resume uploaded</strong> (${(res.parsed_skills || []).length} skills extracted)</div>
      `;
      updateMatchButton();
      showToast('Resume uploaded successfully', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const tabPaste = container.querySelector('#jd-tab-paste');
  const tabUrl = container.querySelector('#jd-tab-url');
  const pasteSec = container.querySelector('#jd-paste-section');
  const urlSec = container.querySelector('#jd-url-section');
  const urlInput = container.querySelector('#jd-url-input');
  const scrapeBtn = container.querySelector('#jd-scrape-btn');
  const scrapeStatus = container.querySelector('#jd-scrape-status');

  tabPaste.addEventListener('click', () => {
    tabPaste.style.background = 'var(--accent-glow)';
    tabPaste.style.color = 'var(--accent-solid)';
    tabUrl.style.background = 'transparent';
    tabUrl.style.color = 'var(--text-secondary)';
    pasteSec.style.display = 'block';
    urlSec.style.display = 'none';
  });

  tabUrl.addEventListener('click', () => {
    tabUrl.style.background = 'var(--accent-glow)';
    tabUrl.style.color = 'var(--accent-solid)';
    tabPaste.style.background = 'transparent';
    tabPaste.style.color = 'var(--text-secondary)';
    pasteSec.style.display = 'none';
    urlSec.style.display = 'block';
  });

  container.querySelector('#jd-submit-btn').addEventListener('click', async () => {
    const text = jdTextEl.value.trim();
    if (!text) {
      showToast('Please paste the job description', 'warning');
      return;
    }
    try {
      const res = await submitJD(text);
      jdId = res.id;
      jdReady = true;
      scrapedMeta = { title: '', url: '' };
      syncSavedSelect(savedJdsSel, savedJds, res, 'JD');
      updateMatchButton();
      showToast('Job description saved', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  scrapeBtn.addEventListener('click', async () => {
    const url = urlInput.value.trim();
    if (!url || !safeHttpUrl(url)) {
      showToast('Please enter a valid http:// or https:// job URL', 'warning');
      return;
    }
    scrapeBtn.disabled = true;
    scrapeBtn.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> Scraping...';
    try {
      const res = await scrapeJD(url);
      jdId = res.id;
      jdReady = true;
      scrapedMeta = { title: res.title || '', url: res.source_url || url };
      syncSavedSelect(savedJdsSel, savedJds, res, 'JD');
      updateMatchButton();
      scrapeStatus.style.display = 'block';
      scrapeStatus.innerHTML = `
        <strong style="color:var(--success)">✅ Scraped successfully!</strong><br>
        <strong>Title:</strong> ${escapeHtml(res.title || 'Job Posting')}<br>
        <span style="color:var(--text-tertiary)">Extracted ${res.parsed_requirements?.length || 0} requirements.</span>
      `;
      jdTextEl.value = res.raw_text;
      showToast('Job description scraped and ready!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      scrapeBtn.disabled = false;
      scrapeBtn.innerHTML = '⚡ Fetch &amp; Scrape Job';
    }
  });

  matchBtn.addEventListener('click', async () => {
    if (!resumeId || !jdId) return;
    matchBtn.disabled = true;
    matchBtn.innerHTML = '<span class="spinner" style="width:18px;height:18px;border-width:2px"></span> Analyzing...';

    try {
      const result = await runMatch(resumeId, jdId);
      container.querySelector('#step-match')?.classList.add('done');
      renderMatchResult(container, result, resumeId, jdId, scrapedMeta, jdTextEl.value.trim());
      showToast('Match analysis complete!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      matchBtn.disabled = false;
      matchBtn.innerHTML = '🎯 Run Match Analysis';
    }
  });

  async function handleFileUpload(file) {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      showToast('Only PDF files are supported', 'warning');
      return;
    }

    uploadArea.innerHTML = `
      <div class="spinner" style="margin:0 auto"></div>
      <div style="margin-top:var(--space-2)">Uploading ${escapeHtml(file.name)}...</div>
    `;

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await uploadResume(formData);
      resumeId = res.id;
      resumeReady = true;
      if (res.raw_text) resumeTextEl.value = res.raw_text;
      syncSavedSelect(savedResumesSel, savedResumes, res, 'Resume');
      uploadArea.classList.add('has-file');
      uploadArea.innerHTML = `
        <div class="matcher-upload-icon">✅</div>
        <div><strong>${escapeHtml(file.name)}</strong> uploaded (${(res.parsed_skills || []).length} skills)</div>
      `;
      updateMatchButton();
      showToast('Resume uploaded successfully', 'success');
    } catch (err) {
      showToast(err.message, 'error');
      uploadArea.classList.remove('has-file');
      uploadArea.innerHTML = `
        <div class="matcher-upload-icon">📤</div>
        <div><strong>Drop your PDF here</strong> or click to browse</div>
        <div style="font-size:var(--text-xs);color:var(--text-tertiary);margin-top:var(--space-2)">PDF files up to 5 MB</div>
      `;
    }
  }

  function updateMatchButton() {
    matchBtn.disabled = !(resumeReady && jdReady);
    const stepResume = container.querySelector('#step-resume');
    const stepJd = container.querySelector('#step-jd');
    const stepMatch = container.querySelector('#step-match');

    stepResume?.classList.toggle('done', resumeReady);
    stepResume?.classList.toggle('active', !resumeReady);
    stepJd?.classList.toggle('done', jdReady);
    stepJd?.classList.toggle('active', resumeReady && !jdReady);
    stepMatch?.classList.toggle('active', resumeReady && jdReady);

    if (resumeReady && jdReady) {
      statusEl.textContent = 'Ready to analyze!';
      statusEl.style.color = 'var(--success)';
    } else if (resumeReady) {
      statusEl.textContent = 'Now paste, load, or scrape a job description';
      statusEl.style.color = 'var(--text-tertiary)';
    } else if (jdReady) {
      statusEl.textContent = 'Now upload or load your resume';
      statusEl.style.color = 'var(--text-tertiary)';
    }
  }
}

function renderMatchResult(container, result, resumeId, jdId, scrapedMeta, jdText) {
  const resultEl = container.querySelector('#match-result');
  const score = result.match_score || 0;
  const matched = result.matched_keywords || [];
  const missing = result.missing_keywords || [];
  const suggestions = result.suggestions || [];

  const circumference = 2 * Math.PI * 54;
  const offset = circumference - (score / 100) * circumference;

  let scoreColor = 'var(--danger)';
  if (score >= 70) scoreColor = 'var(--success)';
  else if (score >= 40) scoreColor = 'var(--warning)';

  resultEl.innerHTML = `
    <div class="glass-card-static matcher-result slide-up">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-4);flex-wrap:wrap;gap:var(--space-3)">
        <h3 style="margin:0">Match Results</h3>
        <div style="display:flex;gap:var(--space-2);flex-wrap:wrap">
          <button type="button" class="btn btn-primary btn-sm" id="optimize-bullets-btn">
            ✨ AI Bullet Optimizer
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="deep-critique-btn">
            🧠 Deep Fit Critique
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="cover-letter-btn">
            📜 AI Cover Letter
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="export-resume-btn">
            📄 Export ATS Resume
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="track-app-btn">
            📋 Save to Applications
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="export-match-btn">
            📥 Report
          </button>
        </div>
      </div>

      <div class="matcher-result-header">
        <div class="score-ring">
          <svg viewBox="0 0 120 120">
            <defs>
              <linearGradient id="score-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="var(--accent-start)" />
                <stop offset="100%" stop-color="var(--accent-end)" />
              </linearGradient>
            </defs>
            <circle class="score-ring-bg" cx="60" cy="60" r="54" />
            <circle class="score-ring-progress" cx="60" cy="60" r="54"
              stroke-dasharray="${circumference}"
              stroke-dashoffset="${offset}" />
          </svg>
          <div class="score-ring-text">
            <div class="score-ring-value" style="color:${scoreColor}">${score}%</div>
            <div class="score-ring-label">Match</div>
          </div>
        </div>

        <div style="flex:1">
          <h4 style="margin-bottom:var(--space-2)">
            ${score >= 70 ? '🎉 Strong Match!' : score >= 40 ? '💪 Decent Match' : '⚠️ Weak Match'}
          </h4>
          <p style="color:var(--text-secondary);font-size:var(--text-sm)">
            ${score >= 70
              ? 'Your resume aligns well with this role. Fine-tune the remaining keywords below.'
              : score >= 40
                ? 'There is solid overlap, and optimizing a few key skills will lift your score.'
                : 'Consider tailoring your summary and experience bullets specifically to this posting.'
            }
          </p>
        </div>
      </div>

      ${matched.length > 0 ? `
        <div style="margin-top:var(--space-4)">
          <h4 style="margin-bottom:var(--space-2)">Matched Keywords (${matched.length})</h4>
          <div class="matcher-keywords">
            ${matched.slice(0, 30).map(kw => `<span class="keyword-tag keyword-match">${escapeHtml(kw)}</span>`).join('')}
          </div>
        </div>
      ` : ''}

      ${missing.length > 0 ? `
        <div style="margin-top:var(--space-4)">
          <h4 style="margin-bottom:var(--space-2)">Missing Keywords (${missing.length})</h4>
          <div class="matcher-keywords">
            ${missing.map(kw => `<span class="keyword-tag keyword-missing">${escapeHtml(kw)}</span>`).join('')}
          </div>
        </div>
      ` : ''}

      ${suggestions.length > 0 ? `
        <div style="margin-top:var(--space-4)">
          <h4 style="margin-bottom:var(--space-3)">💡 Suggestions</h4>
          <ul style="color:var(--text-secondary);font-size:var(--text-sm);padding-left:var(--space-5);display:flex;flex-direction:column;gap:var(--space-2)">
            ${suggestions.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}

      <div id="deep-critique-box" style="margin-top:var(--space-4)"></div>
    </div>
  `;

  resultEl.querySelector('#export-match-btn')?.addEventListener('click', () => {
    downloadMatchReport(result);
  });

  resultEl.querySelector('#optimize-bullets-btn')?.addEventListener('click', () => {
    showBulletOptimizerModal(resumeId, jdId, missing);
  });

  resultEl.querySelector('#deep-critique-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const box = resultEl.querySelector('#deep-critique-box');
    btn.disabled = true;
    btn.textContent = 'Analyzing...';
    try {
      const critique = await deepFitCritique({ resumeId, jdId });
      box.innerHTML = `
        <div style="background:var(--bg-input);border:1px solid var(--border-accent);border-radius:var(--radius-md);padding:var(--space-4)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);flex-wrap:wrap;gap:var(--space-2)">
            <h4 style="margin:0">🧠 AI Recruiter Fit Critique</h4>
            <span class="badge badge-screening">${escapeHtml(critique.fit_verdict || 'Analysis')}</span>
          </div>
          ${(critique.top_strengths || []).length ? `<p style="font-size:var(--text-xs);margin-bottom:var(--space-2)"><strong>Strengths:</strong> ${(critique.top_strengths || []).map(escapeHtml).join(' • ')}</p>` : ''}
          ${(critique.must_have_gaps || []).length ? `<p style="font-size:var(--text-xs);color:var(--danger);margin-bottom:var(--space-2)"><strong>Priority Gaps:</strong> ${(critique.must_have_gaps || []).map(escapeHtml).join(' • ')}</p>` : ''}
          ${(critique.action_plan || []).length ? `<ul style="font-size:var(--text-xs);color:var(--text-secondary);padding-left:var(--space-4);margin:0">${(critique.action_plan || []).map(a => `<li>${escapeHtml(a)}</li>`).join('')}</ul>` : ''}
        </div>
      `;
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🧠 Deep Fit Critique';
    }
  });

  resultEl.querySelector('#cover-letter-btn')?.addEventListener('click', () => {
    showCoverLetterModal(resumeId, jdId, scrapedMeta);
  });

  resultEl.querySelector('#export-resume-btn')?.addEventListener('click', () => {
    showATSResumeModal(resumeId, jdId, missing);
  });

  resultEl.querySelector('#track-app-btn')?.addEventListener('click', () => {
    showQuickTrackModal(scrapedMeta, jdText, score, jdId);
  });
}

function renderMatchHistory(container, matches) {
  const sec = container.querySelector('#match-history-section');
  if (!sec || !matches || matches.length === 0) return;

  sec.style.display = 'block';
  sec.innerHTML = `
    <div class="glass-card-static" style="padding:var(--space-5)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-4);flex-wrap:wrap;gap:var(--space-2)">
        <h3 style="margin:0;font-size:var(--text-base)">🕘 Recent Match History</h3>
        <span style="font-size:var(--text-xs);color:var(--text-tertiary)">Last ${matches.length} analyses</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(220px, 1fr));gap:var(--space-3)">
        ${matches.slice(0, 6).map(m => {
          const score = Number(m.match_score) || 0;
          const color = score >= 70 ? 'var(--success)' : score >= 40 ? 'var(--warning)' : 'var(--danger)';
          const topMissing = (m.missing_keywords || []).slice(0, 3);
          return `
            <div style="background:var(--bg-input);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:var(--space-3)">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-2)">
                <strong style="font-size:var(--text-lg);color:${color};font-variant-numeric:tabular-nums">${score}%</strong>
                <span style="font-size:11px;color:var(--text-tertiary)">${escapeHtml(formatShortDate(m.created_at))}</span>
              </div>
              <div style="font-size:11px;color:var(--text-secondary)">
                ${topMissing.length ? `Gaps: ${topMissing.map(escapeHtml).join(', ')}` : 'Strong keyword alignment'}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function showQuickTrackModal(scrapedMeta, jdText, score, jdId = null) {
  let guessedRole = '';
  let guessedCompany = '';
  if (scrapedMeta?.title) {
    const parts = scrapedMeta.title.split(/\s+at\s+|\s+-\s+|\s+\|\s+/i);
    guessedRole = (parts[0] || '').trim();
    guessedCompany = (parts[1] || '').trim();
  }

  const modal = showModal({
    title: '📋 Save Job to Applications Board',
    confirmText: 'Save Application',
    bodyHTML: `
      <div class="input-group">
        <label for="quick-app-company">Company *</label>
        <input class="input" id="quick-app-company" value="${escapeAttr(guessedCompany)}" placeholder="e.g. Stripe, Google...">
      </div>
      <div class="input-group">
        <label for="quick-app-role">Role *</label>
        <input class="input" id="quick-app-role" value="${escapeAttr(guessedRole)}" placeholder="e.g. Backend Software Engineer">
      </div>
      <div class="input-group">
        <label for="quick-app-url">Job URL</label>
        <input type="url" class="input" id="quick-app-url" value="${escapeAttr(scrapedMeta?.url || '')}" placeholder="https://...">
      </div>
      <div class="input-group">
        <label for="quick-app-notes">Notes</label>
        <textarea class="input" id="quick-app-notes" rows="3">Match score: ${score}%\n\n${escapeHtml((jdText || '').slice(0, 600))}</textarea>
      </div>
    `,
    onConfirm: async (close) => {
      const company = modal.body.querySelector('#quick-app-company').value.trim();
      const role = modal.body.querySelector('#quick-app-role').value.trim();
      const url = modal.body.querySelector('#quick-app-url').value.trim();
      const notes = modal.body.querySelector('#quick-app-notes').value.trim();

      if (!company || !role) {
        showToast('Company and Role are required', 'warning');
        return;
      }
      if (url && !safeHttpUrl(url)) {
        showToast('Job URL must begin with http:// or https://', 'warning');
        return;
      }

      try {
        await createApplication({ company, role, url: url || null, notes: notes || null, stage: 'applied', jd_id: jdId || null, match_score: score ?? null });
        showToast(`Saved ${company} — ${role} to Applications!`, 'success');
        close();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

function showBulletOptimizerModal(resumeId, jdId, missingKeywords) {
  const modal = showModal({
    title: '✨ AI Resume Bullet Optimizer (Google XYZ & STAR)',
    confirmText: 'Done',
    cancelText: 'Close',
    onConfirm: (close) => close(),
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-4);min-width:280px;max-width:680px">
        <div style="font-size:var(--text-sm);color:var(--text-secondary);line-height:var(--leading-relaxed)">
          Rewrites resume bullets using the <strong>Google XYZ framework</strong> <em>("Accomplished [X] as measured by [Y], by doing [Z]")</em> and <strong>STAR</strong> to maximize recruiter response rates.
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);flex-wrap:wrap">
          <div style="font-size:var(--text-xs);color:var(--text-tertiary)">
            Target skills: <strong>${escapeHtml(missingKeywords.slice(0, 6).join(', ') || 'Core competencies')}</strong>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="modal-refresh-btn">
            🔄 Refresh Bullets
          </button>
        </div>

        <!-- Custom single bullet input -->
        <div style="background:var(--bg-input);padding:var(--space-3);border-radius:var(--radius-lg);border:1px solid var(--border-subtle)">
          <label for="custom-bullet-input" style="font-size:var(--text-xs);font-weight:var(--weight-semibold);color:var(--text-primary);display:block;margin-bottom:var(--space-1)">
            Rewrite a Custom Bullet:
          </label>
          <div style="display:flex;gap:var(--space-2)">
            <input class="input" id="custom-bullet-input" placeholder="e.g. Worked on database migration and API performance" style="font-size:var(--text-xs);flex:1" />
            <button type="button" class="btn btn-primary btn-sm" id="custom-bullet-btn" style="flex-shrink:0">Rewrite</button>
          </div>
        </div>

        <div id="optimizer-list-container" class="optimizer-list">
          <div style="text-align:center;padding:var(--space-6)">
            <div class="spinner" style="margin:0 auto var(--space-3)"></div>
            <p style="color:var(--text-secondary);font-size:var(--text-sm)">Analyzing resume and generating Google XYZ / STAR bullets...</p>
          </div>
        </div>
      </div>
    `,
  });

  const modalBody = modal.body;
  const listContainer = modalBody.querySelector('#optimizer-list-container');
  const refreshBtn = modalBody.querySelector('#modal-refresh-btn');
  const customInput = modalBody.querySelector('#custom-bullet-input');
  const customBtn = modalBody.querySelector('#custom-bullet-btn');

  async function loadOptimizations(bulletText = '') {
    listContainer.innerHTML = `
      <div style="text-align:center;padding:var(--space-6)">
        <div class="spinner" style="margin:0 auto var(--space-3)"></div>
        <p style="color:var(--text-secondary);font-size:var(--text-sm)">Optimizing bullets with AI...</p>
      </div>
    `;
    try {
      const data = await optimizeResumeBullets({
        resumeId,
        jdId,
        bulletText,
        missingKeywords,
      });
      renderOptimizationCards(data.optimizations || []);
    } catch (err) {
      listContainer.innerHTML = `
        <div class="empty-state" style="padding:var(--space-4)">
          <div class="empty-state-icon">⚠️</div>
          <p style="color:var(--danger)">${escapeHtml(err.message)}</p>
          <button type="button" class="btn btn-secondary btn-sm" id="retry-opt-btn" style="margin-top:var(--space-2)">Try Again</button>
        </div>
      `;
      listContainer.querySelector('#retry-opt-btn')?.addEventListener('click', () => loadOptimizations(bulletText));
    }
  }

  function renderOptimizationCards(items) {
    if (!items || items.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state" style="padding:var(--space-4)">
          <div class="empty-state-icon">📄</div>
          <p style="color:var(--text-secondary)">No bullet points found to rewrite. Try pasting a custom bullet above!</p>
        </div>
      `;
      return;
    }

    listContainer.innerHTML = items.map((item, idx) => `
      <div class="optimizer-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);flex-wrap:wrap">
          <span class="framework-badge ${item.framework === 'STAR' ? 'framework-badge-star' : 'framework-badge-xyz'}">
            ${escapeHtml(item.framework || 'Google XYZ')}
          </span>
          ${item.metric_suggestion ? `<span class="metric-badge">📊 ${escapeHtml(item.metric_suggestion)}</span>` : ''}
        </div>

        <div>
          <div style="font-size:var(--text-xs);color:var(--text-tertiary);margin-bottom:2px">Original:</div>
          <div class="bullet-original">${escapeHtml(item.original || 'Original bullet')}</div>
        </div>

        <div>
          <div style="font-size:var(--text-xs);color:var(--accent-solid);margin-bottom:2px;font-weight:var(--weight-semibold)">✨ Optimized:</div>
          <div class="bullet-optimized">${escapeHtml(item.optimized || '')}</div>
        </div>

        ${(Array.isArray(item.keywords_added) && item.keywords_added.length > 0) ? `
          <div class="bullet-tags">
            <span style="font-size:var(--text-xs);color:var(--text-tertiary)">Target skills integrated:</span>
            ${item.keywords_added.map(kw => `<span class="keyword-tag keyword-matched" style="font-size:11px;padding:2px 8px">${escapeHtml(kw)}</span>`).join('')}
          </div>
        ` : ''}

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:var(--space-1);flex-wrap:wrap;gap:var(--space-2)">
          <span style="font-size:var(--text-xs);color:var(--text-tertiary);font-style:italic;max-width:70%">${escapeHtml(item.explanation || '')}</span>
          <button type="button" class="btn btn-secondary btn-sm copy-bullet-btn" data-idx="${idx}">
            📋 Copy
          </button>
        </div>
      </div>
    `).join('');

    listContainer.querySelectorAll('.copy-bullet-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = items[Number(btn.dataset.idx)];
        const text = item?.optimized || '';
        await copyToClipboard(text);
        const prev = btn.innerHTML;
        btn.innerHTML = '✅ Copied!';
        setTimeout(() => { btn.innerHTML = prev; }, 1800);
        showToast('Bullet copied to clipboard!', 'success');
      });
    });
  }

  refreshBtn?.addEventListener('click', () => loadOptimizations());

  customBtn?.addEventListener('click', () => {
    const text = customInput.value.trim();
    if (!text) {
      showToast('Please type a bullet point to rewrite', 'warning');
      return;
    }
    loadOptimizations(text);
  });

  loadOptimizations();
}

function downloadMatchReport(result) {
  const dateStr = new Date().toISOString().split('T')[0];
  const matchedList = (result.matched_keywords || []).map(k => `- ${k}`).join('\n') || '- N/A';
  const missingList = (result.missing_keywords || []).map(k => `- ${k}`).join('\n') || '- None';
  const suggList = (result.suggestions || []).map(s => `- ${s}`).join('\n') || '- None';

  const md = `# Career OS — Resume & Job Description Match Report
Date: ${new Date().toLocaleString()}

## Match Overview
- **Overall Match Score:** ${result.match_score || 0}%
- **Readiness Rating:** ${(result.match_score || 0) >= 70 ? 'Strong Match' : (result.match_score || 0) >= 40 ? 'Decent Match' : 'Needs Optimization'}

## Matched Keywords & Skills
${matchedList}

## Missing Keywords & Skills
${missingList}

## Recommendations
${suggList}

---
*Report generated by Career OS.*
`;

  downloadTextFile(`career-os-match-report-${dateStr}.md`, md, 'text/markdown;charset=utf-8;');
}

function showCoverLetterModal(resumeId, jdId, scrapedMeta = {}) {
  let prefillCompany = '';
  let prefillRole = '';
  if (scrapedMeta?.title) {
    const parts = scrapedMeta.title.split(/\s+at\s+|\s+-\s+|\s+\|\s+/i);
    prefillRole = (parts[0] || '').trim();
    prefillCompany = (parts[1] || '').trim();
  }

  const modal = showModal({
    title: '📜 AI Tailored Cover Letter Generator',
    confirmText: 'Done',
    cancelText: 'Close',
    onConfirm: (close) => close(),
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-4);min-width:280px;max-width:720px">
        <p style="font-size:var(--text-sm);color:var(--text-secondary);margin:0;line-height:var(--leading-relaxed)">
          Generate a compelling, 3–4 paragraph cover letter tying accomplishments from your resume to this specific job description.
        </p>

        <div class="grid-3">
          <div class="input-group">
            <label for="cl-company" style="font-size:var(--text-xs)">Target Company</label>
            <input class="input" id="cl-company" value="${escapeAttr(prefillCompany)}" placeholder="e.g. Google, Stripe" style="font-size:var(--text-xs);padding:var(--space-2)">
          </div>
          <div class="input-group">
            <label for="cl-role" style="font-size:var(--text-xs)">Target Role</label>
            <input class="input" id="cl-role" value="${escapeAttr(prefillRole)}" placeholder="e.g. Full Stack Engineer" style="font-size:var(--text-xs);padding:var(--space-2)">
          </div>
          <div class="input-group">
            <label for="cl-tone" style="font-size:var(--text-xs)">Letter Tone</label>
            <select class="input" id="cl-tone" style="font-size:var(--text-xs);padding:var(--space-2)">
              <option value="confident" selected>Confident &amp; Results-Driven</option>
              <option value="enthusiastic">Enthusiastic &amp; Mission-Driven</option>
              <option value="executive">Executive &amp; Strategic</option>
              <option value="technical">Deeply Technical &amp; Analytical</option>
              <option value="concise">Direct &amp; Punchy</option>
            </select>
          </div>
        </div>

        <button type="button" class="btn btn-primary btn-sm" id="generate-cl-btn" style="width:100%;justify-content:center">
          ⚡ Generate Tailored Cover Letter
        </button>

        <div id="cl-loading" style="display:none;text-align:center;padding:var(--space-6)">
          <div class="spinner" style="margin:0 auto var(--space-2)"></div>
          <div style="font-size:var(--text-xs);color:var(--text-secondary)">Crafting tailored cover letter with Groq AI...</div>
        </div>

        <div id="cl-result-section" style="display:none;flex-direction:column;gap:var(--space-3)">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-2)">
            <label for="cl-textarea" style="font-size:var(--text-xs);font-weight:var(--weight-semibold);color:var(--text-primary)">
              Editable Cover Letter Draft:
            </label>
            <div style="display:flex;gap:var(--space-2)">
              <button type="button" class="btn btn-ghost btn-sm" id="copy-cl-btn" style="font-size:var(--text-xs);padding:2px 8px">
                📋 Copy
              </button>
              <button type="button" class="btn btn-ghost btn-sm" id="download-cl-btn" style="font-size:var(--text-xs);padding:2px 8px">
                📥 Download .txt
              </button>
              <button type="button" class="btn btn-secondary btn-sm" id="print-cl-btn" style="font-size:var(--text-xs);padding:2px 8px">
                🖨️ Print / PDF
              </button>
            </div>
          </div>
          <textarea class="input" id="cl-textarea" rows="12" style="font-size:var(--text-xs);line-height:var(--leading-relaxed);font-family:inherit;white-space:pre-wrap"></textarea>
        </div>
      </div>
    `,
  });

  const modalBody = modal.body;
  const generateBtn = modalBody.querySelector('#generate-cl-btn');
  const loadingEl = modalBody.querySelector('#cl-loading');
  const resultSection = modalBody.querySelector('#cl-result-section');
  const textarea = modalBody.querySelector('#cl-textarea');
  const copyBtn = modalBody.querySelector('#copy-cl-btn');
  const downloadBtn = modalBody.querySelector('#download-cl-btn');
  const printBtn = modalBody.querySelector('#print-cl-btn');

  generateBtn?.addEventListener('click', async () => {
    const company = modalBody.querySelector('#cl-company').value.trim() || 'Hiring Team';
    const role = modalBody.querySelector('#cl-role').value.trim() || 'Target Role';
    const tone = modalBody.querySelector('#cl-tone').value;

    generateBtn.disabled = true;
    loadingEl.style.display = 'block';
    resultSection.style.display = 'none';

    try {
      const res = await generateCoverLetter({
        resumeId,
        jdId,
        company,
        role,
        tone,
      });
      textarea.value = res.cover_letter || '';
      resultSection.style.display = 'flex';
      showToast('Cover letter generated!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      generateBtn.disabled = false;
      loadingEl.style.display = 'none';
    }
  });

  copyBtn?.addEventListener('click', async () => {
    const text = textarea.value.trim();
    if (!text) return;
    await copyToClipboard(text);
    showToast('Cover letter copied to clipboard!', 'success');
  });

  downloadBtn?.addEventListener('click', () => {
    const text = textarea.value.trim();
    if (!text) return;
    downloadTextFile(`cover-letter-${new Date().toISOString().split('T')[0]}.txt`, text);
  });

  printBtn?.addEventListener('click', () => {
    const text = textarea.value.trim();
    if (!text) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showToast('Pop-up blocked — allow pop-ups to print PDF.', 'warning');
      return;
    }
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Cover Letter</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; padding: 40px; color: #111; max-width: 700px; margin: 0 auto; white-space: pre-wrap; font-size: 14px; }
          </style>
        </head>
        <body>${escapeHtml(text)}</body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => { printWindow.print(); }, 250);
  });
}

async function showATSResumeModal(resumeId, jdId, missingKeywords = []) {
  const modal = showModal({
    title: '📄 ATS-Optimized Resume Exporter',
    confirmText: 'Done',
    cancelText: 'Close',
    onConfirm: (close) => close(),
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-4);min-width:280px;max-width:760px">
        <div id="ats-loading" style="text-align:center;padding:var(--space-6)">
          <div class="spinner" style="margin:0 auto var(--space-3)"></div>
          <p style="color:var(--text-secondary);font-size:var(--text-sm)">Building ATS-ready layout from your resume...</p>
        </div>
        <div id="ats-body" style="display:none;flex-direction:column;gap:var(--space-3)"></div>
      </div>
    `,
  });

  const modalContent = modal.overlay.querySelector('.modal-content');
  if (modalContent) {
    modalContent.style.maxWidth = '820px';
  }

  const loadingEl = modal.body.querySelector('#ats-loading');
  const bodyEl = modal.body.querySelector('#ats-body');

  let doc;
  try {
    doc = await buildATSResume({ resumeId, jdId });
  } catch (err) {
    showToast(err.message, 'error');
    doc = {
      name: 'Your Name',
      contact: 'email@example.com • linkedin.com/in/profile',
      summary: 'Tailored professional summary.',
      skills: missingKeywords.slice(0, 10),
      experience_bullets: [],
      education: '',
    };
  }

  loadingEl.style.display = 'none';
  bodyEl.style.display = 'flex';

  const bulletsText = (doc.experience_bullets || []).join('\n');
  const skillsText = (doc.skills || []).join(', ');

  bodyEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-2)">
      <span style="font-size:var(--text-xs);color:var(--text-secondary)">
        Single-column ATS layout (${doc.ai_enhanced ? 'AI-tailored from your resume' : 'Extracted from your resume'}). Edit fields below before exporting.
      </span>
      <div style="display:flex;gap:var(--space-2)">
        <button type="button" class="btn btn-secondary btn-sm" id="ats-download-md-btn" style="font-size:var(--text-xs)">
          📥 Download .md
        </button>
        <button type="button" class="btn btn-primary btn-sm" id="ats-print-btn" style="font-size:var(--text-xs)">
          🖨️ Print / Save as PDF
        </button>
      </div>
    </div>

    <div class="grid-2">
      <div class="input-group">
        <label for="ats-name" style="font-size:var(--text-xs)">Full Name</label>
        <input class="input" id="ats-name" value="${escapeAttr(doc.name || '')}" style="font-size:var(--text-xs);padding:var(--space-2)">
      </div>
      <div class="input-group">
        <label for="ats-contact" style="font-size:var(--text-xs)">Contact Line</label>
        <input class="input" id="ats-contact" value="${escapeAttr(doc.contact || '')}" style="font-size:var(--text-xs);padding:var(--space-2)">
      </div>
    </div>

    <div class="input-group">
      <label for="ats-summary" style="font-size:var(--text-xs)">Professional Summary</label>
      <textarea class="input" id="ats-summary" rows="2" style="font-size:var(--text-xs);min-height:60px">${escapeHtml(doc.summary || '')}</textarea>
    </div>

    <div class="input-group">
      <label for="ats-skills" style="font-size:var(--text-xs)">Core Skills (comma-separated)</label>
      <input class="input" id="ats-skills" value="${escapeAttr(skillsText)}" style="font-size:var(--text-xs);padding:var(--space-2)">
    </div>

    <div class="input-group">
      <label for="ats-bullets" style="font-size:var(--text-xs)">Experience Bullets (one per line)</label>
      <textarea class="input" id="ats-bullets" rows="5" style="font-size:var(--text-xs)">${escapeHtml(bulletsText)}</textarea>
    </div>

    <div class="input-group">
      <label for="ats-edu" style="font-size:var(--text-xs)">Education</label>
      <input class="input" id="ats-edu" value="${escapeAttr(doc.education || '')}" placeholder="e.g. B.S. in Computer Science" style="font-size:var(--text-xs);padding:var(--space-2)">
    </div>

    <div id="ats-preview-sheet" style="background:#ffffff;color:#111827;padding:24px;border-radius:var(--radius-md);border:1px solid var(--border-subtle);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12.5px;line-height:1.5"></div>
  `;

  function getEditedDoc() {
    return {
      name: bodyEl.querySelector('#ats-name').value.trim() || 'Candidate',
      contact: bodyEl.querySelector('#ats-contact').value.trim(),
      summary: bodyEl.querySelector('#ats-summary').value.trim(),
      skills: bodyEl.querySelector('#ats-skills').value.split(',').map(s => s.trim()).filter(Boolean),
      bullets: bodyEl.querySelector('#ats-bullets').value.split('\n').map(b => b.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean),
      education: bodyEl.querySelector('#ats-edu').value.trim(),
    };
  }

  function renderPreview() {
    const d = getEditedDoc();
    const sheet = bodyEl.querySelector('#ats-preview-sheet');
    sheet.innerHTML = `
      <div style="text-align:center;border-bottom:2px solid #1f2937;padding-bottom:10px;margin-bottom:14px">
        <h2 style="margin:0 0 4px;font-size:20px;color:#111827">${escapeHtml(d.name)}</h2>
        ${d.contact ? `<div style="font-size:11.5px;color:#4b5563">${escapeHtml(d.contact)}</div>` : ''}
      </div>
      ${d.summary ? `
        <div style="margin-bottom:12px">
          <div style="font-weight:700;font-size:12.5px;text-transform:uppercase;border-bottom:1px solid #e5e7eb;padding-bottom:2px;margin-bottom:4px;color:#1f2937">Professional Summary</div>
          <p style="margin:0;color:#374151">${escapeHtml(d.summary)}</p>
        </div>
      ` : ''}
      ${d.skills.length > 0 ? `
        <div style="margin-bottom:12px">
          <div style="font-weight:700;font-size:12.5px;text-transform:uppercase;border-bottom:1px solid #e5e7eb;padding-bottom:2px;margin-bottom:4px;color:#1f2937">Core Competencies</div>
          <p style="margin:0;color:#374151">${d.skills.map(escapeHtml).join(' • ')}</p>
        </div>
      ` : ''}
      ${d.bullets.length > 0 ? `
        <div style="margin-bottom:12px">
          <div style="font-weight:700;font-size:12.5px;text-transform:uppercase;border-bottom:1px solid #e5e7eb;padding-bottom:2px;margin-bottom:4px;color:#1f2937">Experience Highlights</div>
          <ul style="margin:4px 0 0;padding-left:18px;color:#374151">
            ${d.bullets.map(b => `<li>${escapeHtml(b)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}
      ${d.education ? `
        <div>
          <div style="font-weight:700;font-size:12.5px;text-transform:uppercase;border-bottom:1px solid #e5e7eb;padding-bottom:2px;margin-bottom:4px;color:#1f2937">Education</div>
          <p style="margin:0;color:#374151">${escapeHtml(d.education)}</p>
        </div>
      ` : ''}
    `;
  }

  ['#ats-name', '#ats-contact', '#ats-summary', '#ats-skills', '#ats-bullets', '#ats-edu'].forEach(sel => {
    bodyEl.querySelector(sel)?.addEventListener('input', renderPreview);
  });
  renderPreview();

  bodyEl.querySelector('#ats-print-btn')?.addEventListener('click', () => {
    const sheet = bodyEl.querySelector('#ats-preview-sheet');
    if (!sheet) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showToast('Pop-up blocked — allow pop-ups to print PDF.', 'warning');
      return;
    }
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>ATS Resume</title>
          <style>
            @page { margin: 15mm; size: A4; }
            body { margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111; }
          </style>
        </head>
        <body>${sheet.outerHTML}</body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => { printWindow.print(); }, 250);
  });

  bodyEl.querySelector('#ats-download-md-btn')?.addEventListener('click', () => {
    const d = getEditedDoc();
    const md = [
      `# ${d.name}`,
      d.contact || '',
      '',
      d.summary ? `## Professional Summary\n${d.summary}\n` : '',
      d.skills.length ? `## Core Competencies\n${d.skills.map(s => `- ${s}`).join('\n')}\n` : '',
      d.bullets.length ? `## Experience Highlights\n${d.bullets.map(b => `- ${b}`).join('\n')}\n` : '',
      d.education ? `## Education\n${d.education}\n` : '',
    ].filter(Boolean).join('\n');

    downloadTextFile(`ats-resume-${new Date().toISOString().split('T')[0]}.md`, md, 'text/markdown;charset=utf-8;');
    showToast('ATS Resume downloaded as Markdown!', 'success');
  });
}
