// ─── Career OS: Settings & Account Page ───
import {
  listApplications,
  listResumes,
  listJDs,
  listMatches,
  listInterviewSessions,
  getMyPeerProfile,
} from '../api.js';
import { supabase, getUserDisplayName } from '../auth.js';
import { store } from '../state.js';
import { showToast } from '../components/toast.js';
import { escapeHtml, escapeAttr, downloadTextFile } from '../utils/sanitize.js';
import { getPreferences, savePreferences, CURRENCY_META } from '../utils/preferences.js';

export function renderSettings(container) {
  const user = store.get('user');
  const prefs = getPreferences();
  const displayName = getUserDisplayName(user);

  container.innerHTML = `
    <div class="page-header">
      <h1>Settings &amp; Preferences</h1>
      <p>Personalize your currency, target location, AI voice, and export your career data</p>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(300px, 1fr));gap:var(--space-6)">
      <!-- Preferences Card -->
      <div class="glass-card-static" style="padding:var(--space-6);display:flex;flex-direction:column;gap:var(--space-4)">
        <h3 style="margin:0">⚙️ Career &amp; App Preferences</h3>

        <div class="input-group">
          <label for="set-display-name">Display Name</label>
          <input class="input" id="set-display-name" value="${escapeAttr(displayName === 'there' ? '' : displayName)}" placeholder="Your name">
        </div>

        <div class="grid-2">
          <div class="input-group">
            <label for="set-currency">Preferred Currency</label>
            <select class="input" id="set-currency">
              ${Object.values(CURRENCY_META).map(c => `
                <option value="${c.code}" ${prefs.currency === c.code ? 'selected' : ''}>${c.label}</option>
              `).join('')}
            </select>
          </div>
          <div class="input-group">
            <label for="set-location">Default Jobs Filter</label>
            <select class="input" id="set-location">
              <option value="all" ${prefs.preferredLocation === 'all' ? 'selected' : ''}>All Locations</option>
              <option value="india" ${prefs.preferredLocation === 'india' ? 'selected' : ''}>🇮🇳 India</option>
              <option value="hyderabad" ${prefs.preferredLocation === 'hyderabad' ? 'selected' : ''}>📍 Hyderabad</option>
              <option value="remote" ${prefs.preferredLocation === 'remote' ? 'selected' : ''}>🌍 Remote</option>
            </select>
          </div>
        </div>

        <div class="input-group">
          <label for="set-tts-rate">AI Interviewer Voice Speed: <strong id="set-tts-rate-val">${Number(prefs.ttsRate || 1.0).toFixed(2)}x</strong></label>
          <div style="display:flex;gap:var(--space-3);align-items:center">
            <input type="range" id="set-tts-rate" min="0.8" max="1.3" step="0.05" value="${Number(prefs.ttsRate || 1.0)}" style="flex:1">
            <button type="button" class="btn btn-secondary btn-sm" id="test-tts-btn">🔊 Test</button>
          </div>
        </div>

        <button type="button" class="btn btn-primary" id="save-prefs-btn" style="align-self:flex-start">
          💾 Save Preferences
        </button>
      </div>

      <!-- Account & Data Export Card -->
      <div style="display:flex;flex-direction:column;gap:var(--space-6)">
        <div class="glass-card-static" style="padding:var(--space-6);display:flex;flex-direction:column;gap:var(--space-3)">
          <h3 style="margin:0">🔐 Account Security</h3>
          <div style="font-size:var(--text-xs);color:var(--text-secondary)">
            Signed in as <strong>${escapeHtml(user?.email || 'Unknown')}</strong>
          </div>
          <div class="input-group">
            <label for="set-new-password">New Password (min 6 chars)</label>
            <input type="password" class="input" id="set-new-password" placeholder="Enter new password" minlength="6" autocomplete="new-password">
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="update-pw-btn" style="align-self:flex-start">
            Update Password
          </button>
        </div>

        <div class="glass-card-static" style="padding:var(--space-6);display:flex;flex-direction:column;gap:var(--space-3)">
          <h3 style="margin:0">📦 Export All Career Data</h3>
          <p style="font-size:var(--text-xs);color:var(--text-secondary);margin:0;line-height:var(--leading-relaxed)">
            Download a full JSON backup of your tracked applications, resumes, job descriptions, match results, interview transcripts, and peer profile.
          </p>
          <button type="button" class="btn btn-secondary" id="export-all-btn" style="align-self:flex-start">
            📥 Download JSON Backup
          </button>
        </div>
      </div>
    </div>
  `;

  const rateInput = container.querySelector('#set-tts-rate');
  const rateLabel = container.querySelector('#set-tts-rate-val');
  rateInput?.addEventListener('input', () => {
    rateLabel.textContent = `${Number(rateInput.value).toFixed(2)}x`;
  });

  container.querySelector('#test-tts-btn')?.addEventListener('click', () => {
    if (!('speechSynthesis' in window)) {
      showToast('Speech synthesis is not supported in this browser.', 'warning');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance('Welcome to your Career OS mock interview.');
    u.rate = Number(rateInput.value) || 1.0;
    window.speechSynthesis.speak(u);
  });

  container.querySelector('#save-prefs-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const nameVal = container.querySelector('#set-display-name').value.trim();
    const currency = container.querySelector('#set-currency').value;
    const preferredLocation = container.querySelector('#set-location').value;
    const ttsRate = Number(rateInput.value) || 1.0;

    try {
      await savePreferences({ currency, preferredLocation, ttsRate });
      if (nameVal) {
        const { data, error } = await supabase.auth.updateUser({
          data: { full_name: nameVal },
        });
        if (!error && data?.user) store.set('user', data.user);
      }
      showToast('Preferences saved!', 'success');
    } catch (err) {
      showToast(err.message || 'Could not save preferences', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('#update-pw-btn')?.addEventListener('click', async (e) => {
    const pw = container.querySelector('#set-new-password').value;
    if (!pw || pw.length < 6) {
      showToast('Password must be at least 6 characters.', 'warning');
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) throw error;
      container.querySelector('#set-new-password').value = '';
      showToast('Password updated!', 'success');
    } catch (err) {
      showToast(err.message || 'Password update failed.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('#export-all-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Preparing backup...';
    try {
      const [applications, resumes, jds, matches, interviews, peerProfile] = await Promise.all([
        listApplications().catch(() => []),
        listResumes().catch(() => []),
        listJDs().catch(() => []),
        listMatches().catch(() => []),
        listInterviewSessions().catch(() => []),
        getMyPeerProfile().catch(() => null),
      ]);
      const payload = {
        exported_at: new Date().toISOString(),
        email: user?.email || null,
        applications,
        resumes,
        job_descriptions: jds,
        matches,
        interview_sessions: interviews,
        peer_profile: peerProfile,
      };
      const dateStr = new Date().toISOString().split('T')[0];
      downloadTextFile(`career-os-backup-${dateStr}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8;');
      showToast('Full Career OS backup downloaded!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '📥 Download JSON Backup';
    }
  });
}
