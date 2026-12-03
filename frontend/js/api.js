// ─── Career OS: API Client ───
import { getToken, supabase } from './auth.js';
import { store } from './state.js';

// VITE_API_BASE lets prod builds point at the deployed backend without a
// code change — set it in a .env file (Vite convention) or your host's
// build-time env vars. Falls back to localhost for local dev.
export const API_BASE = `${import.meta.env.VITE_API_BASE || 'http://localhost:5000'}/api`;

async function performFetch(path, options, token, timeoutMs) {
  const headers = {
    'Authorization': `Bearer ${token}`,
    ...options.headers,
  };

  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Authenticated fetch wrapper. Automatically attaches the Supabase JWT,
 * enforces a request timeout, retries once after refreshing on 401, and
 * handles JSON parsing + error extraction cleanly.
 */
async function apiFetch(path, options = {}) {
  const timeoutMs = options.timeoutMs || 35_000;
  const method = (options.method || 'GET').toUpperCase();
  let token = await getToken();
  if (!token) {
    throw new Error('Please sign in to continue.');
  }

  let res;
  const maxAttempts = method === 'GET' ? 2 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await performFetch(path, options, token, timeoutMs);
      if (attempt < maxAttempts && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await new Promise((r) => setTimeout(r, 1400));
        continue;
      }
      break;
    } catch (err) {
      if (attempt < maxAttempts && err?.name !== 'AbortError') {
        await new Promise((r) => setTimeout(r, 1400));
        continue;
      }
      if (err?.name === 'AbortError') {
        throw new Error('Request timed out. The server may still be waking up — please try again.');
      }
      store.set('apiStatus', { state: 'offline', label: 'Server Sleeping / Offline' });
      throw new Error('Network error: Unable to reach the server. The backend may be waking from cold start. Please try again in a few seconds.');
    }
  }

  // On 401, attempt one token refresh and retry without forcing a redirect loop
  if (res.status === 401) {
    try {
      const refreshed = await supabase.auth.refreshSession();
      const newToken = refreshed?.data?.session?.access_token;
      if (newToken && newToken !== token) {
        token = newToken;
        res = await performFetch(path, options, token, timeoutMs);
      }
    } catch {
      // Ignore refresh error and fall through to standard error handling
    }
  }

  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {
      error: res.status === 502 || res.status === 503
        ? 'Backend service is starting up from cold start. Please wait a few moments and retry.'
        : `Server returned status ${res.status}`,
    };
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(data.error || 'Your session has expired. Please sign out and sign in again.');
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  store.set('apiStatus', { state: 'online', label: 'API Online' });
  return data;
}

// ── Applications ──

export function listApplications() {
  return apiFetch('/applications');
}

export function createApplication(body) {
  return apiFetch('/applications', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateApplication(id, updates) {
  return apiFetch(`/applications/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export function deleteApplication(id) {
  return apiFetch(`/applications/${id}`, { method: 'DELETE' });
}

export function getApplicationAnalytics() {
  return apiFetch('/applications/analytics');
}

// ── Matching & Resumes ──

export function listResumes() {
  return apiFetch('/resumes');
}

export function listJDs() {
  return apiFetch('/jds');
}

export function listMatches() {
  return apiFetch('/matches');
}

export function uploadResume(formData) {
  return apiFetch('/resume/upload', {
    method: 'POST',
    body: formData,
  });
}

export function uploadResumeText(rawText) {
  return apiFetch('/resume/upload', {
    method: 'POST',
    body: JSON.stringify({ raw_text: rawText }),
  });
}

export function submitJD(rawText) {
  return apiFetch('/jd/submit', {
    method: 'POST',
    body: JSON.stringify({ raw_text: rawText }),
  });
}

export function scrapeJD(url) {
  return apiFetch('/jd/scrape', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export function optimizeResumeBullets({ resumeId = null, jdId = null, bulletText = '', missingKeywords = [] } = {}) {
  return apiFetch('/resume/optimize', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({
      resume_id: resumeId,
      jd_id: jdId,
      bullet_text: bulletText,
      missing_keywords: missingKeywords,
    }),
  });
}

export function buildATSResume({ resumeId = null, jdId = null, resumeText = '', candidateName = '', contactLine = '' } = {}) {
  return apiFetch('/resume/ats-export', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({
      resume_id: resumeId,
      jd_id: jdId,
      resume_text: resumeText,
      candidate_name: candidateName,
      contact_line: contactLine,
    }),
  });
}

export function runMatch(resumeId, jdId) {
  return apiFetch('/match', {
    method: 'POST',
    body: JSON.stringify({ resume_id: resumeId, jd_id: jdId }),
  });
}

export function deepFitCritique({ resumeId, jdId }) {
  return apiFetch('/match/deep-critique', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({ resume_id: resumeId, jd_id: jdId }),
  });
}

// ── Live Jobs & Internships ──

export function listLiveJobs({
  q = '',
  location = 'all',
  type = 'all',
  company = '',
  sort = 'match',
  limit = 60,
  resumeId = '',
  refresh = false,
} = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (location) params.set('location', location);
  if (type) params.set('type', type);
  if (company) params.set('company', company);
  if (sort) params.set('sort', sort);
  if (limit) params.set('limit', String(limit));
  if (resumeId) params.set('resume_id', resumeId);
  if (refresh) params.set('refresh', '1');
  return apiFetch(`/jobs?${params.toString()}`, { timeoutMs: 45_000 });
}

export function lookupCompanyBoard({ provider = 'greenhouse', slug }) {
  const params = new URLSearchParams({ provider, slug });
  return apiFetch(`/jobs/company?${params.toString()}`, { timeoutMs: 25_000 });
}

export function prepareJobMatch(jobPayload) {
  return apiFetch('/jobs/prepare-match', {
    method: 'POST',
    timeoutMs: 30_000,
    body: JSON.stringify(jobPayload),
  });
}

export function generateCoverLetter({ resumeId = null, jdId = null, resumeText = '', jdText = '', company = '', role = '', tone = 'confident' } = {}) {
  return apiFetch('/cover-letter', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({
      resume_id: resumeId,
      jd_id: jdId,
      resume_text: resumeText,
      jd_text: jdText,
      company,
      role,
      tone,
    }),
  });
}

// ── Interview ──

export function listInterviewSessions() {
  return apiFetch('/interview/sessions');
}

export function deleteInterviewSession(sessionId) {
  return apiFetch(`/interview/sessions/${sessionId}`, { method: 'DELETE' });
}

export function startInterview(jdId = null, customTopic = null, options = {}) {
  return apiFetch('/interview/start', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({
      jd_id: jdId,
      custom_topic: customTopic,
      difficulty: options.difficulty || 'mid',
      interview_type: options.interviewType || 'mixed',
    }),
  });
}

export function respondInterview(sessionId, answer) {
  return apiFetch('/interview/respond', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({ session_id: sessionId, answer }),
  });
}

export function getInterviewFeedback(sessionId) {
  return apiFetch('/interview/feedback', {
    method: 'POST',
    timeoutMs: 45_000,
    body: JSON.stringify({ session_id: sessionId }),
  });
}

// ── Skill Gaps ──

export function getSkillGaps() {
  return apiFetch('/skill-gaps');
}

// ── Peers (Phase 4 Matchmaking) ──

export function getMyPeerProfile() {
  return apiFetch('/peers/me');
}

export function savePeerProfile(profileData) {
  return apiFetch('/peers/profile', {
    method: 'POST',
    body: JSON.stringify(profileData),
  });
}

export function listPeers() {
  return apiFetch('/peers');
}

export function sendPeerRequest(receiverId, message) {
  return apiFetch('/peers/connect', {
    method: 'POST',
    body: JSON.stringify({ receiver_id: receiverId, message }),
  });
}

export function listPeerRequests() {
  return apiFetch('/peers/requests');
}

export function respondPeerRequest(requestId, status) {
  return apiFetch(`/peers/requests/${requestId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}
