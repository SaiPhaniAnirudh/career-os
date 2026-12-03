// ─── Career OS: Interview Page (Chat UI with Voice) ───
import {
  startInterview,
  respondInterview,
  getInterviewFeedback,
  listInterviewSessions,
  deleteInterviewSession,
  listJDs,
} from '../api.js';
import { showToast } from '../components/toast.js';
import { showModal } from '../components/modal.js';
import { escapeHtml, escapeAttr, formatShortDate, downloadTextFile, formatSafeMarkdown } from '../utils/sanitize.js';
import { getPreferences } from '../utils/preferences.js';

export function renderInterview(container) {
  let sessionId = null;
  let transcript = [];
  let isLoading = false;
  let isSpeechEnabled = true;
  let isListening = false;
  let recognition = null;

  // Check if navigated from Skill Gaps with ?topic=...
  const hashParts = (window.location.hash || '').split('?');
  const initialTopic = hashParts.length > 1
    ? (new URLSearchParams(hashParts[1]).get('topic') || '').trim()
    : '';

  container.innerHTML = `
    <div class="interview-container">
      <div class="interview-header">
        <div>
          <div style="display:flex;align-items:center;gap:var(--space-2);flex-wrap:wrap">
            <h1 style="margin:0">Mock Interview</h1>
            <span id="interview-q-pill" class="badge badge-screening" style="display:none;font-family:var(--font-mono)">Q1</span>
          </div>
          <p style="color:var(--text-secondary)">Practice technical &amp; behavioral interviews with real-time AI voice &amp; feedback</p>
        </div>
        <div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:center">
          <button type="button" class="btn btn-ghost btn-sm" id="whiteboard-btn" title="Open Interactive System Design Whiteboard">
            📐 Whiteboard
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="speech-toggle-btn" title="Toggle AI voice reading questions aloud">
            🔊 AI Voice: On
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="history-btn">
            📜 Past Sessions
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="feedback-btn" style="display:none">
            📝 Get Feedback
          </button>
          <button type="button" class="btn btn-primary btn-sm" id="start-btn">
            🎤 Start Interview
          </button>
        </div>
      </div>

      <div class="interview-messages" id="interview-messages">
        <div class="empty-state">
          <div class="empty-state-icon">🎤</div>
          <h3>Ready to practice?</h3>
          <p>Start a mock interview tailored to your target job description, role, or skill gap. The AI interviewer asks questions aloud and delivers structured feedback.</p>
          <div style="margin-top:var(--space-4);display:flex;gap:var(--space-3);justify-content:center;flex-wrap:wrap">
            <button type="button" class="btn btn-primary" id="start-empty-btn">
              ${initialTopic ? `🎤 Practice "${escapeHtml(initialTopic)}"` : '🎤 Choose Topic & Start'}
            </button>
          </div>
        </div>
      </div>

      <div class="interview-input-area" id="interview-input-area" style="display:none">
        <textarea class="input" id="interview-answer" rows="1"
          placeholder="Type or speak your answer... (Enter to send, Shift+Enter for newline)" style="resize:none;min-height:44px"></textarea>
        <button class="btn btn-secondary" id="mic-btn" type="button" title="Speak your answer (Speech-to-Text)" aria-label="Toggle microphone dictation" style="padding:0 var(--space-4);min-width:48px;display:flex;align-items:center;justify-content:center">
          🎙️
        </button>
        <button type="button" class="btn btn-primary" id="send-btn" disabled>
          Send
        </button>
      </div>

      <div id="interview-feedback-container"></div>
    </div>
  `;

  const messagesEl = container.querySelector('#interview-messages');
  const inputArea = container.querySelector('#interview-input-area');
  const answerInput = container.querySelector('#interview-answer');
  const sendBtn = container.querySelector('#send-btn');
  const startBtn = container.querySelector('#start-btn');
  const startEmptyBtn = container.querySelector('#start-empty-btn');
  const feedbackBtn = container.querySelector('#feedback-btn');
  const historyBtn = container.querySelector('#history-btn');
  const speechToggleBtn = container.querySelector('#speech-toggle-btn');
  const whiteboardBtn = container.querySelector('#whiteboard-btn');
  const micBtn = container.querySelector('#mic-btn');
  const feedbackContainer = container.querySelector('#interview-feedback-container');

  whiteboardBtn?.addEventListener('click', () => {
    openSystemDesignWhiteboard();
  });

  speechToggleBtn?.addEventListener('click', () => {
    isSpeechEnabled = !isSpeechEnabled;
    speechToggleBtn.textContent = isSpeechEnabled ? '🔊 AI Voice: On' : '🔇 AI Voice: Off';
    if (!isSpeechEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  });

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      let finalTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          finalTranscript += event.results[i][0].transcript;
        }
      }
      if (finalTranscript) {
        answerInput.value = (answerInput.value + ' ' + finalTranscript).trim();
        answerInput.style.height = Math.min(answerInput.scrollHeight, 150) + 'px';
        sendBtn.disabled = !answerInput.value.trim();
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed') {
        showToast('Microphone access denied. Please grant permission in browser.', 'warning');
      }
      stopListening();
    };

    recognition.onend = () => {
      if (isListening) stopListening();
    };

    micBtn?.addEventListener('click', () => {
      if (isListening) stopListening();
      else startListening();
    });
  } else if (micBtn) {
    micBtn.title = 'Speech recognition not supported in this browser';
    micBtn.style.opacity = '0.5';
    micBtn.addEventListener('click', () => {
      showToast('Speech recognition is not supported in this browser. Please use Chrome or Edge.', 'info');
    });
  }

  function startListening() {
    if (!recognition) return;
    try {
      recognition.start();
      isListening = true;
      if (micBtn) {
        micBtn.style.background = 'var(--danger-bg)';
        micBtn.style.borderColor = 'var(--danger)';
        micBtn.innerHTML = '<span style="animation:pulse 1s infinite">🔴</span>';
      }
      showToast('Listening... speak your answer.', 'info');
    } catch (e) {
      console.warn('Speech start error:', e);
    }
  }

  function stopListening() {
    try {
      recognition?.stop();
    } catch {
      // Ignore stop error if not active
    }
    isListening = false;
    if (micBtn) {
      micBtn.style.background = '';
      micBtn.style.borderColor = '';
      micBtn.innerHTML = '🎙️';
    }
  }

  function speakQuestion(text) {
    if (!isSpeechEnabled || !('speechSynthesis' in window)) return;
    try {
      const prefs = getPreferences();
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = Math.max(0.75, Math.min(1.5, Number(prefs.ttsRate) || 1.0));
      utterance.pitch = 1.0;
      const voices = window.speechSynthesis.getVoices();
      const preferredVoice =
        (prefs.ttsVoice && voices.find(v => v.name === prefs.ttsVoice)) ||
        voices.find(v => v.lang.startsWith('en') && (v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha')));
      if (preferredVoice) utterance.voice = preferredVoice;
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn('Speech synthesis error:', e);
    }
  }

  answerInput.addEventListener('input', () => {
    answerInput.style.height = 'auto';
    answerInput.style.height = Math.min(answerInput.scrollHeight, 150) + 'px';
    sendBtn.disabled = !answerInput.value.trim();
  });

  answerInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (answerInput.value.trim()) handleSend();
    }
  });

  startBtn.addEventListener('click', () => promptStartModal(initialTopic));
  startEmptyBtn?.addEventListener('click', () => promptStartModal(initialTopic));

  historyBtn.addEventListener('click', async () => {
    try {
      historyBtn.disabled = true;
      const sessions = await listInterviewSessions();
      showHistoryModal(sessions);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      historyBtn.disabled = false;
    }
  });

  async function promptStartModal(prefillTopic = '') {
    let savedJds = [];
    try {
      savedJds = await listJDs();
    } catch {
      savedJds = [];
    }

    const modal = showModal({
      title: 'Start Mock Interview',
      bodyHTML: `
        <div class="input-group">
          <label for="interview-role-input">Target Role or Focus Topic</label>
          <input class="input" id="interview-role-input" value="${escapeAttr(prefillTopic)}"
            placeholder="e.g. Senior React Engineer, System Design, Kubernetes...">
          <span style="font-size:var(--text-xs);color:var(--text-tertiary);margin-top:var(--space-1)">
            Leave blank for a general software engineering interview, or select a saved JD below.
          </span>
        </div>

        ${savedJds.length > 0 ? `
          <div class="input-group">
            <label for="interview-jd-select">Tailor to Saved Job Description (Optional)</label>
            <select class="input" id="interview-jd-select">
              <option value="">None (use topic above)</option>
              ${savedJds.map((j, idx) => {
                const label = (j.raw_text || '').split('\n')[0].trim().slice(0, 50) || `Job Description #${idx + 1}`;
                return `<option value="${escapeAttr(j.id)}">${escapeHtml(formatShortDate(j.created_at))} — ${escapeHtml(label)}</option>`;
              }).join('')}
            </select>
          </div>
        ` : ''}

        <div class="grid-2">
          <div class="input-group">
            <label for="interview-type-select">Interview Focus</label>
            <select class="input" id="interview-type-select">
              <option value="mixed" selected>Mixed (Technical + Behavioral)</option>
              <option value="technical">Technical / Coding Concepts</option>
              <option value="system_design">System Design &amp; Architecture</option>
              <option value="behavioral">Behavioral (STAR)</option>
            </select>
          </div>
          <div class="input-group">
            <label for="interview-diff-select">Seniority Level</label>
            <select class="input" id="interview-diff-select">
              <option value="junior">Junior / Entry</option>
              <option value="mid" selected>Mid-Level</option>
              <option value="senior">Senior</option>
              <option value="staff">Staff / Principal</option>
            </select>
          </div>
        </div>
      `,
      confirmText: 'Begin Session',
      onConfirm: async (close) => {
        const topic = modal.body.querySelector('#interview-role-input')?.value.trim() || null;
        const jdId = modal.body.querySelector('#interview-jd-select')?.value || null;
        const interviewType = modal.body.querySelector('#interview-type-select')?.value || 'mixed';
        const difficulty = modal.body.querySelector('#interview-diff-select')?.value || 'mid';
        close();
        await launchInterview(jdId, topic, { interviewType, difficulty });
      },
    });
  }

  async function launchInterview(jdId, customTopic, options = {}) {
    startBtn.disabled = true;
    startBtn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> Starting...';

    try {
      const session = await startInterview(jdId, customTopic, options);
      loadSessionIntoView(session, true);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      startBtn.disabled = false;
      startBtn.textContent = sessionId ? '🔄 New Interview' : '🎤 Start Interview';
    }
  }

  function loadSessionIntoView(session, speakLatest = false) {
    sessionId = session.id;
    transcript = Array.isArray(session.transcript) ? [...session.transcript] : [];
    messagesEl.innerHTML = '';
    inputArea.style.display = 'flex';
    feedbackBtn.style.display = 'inline-flex';
    startBtn.textContent = '🔄 New Interview';
    renderMessages();

    if (session.feedback?.summary) {
      renderFeedbackCard(session.feedback);
    } else {
      feedbackContainer.innerHTML = '';
    }

    answerInput.focus();
    if (speakLatest) {
      const firstQ = transcript.find(t => t.role === 'interviewer');
      if (firstQ) speakQuestion(firstQ.content);
    }
  }

  sendBtn.addEventListener('click', handleSend);

  async function handleSend() {
    stopListening();
    const answer = answerInput.value.trim();
    if (!answer || !sessionId || isLoading) return;

    isLoading = true;
    sendBtn.disabled = true;
    answerInput.value = '';
    answerInput.style.height = 'auto';

    // Optimistic append — rolled back if API call fails
    transcript.push({ role: 'candidate', content: answer });
    renderMessages();
    showTypingIndicator();

    try {
      const updated = await respondInterview(sessionId, answer);
      transcript = updated.transcript || transcript;
      removeTypingIndicator();
      renderMessages();
      answerInput.focus();
      const lastQ = transcript.filter(t => t.role === 'interviewer').slice(-1)[0];
      if (lastQ) speakQuestion(lastQ.content);
    } catch (err) {
      removeTypingIndicator();
      transcript.pop();
      renderMessages();
      answerInput.value = answer;
      answerInput.style.height = Math.min(answerInput.scrollHeight, 150) + 'px';
      showToast(err.message, 'error');
    } finally {
      isLoading = false;
      sendBtn.disabled = !answerInput.value.trim();
    }
  }

  function renderFeedbackCard(feedbackObj) {
    const feedback = typeof feedbackObj === 'string' ? { summary: feedbackObj } : (feedbackObj || {});
    const feedbackText = feedback.summary || 'No feedback available.';
    const overall = feedback.overall_score;
    const dims = feedback.dimensions || null;

    const dimLabels = [
      ['technical_depth', 'Technical Depth'],
      ['problem_solving', 'Problem Solving'],
      ['communication', 'Communication'],
      ['star_structure', 'STAR Structure'],
    ];

    feedbackContainer.innerHTML = `
      <div class="glass-card-static interview-feedback slide-up">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-3);flex-wrap:wrap;gap:var(--space-2)">
          <div style="display:flex;align-items:center;gap:var(--space-3);flex-wrap:wrap">
            <h3 style="margin:0">📝 AI Interview Feedback</h3>
            ${typeof overall === 'number' ? `
              <span class="badge ${overall >= 75 ? 'badge-offer' : overall >= 55 ? 'badge-interview' : 'badge-rejected'}" style="font-size:var(--text-xs);font-weight:700">
                Overall: ${overall}/100
              </span>
            ` : ''}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="export-transcript-btn">
            📥 Export Transcript (.md)
          </button>
        </div>
        ${dims ? `
          <div class="grid-2" style="margin-bottom:var(--space-4);background:var(--bg-input);padding:var(--space-3);border-radius:var(--radius-md);border:1px solid var(--border-subtle)">
            ${dimLabels.map(([key, label]) => {
              const val = Number(dims[key]) || 0;
              const pct = Math.min(100, Math.round((val / 5) * 100));
              return `
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px">
                    <span style="color:var(--text-secondary)">${label}</span>
                    <strong style="color:var(--text-primary)">${val}/5</strong>
                  </div>
                  <div style="height:5px;background:rgba(255,255,255,0.08);border-radius:var(--radius-full);overflow:hidden">
                    <div style="height:100%;width:${pct}%;background:linear-gradient(90deg, var(--accent-start), var(--accent-end))"></div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : ''}
        <div class="interview-feedback-content">${formatSafeMarkdown(feedbackText)}</div>
      </div>
    `;

    feedbackContainer.querySelector('#export-transcript-btn')?.addEventListener('click', () => {
      downloadInterviewTranscript(sessionId, transcript, feedbackText);
    });
  }

  feedbackBtn.addEventListener('click', async () => {
    if (!sessionId) return;
    feedbackBtn.disabled = true;
    feedbackBtn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> Generating...';

    try {
      const result = await getInterviewFeedback(sessionId);
      renderFeedbackCard(result.feedback || { summary: 'No feedback available.' });
      feedbackContainer.scrollIntoView({ behavior: 'smooth' });
      showToast('Feedback generated!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      feedbackBtn.disabled = false;
      feedbackBtn.innerHTML = '📝 Get Feedback';
    }
  });

  function renderMessages() {
    const qPill = container.querySelector('#interview-q-pill');
    const qCount = transcript.filter(t => t.role === 'interviewer').length;
    if (qPill) {
      if (qCount > 0) {
        qPill.style.display = 'inline-flex';
        qPill.textContent = `Question #${qCount}`;
      } else {
        qPill.style.display = 'none';
      }
    }

    messagesEl.innerHTML = transcript.map(msg => {
      const isInterviewer = msg.role === 'interviewer';
      return `
        <div class="chat-bubble ${isInterviewer ? 'chat-bubble-interviewer' : 'chat-bubble-candidate'}">
          <div class="chat-bubble-role">${isInterviewer ? '🤖 Interviewer' : '👤 You'}</div>
          <div style="white-space:pre-wrap">${escapeHtml(msg.content)}</div>
        </div>
      `;
    }).join('');

    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function showTypingIndicator() {
    const indicator = document.createElement('div');
    indicator.className = 'chat-bubble chat-bubble-interviewer';
    indicator.id = 'typing-indicator';
    indicator.innerHTML = `
      <div class="chat-bubble-role">🤖 Interviewer</div>
      <div class="typing-indicator">
        <span></span><span></span><span></span>
      </div>
    `;
    messagesEl.appendChild(indicator);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function removeTypingIndicator() {
    messagesEl.querySelector('#typing-indicator')?.remove();
  }

  function showHistoryModal(sessions) {
    if (!sessions || sessions.length === 0) {
      showModal({
        title: 'Past Interview Sessions',
        bodyHTML: '<div style="padding:var(--space-4);text-align:center;color:var(--text-tertiary)">No previous interview sessions found.</div>',
        confirmText: 'Close',
        hideCancel: true,
      });
      return;
    }

    const itemsHTML = sessions.map((s, idx) => {
      const date = new Date(s.created_at).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      });
      const firstQ = (s.transcript || []).find(t => t.role === 'interviewer')?.content || 'Mock Interview';
      const titleLabel = s.title || firstQ;
      const questionCount = (s.transcript || []).filter(t => t.role === 'interviewer').length;
      const hasFeedback = !!s.feedback?.summary;
      const scorePill = typeof s.feedback?.overall_score === 'number'
        ? ` · 🏆 ${s.feedback.overall_score}/100`
        : '';

      return `
        <div class="session-history-card" data-session-id="${escapeAttr(s.id)}" style="padding:var(--space-3);background:rgba(255,255,255,0.03);border:1px solid var(--border-subtle);border-radius:var(--radius-md);margin-bottom:var(--space-3)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:var(--space-1);gap:var(--space-2)">
            <span style="font-weight:var(--weight-semibold);font-size:var(--text-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
              ${escapeHtml(titleLabel.slice(0, 65))}${titleLabel.length > 65 ? '...' : ''}
            </span>
            <span style="font-size:var(--text-xs);color:var(--text-tertiary);flex-shrink:0">${escapeHtml(date)}</span>
          </div>
          <div style="font-size:var(--text-xs);color:var(--text-secondary);margin-bottom:var(--space-2)">
            ${s.difficulty ? `${escapeHtml(s.difficulty.toUpperCase())} · ` : ''}Questions: ${questionCount} · ${hasFeedback ? `✅ Feedback Ready${scorePill}` : 'In Progress'}
          </div>
          ${hasFeedback ? `
            <div style="font-size:var(--text-xs);background:rgba(0,0,0,0.3);padding:var(--space-2);border-radius:var(--radius-sm);color:var(--text-secondary);line-height:var(--leading-normal);margin-bottom:var(--space-2)">
              ${escapeHtml(s.feedback.summary.slice(0, 180))}${s.feedback.summary.length > 180 ? '...' : ''}
            </div>
          ` : ''}
          <div style="display:flex;gap:var(--space-2);justify-content:flex-end">
            <button type="button" class="btn btn-secondary btn-sm open-session-btn" data-idx="${idx}" style="font-size:11px;padding:2px 10px">
              Open / Resume
            </button>
            <button type="button" class="btn btn-ghost btn-sm delete-session-btn" data-id="${escapeAttr(s.id)}" style="font-size:11px;padding:2px 8px;color:var(--danger)">
              🗑️
            </button>
          </div>
        </div>
      `;
    }).join('');

    const modal = showModal({
      title: 'Past Interview Sessions',
      bodyHTML: `<div style="max-height:420px;overflow-y:auto;padding-right:var(--space-2)">${itemsHTML}</div>`,
      confirmText: 'Close',
      hideCancel: true,
    });

    modal.body.querySelectorAll('.open-session-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const s = sessions[Number(btn.dataset.idx)];
        if (s) {
          loadSessionIntoView(s, false);
          modal.close();
          showToast('Session loaded', 'info');
        }
      });
    });

    modal.body.querySelectorAll('.delete-session-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        try {
          await deleteInterviewSession(id);
          btn.closest('.session-history-card')?.remove();
          if (sessionId === id) {
            sessionId = null;
          }
          showToast('Session deleted', 'success');
        } catch (err) {
          btn.disabled = false;
          showToast(err.message, 'error');
        }
      });
    });
  }

  // Cleanup hook called by router when navigating away
  return () => {
    stopListening();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };
}

function downloadInterviewTranscript(sessionId, transcript, feedbackText) {
  const dateStr = new Date().toISOString().split('T')[0];
  const transcriptLines = (transcript || []).map(t => {
    const speaker = t.role === 'interviewer' ? '🤖 Interviewer (AI)' : '👤 Candidate (You)';
    return `### ${speaker}\n${t.content}\n`;
  }).join('\n');

  const md = `# Career OS — Mock Interview Transcript & Feedback
Date: ${new Date().toLocaleString()}
Session ID: ${sessionId || 'active-session'}

## AI Feedback Summary
${feedbackText || 'No feedback requested.'}

## Conversation Transcript
${transcriptLines || 'No conversation recorded.'}

---
*Report generated by Career OS Mock Interview Engine.*
`;

  downloadTextFile(`career-os-interview-${dateStr}.md`, md, 'text/markdown;charset=utf-8;');
}

function openSystemDesignWhiteboard() {
  const modal = showModal({
    title: '📐 System Design & Architecture Whiteboard',
    confirmText: 'Done',
    cancelText: 'Close',
    onConfirm: (close) => close(),
    bodyHTML: `
      <div style="display:flex;flex-direction:column;gap:var(--space-3);min-width:280px;max-width:840px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:var(--space-2);background:var(--bg-input);padding:var(--space-2) var(--space-3);border-radius:var(--radius-md);border:1px solid var(--border-subtle)">
          <div style="display:flex;gap:4px;flex-wrap:wrap" id="wb-tools">
            <button type="button" class="btn btn-primary btn-sm wb-tool-btn" data-tool="pen" style="font-size:11px;padding:3px 8px">✏️ Pen</button>
            <button type="button" class="btn btn-ghost btn-sm wb-tool-btn" data-tool="box" style="font-size:11px;padding:3px 8px">🔲 Service</button>
            <button type="button" class="btn btn-ghost btn-sm wb-tool-btn" data-tool="db" style="font-size:11px;padding:3px 8px">🛢️ Database</button>
            <button type="button" class="btn btn-ghost btn-sm wb-tool-btn" data-tool="arrow" style="font-size:11px;padding:3px 8px">➡️ Arrow</button>
            <button type="button" class="btn btn-ghost btn-sm wb-tool-btn" data-tool="text" style="font-size:11px;padding:3px 8px">🔤 Label</button>
          </div>

          <div style="display:flex;gap:var(--space-2);align-items:center;flex-wrap:wrap">
            <select class="input" id="wb-color" style="font-size:11px;padding:2px 24px 2px 6px;width:90px">
              <option value="#ffffff" selected>White</option>
              <option value="#8b5cf6">Purple</option>
              <option value="#10b981">Green</option>
              <option value="#06b6d4">Cyan</option>
              <option value="#f43f5e">Red</option>
            </select>
            <button type="button" class="btn btn-ghost btn-sm" id="wb-undo-btn" style="font-size:11px;padding:3px 8px">↩️ Undo</button>
            <button type="button" class="btn btn-ghost btn-sm" id="wb-clear-btn" style="font-size:11px;padding:3px 8px">🧹 Clear</button>
            <button type="button" class="btn btn-secondary btn-sm" id="wb-save-btn" style="font-size:11px;padding:3px 8px">💾 Export PNG</button>
          </div>
        </div>

        <div id="wb-label-bar" style="display:none;gap:var(--space-2);align-items:center;background:var(--bg-input);padding:var(--space-2);border-radius:var(--radius-sm);border:1px solid var(--border-accent)">
          <input class="input" id="wb-label-input" placeholder="Enter node label (e.g. Redis Cache, API Gateway)..." style="flex:1;font-size:12px;padding:4px 8px">
          <button type="button" class="btn btn-primary btn-sm" id="wb-label-place" style="font-size:11px">Place Label</button>
          <button type="button" class="btn btn-ghost btn-sm" id="wb-label-cancel" style="font-size:11px">Cancel</button>
        </div>

        <div style="position:relative;width:100%;border-radius:var(--radius-md);overflow:hidden;border:1px solid var(--border-subtle)">
          <canvas id="design-canvas" width="800" height="440" style="background:#0f1117;background-image:radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px);background-size:20px 20px;display:block;width:100%;cursor:crosshair;touch-action:none"></canvas>
        </div>
        <div style="font-size:10.5px;color:var(--text-tertiary);text-align:right">
          Tip: Sketch microservices, load balancers, caches, and queues while answering questions.
        </div>
      </div>
    `,
  });

  const modalContent = modal.overlay.querySelector('.modal-content');
  if (modalContent) {
    modalContent.style.maxWidth = '880px';
    modalContent.style.width = '95vw';
  }

  const modalEl = modal.body;
  const canvas = modalEl.querySelector('#design-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  const labelBar = modalEl.querySelector('#wb-label-bar');
  const labelInput = modalEl.querySelector('#wb-label-input');
  const labelPlaceBtn = modalEl.querySelector('#wb-label-place');
  const labelCancelBtn = modalEl.querySelector('#wb-label-cancel');

  let currentTool = 'pen';
  let currentColor = '#ffffff';
  let isDrawing = false;
  let startX = 0;
  let startY = 0;
  let snapshot = null;
  let pendingLabelPos = null;
  const history = [];

  function pushHistory() {
    history.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (history.length > 25) history.shift();
  }

  modalEl.querySelectorAll('.wb-tool-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      modalEl.querySelectorAll('.wb-tool-btn').forEach(b => {
        b.classList.remove('btn-primary');
        b.classList.add('btn-ghost');
      });
      btn.classList.remove('btn-ghost');
      btn.classList.add('btn-primary');
      currentTool = btn.dataset.tool;
      if (currentTool !== 'text') {
        labelBar.style.display = 'none';
      }
    });
  });

  modalEl.querySelector('#wb-color')?.addEventListener('change', (e) => {
    currentColor = e.target.value;
  });

  function getPos(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  function start(e) {
    const pos = getPos(e);
    startX = pos.x;
    startY = pos.y;

    if (currentTool === 'text') {
      pendingLabelPos = pos;
      labelBar.style.display = 'flex';
      labelInput.value = '';
      labelInput.focus();
      return;
    }

    pushHistory();
    isDrawing = true;
    snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = currentColor;
    ctx.fillStyle = currentColor;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (currentTool === 'pen') {
      ctx.beginPath();
      ctx.moveTo(startX, startY);
    }
  }

  function placeLabelText() {
    const label = labelInput.value.trim();
    if (label && pendingLabelPos) {
      pushHistory();
      ctx.fillStyle = currentColor;
      ctx.font = '14px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(label, pendingLabelPos.x, pendingLabelPos.y);
    }
    labelBar.style.display = 'none';
    pendingLabelPos = null;
  }

  labelPlaceBtn?.addEventListener('click', placeLabelText);
  labelCancelBtn?.addEventListener('click', () => {
    labelBar.style.display = 'none';
    pendingLabelPos = null;
  });
  labelInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      placeLabelText();
    }
  });

  function draw(e) {
    if (!isDrawing) return;
    const pos = getPos(e);

    if (currentTool === 'pen') {
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
    } else if (currentTool === 'box') {
      ctx.putImageData(snapshot, 0, 0);
      ctx.strokeRect(startX, startY, pos.x - startX, pos.y - startY);
    } else if (currentTool === 'db') {
      ctx.putImageData(snapshot, 0, 0);
      const rx = Math.max(8, Math.abs(pos.x - startX) / 2);
      const ry = 12;
      const cx = (startX + pos.x) / 2;
      const topY = Math.min(startY, pos.y);
      const botY = Math.max(startY, pos.y);

      ctx.beginPath();
      ctx.ellipse(cx, topY, rx, ry, 0, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx - rx, topY);
      ctx.lineTo(cx - rx, botY);
      ctx.moveTo(cx + rx, topY);
      ctx.lineTo(cx + rx, botY);
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(cx, botY, rx, ry, 0, 0, Math.PI);
      ctx.stroke();
    } else if (currentTool === 'arrow') {
      ctx.putImageData(snapshot, 0, 0);
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();

      const angle = Math.atan2(pos.y - startY, pos.x - startX);
      const headLen = 10;
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(pos.x - headLen * Math.cos(angle - Math.PI / 6), pos.y - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(pos.x - headLen * Math.cos(angle + Math.PI / 6), pos.y - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    }
  }

  function stop() {
    isDrawing = false;
  }

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', draw);
  canvas.addEventListener('mouseup', stop);
  canvas.addEventListener('mouseleave', stop);

  canvas.addEventListener('touchstart', (e) => { e.preventDefault(); start(e); }, { passive: false });
  canvas.addEventListener('touchmove', (e) => { e.preventDefault(); draw(e); }, { passive: false });
  canvas.addEventListener('touchend', stop);

  modalEl.querySelector('#wb-undo-btn')?.addEventListener('click', () => {
    if (history.length > 0) {
      ctx.putImageData(history.pop(), 0, 0);
    }
  });

  modalEl.querySelector('#wb-clear-btn')?.addEventListener('click', () => {
    pushHistory();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    showToast('Canvas cleared (Undo available)', 'info');
  });

  modalEl.querySelector('#wb-save-btn')?.addEventListener('click', () => {
    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `system-design-architecture-${new Date().toISOString().split('T')[0]}.png`;
    a.click();
    showToast('Diagram exported as PNG!', 'success');
  });
}
