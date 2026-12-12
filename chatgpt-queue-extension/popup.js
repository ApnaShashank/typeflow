const tabQueue = document.getElementById('tabQueue');
const tabTemplate = document.getElementById('tabTemplate');
const panelQueue = document.getElementById('panelQueue');
const panelTemplate = document.getElementById('panelTemplate');

const questionsInput = document.getElementById('questionsInput');
const questionCount = document.getElementById('questionCount');
const minScrollSec = document.getElementById('minScrollSec');
const maxScrollSec = document.getElementById('maxScrollSec');
const humanMouse = document.getElementById('humanMouse');
const speedButtons = Array.from(document.querySelectorAll('.speed-pill'));
let selectedSpeed = 'slow';

const statusBadge = document.getElementById('statusBadge');
const progressText = document.getElementById('progressText');
const progressPct = document.getElementById('progressPct');
const progressBar = document.getElementById('progressBar');
const statusMessage = document.getElementById('statusMessage');

const btnStart = document.getElementById('btnStart');
const btnPause = document.getElementById('btnPause');
const btnStop = document.getElementById('btnStop');

const genCount = document.getElementById('genCount');
const genTopic = document.getElementById('genTopic');
const templatePreview = document.getElementById('templatePreview');
const btnCopyTemplate = document.getElementById('btnCopyTemplate');

function parseQuestions(raw) {
  return (raw || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\d+[\.\)\-:]\s*/, '').trim())
    .filter((line) => line.length > 0 && line !== '---');
}

function buildGeneratorPrompt() {
  const count = Math.max(5, Math.min(100, Number(genCount.value) || 25));
  const topic = (genTopic.value || '').trim();
  const topicPart = topic ? ` about "${topic}"` : ' across everyday coding, technology, and general curiosity topics';

  return `Generate ${count} natural, realistic questions${topicPart} that a real human would ask ChatGPT.

Strict formatting rules:
- Output ONLY the questions, one question per line.
- Do NOT add numbering (no 1., 2., bullets) or intro/outro text.
- Vary the length and tone naturally (some short, some detailed).
- Make every question distinct and conversational.`;
}

function refreshTemplate() {
  templatePreview.value = buildGeneratorPrompt();
}

function switchTab(tab) {
  const isQueue = tab === 'queue';
  tabQueue.classList.toggle('active', isQueue);
  tabTemplate.classList.toggle('active', !isQueue);
  panelQueue.classList.toggle('active', isQueue);
  panelTemplate.classList.toggle('active', !isQueue);
}

tabQueue.addEventListener('click', () => switchTab('queue'));
tabTemplate.addEventListener('click', () => switchTab('template'));
genCount.addEventListener('input', refreshTemplate);
genTopic.addEventListener('input', refreshTemplate);

btnCopyTemplate.addEventListener('click', async () => {
  await navigator.clipboard.writeText(templatePreview.value);
  btnCopyTemplate.textContent = 'Copied!';
  setTimeout(() => {
    btnCopyTemplate.textContent = 'Copy Prompt Template';
  }, 1500);
});

function applySpeedSelection(mode) {
  selectedSpeed = mode || 'slow';
  for (const btn of speedButtons) {
    btn.classList.toggle('active', btn.dataset.speed === selectedSpeed);
  }
}

for (const btn of speedButtons) {
  btn.addEventListener('click', () => {
    applySpeedSelection(btn.dataset.speed);
    saveDraft();
  });
}

function saveDraft() {
  const list = parseQuestions(questionsInput.value);
  questionCount.textContent = `${list.length} question${list.length === 1 ? '' : 's'}`;
  chrome.storage.local.set({
    draftRaw: questionsInput.value,
    minScrollSec: Number(minScrollSec.value) || 5,
    maxScrollSec: Number(maxScrollSec.value) || 15,
    typingSpeedMode: selectedSpeed,
    humanMouse: humanMouse.checked,
  });
}

questionsInput.addEventListener('input', saveDraft);
minScrollSec.addEventListener('change', saveDraft);
maxScrollSec.addEventListener('change', saveDraft);
humanMouse.addEventListener('change', saveDraft);

function renderState(state) {
  const st = state?.status || 'idle';
  const total = state?.total || 0;
  const done = state?.completed || 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  statusBadge.textContent = st.toUpperCase();
  statusBadge.className = 'badge ' + (
    st === 'running' ? 'running'
      : st === 'paused' ? 'paused'
      : st === 'completed' ? 'completed'
      : st === 'error' ? 'error'
      : 'idle'
  );

  progressText.textContent = `${done} / ${total} completed`;
  progressPct.textContent = `${pct}%`;
  progressBar.style.width = `${pct}%`;
  statusMessage.textContent = state?.message || 'Open chatgpt.com and click Start.';

  const isActive = st === 'running' || st === 'paused';
  btnStart.disabled = st === 'running';
  btnStart.textContent = st === 'paused' ? 'Resume' : 'Start';
  btnPause.disabled = st !== 'running';
  btnStop.disabled = !isActive;
}

async function sendToActiveTab(payload) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (
    !tab ||
    !tab.id ||
    !tab.url ||
    (!tab.url.includes('chatgpt.com') && !tab.url.includes('chat.openai.com'))
  ) {
    statusMessage.textContent = 'Please open https://chatgpt.com/ (or ?temporary-chat=true) first.';
    return;
  }

  const dispatch = (allowInject) => {
    chrome.tabs.sendMessage(tab.id, payload, async (resp) => {
      if (chrome.runtime.lastError) {
        if (allowInject && chrome.scripting) {
          try {
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              files: ['content.js'],
            });
            dispatch(false);
            return;
          } catch (err) {
            statusMessage.textContent = `Could not connect to ChatGPT tab: ${err?.message || 'Refresh page and retry.'}`;
            return;
          }
        }
        statusMessage.textContent = 'Could not connect to ChatGPT tab. Refresh the page once and try again.';
        return;
      }
      if (resp && resp.state) {
        renderState(resp.state);
      }
    });
  };

  dispatch(true);
}

btnStart.addEventListener('click', () => {
  chrome.storage.local.get(['runnerState'], (res) => {
    if (res.runnerState?.status === 'paused') {
      void sendToActiveTab({ type: 'RESUME' });
      return;
    }
    const questions = parseQuestions(questionsInput.value);
    if (questions.length === 0) {
      statusMessage.textContent = 'Paste at least 1 question first.';
      return;
    }
    const minS = Math.max(2, Number(minScrollSec.value) || 5);
    const maxS = Math.max(minS, Number(maxScrollSec.value) || 15);
    void sendToActiveTab({
      type: 'START',
      questions,
      options: {
        minScrollSec: minS,
        maxScrollSec: maxS,
        typingSpeedMode: selectedSpeed,
        humanMouse: humanMouse.checked,
      },
    });
  });
});

btnPause.addEventListener('click', () => {
  void sendToActiveTab({ type: 'PAUSE' });
});

btnStop.addEventListener('click', () => {
  void sendToActiveTab({ type: 'STOP' });
});

chrome.storage.onChanged.addListener((changes) => {
  if (changes.runnerState) {
    renderState(changes.runnerState.newValue);
  }
});

// Initialize popup
refreshTemplate();
chrome.storage.local.get(
  ['draftRaw', 'minScrollSec', 'maxScrollSec', 'typingSpeedMode', 'humanMouse', 'runnerState'],
  (res) => {
    if (typeof res.draftRaw === 'string') {
      questionsInput.value = res.draftRaw;
      const list = parseQuestions(res.draftRaw);
      questionCount.textContent = `${list.length} question${list.length === 1 ? '' : 's'}`;
    }
    if (typeof res.minScrollSec === 'number') minScrollSec.value = String(res.minScrollSec);
    if (typeof res.maxScrollSec === 'number') maxScrollSec.value = String(res.maxScrollSec);
    if (typeof res.typingSpeedMode === 'string') applySpeedSelection(res.typingSpeedMode);
    if (typeof res.humanMouse === 'boolean') humanMouse.checked = res.humanMouse;
    if (res.runnerState) renderState(res.runnerState);
  }
);
