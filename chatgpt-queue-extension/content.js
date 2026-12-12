(() => {
  if (window.__promptflowLoaded) {
    return;
  }
  window.__promptflowLoaded = true;

  let stopRequested = false;
  let paused = false;
  let isLoopRunning = false;
  let resumeResolvers = [];

  // Visual cursor & click ripple overlay state
  let cursorEl = null;
  let cursorX = Math.round(window.innerWidth * 0.5);
  let cursorY = Math.round(window.innerHeight * 0.5);

  function ensureCursorOverlay() {
    if (cursorEl && document.body.contains(cursorEl)) return cursorEl;
    const el = document.createElement('div');
    el.id = 'promptflow-visual-cursor';
    // Real Windows-style arrow cursor SVG (tip at top-left 0,0)
    el.innerHTML = `
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,0.45));">
        <path d="M3 2L3 19.5L7.6 15.1L10.8 21.5L13.4 20.2L10.2 13.8L16.5 13.5L3 2Z" fill="#FFFFFF" stroke="#111318" stroke-width="1.6" stroke-linejoin="round"/>
      </svg>
    `;
    el.style.cssText = [
      'position: fixed',
      'left: 0',
      'top: 0',
      'width: 24px',
      'height: 24px',
      'pointer-events: none',
      'z-index: 2147483647',
      'transform: translate(-3px, -2px)',
      'transition: transform 0.07s ease',
    ].join(';');
    document.body.appendChild(el);
    cursorEl = el;
    el.style.left = `${cursorX}px`;
    el.style.top = `${cursorY}px`;
    return el;
  }

  function removeCursorOverlay() {
    if (cursorEl && cursorEl.parentNode) {
      cursorEl.parentNode.removeChild(cursorEl);
    }
    cursorEl = null;
  }

  function showClickRipple(x, y) {
    const ripple = document.createElement('div');
    ripple.style.cssText = [
      'position: fixed',
      `left: ${x}px`,
      `top: ${y}px`,
      'width: 8px',
      'height: 8px',
      'border-radius: 50%',
      'border: 2px solid rgba(124, 156, 255, 0.9)',
      'background: rgba(124, 156, 255, 0.22)',
      'pointer-events: none',
      'z-index: 2147483646',
      'transform: translate(-50%, -50%) scale(1)',
      'opacity: 1',
      'transition: transform 0.4s ease-out, opacity 0.4s ease-out',
    ].join(';');
    document.body.appendChild(ripple);
    requestAnimationFrame(() => {
      ripple.style.transform = 'translate(-50%, -50%) scale(3)';
      ripple.style.opacity = '0';
    });
    setTimeout(() => {
      if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
    }, 450);
  }

  // Cubic Bezier interpolation for natural human-like wrist arc & deceleration
  function cubicBezier(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  }

  async function moveMouseSmooth(targetX, targetY, enabled) {
    if (!enabled) return true;
    const el = ensureCursorOverlay();
    const startX = cursorX;
    const startY = cursorY;
    const dx = targetX - startX;
    const dy = targetY - startY;
    const dist = Math.hypot(dx, dy);

    // Slower, more natural steps scaled by distance
    const steps = Math.max(18, Math.min(48, Math.round(dist / 14) + randomInt(8, 16)));

    // Two asymmetric control points so curve wanders naturally instead of straight line
    const spread = Math.max(35, Math.min(140, dist * 0.35));
    const cp1x = startX + dx * (0.25 + Math.random() * 0.15) + randomInt(-spread, spread);
    const cp1y = startY + dy * (0.2 + Math.random() * 0.15) + randomInt(-spread, spread);
    const cp2x = startX + dx * (0.65 + Math.random() * 0.15) + randomInt(-spread * 0.7, spread * 0.7);
    const cp2y = startY + dy * (0.7 + Math.random() * 0.15) + randomInt(-spread * 0.7, spread * 0.7);

    for (let s = 1; s <= steps; s++) {
      if (stopRequested) return false;
      const linearT = s / steps;
      // Smooth ease-in-out (Fitts's law deceleration near target)
      const t = linearT < 0.5
        ? 4 * linearT * linearT * linearT
        : 1 - Math.pow(-2 * linearT + 2, 3) / 2;

      const jitter = linearT > 0.1 && linearT < 0.9 ? randomInt(-1, 1) : 0;
      cursorX = Math.max(4, Math.min(window.innerWidth - 4, Math.round(cubicBezier(startX, cp1x, cp2x, targetX, t) + jitter)));
      cursorY = Math.max(4, Math.min(window.innerHeight - 4, Math.round(cubicBezier(startY, cp1y, cp2y, targetY, t) + jitter)));

      el.style.left = `${cursorX}px`;
      el.style.top = `${cursorY}px`;

      const targetEl = document.elementFromPoint(cursorX, cursorY);
      if (targetEl) {
        targetEl.dispatchEvent(
          new MouseEvent('mousemove', {
            bubbles: true,
            clientX: cursorX,
            clientY: cursorY,
          })
        );
      }
      const ok = await sleepInterruptible(randomInt(16, 30));
      if (!ok) return false;
    }
    return true;
  }

  function isSafeNonInteractive(el) {
    if (!el) return false;
    return !el.closest('a, button, [role="button"], input, textarea, select, nav');
  }

  async function safeClickAt(x, y, enabled, allowInteractiveEl = null) {
    if (!enabled) return true;
    await moveMouseSmooth(x, y, true);
    if (stopRequested) return false;

    const el = ensureCursorOverlay();
    el.style.transform = 'translate(-3px, -2px) scale(0.82)';
    showClickRipple(x, y);

    const target = allowInteractiveEl || document.elementFromPoint(x, y);
    if (target && (allowInteractiveEl || isSafeNonInteractive(target))) {
      for (const type of ['mousedown', 'mouseup', 'click']) {
        target.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            button: 0,
          })
        );
      }
    }

    await sleepInterruptible(120);
    el.style.transform = 'translate(-3px, -2px) scale(1)';
    return true;
  }

  async function moveAndClickElement(targetEl, enabled) {
    if (!targetEl) return;
    if (enabled) {
      const rect = targetEl.getBoundingClientRect();
      const tx = Math.round(rect.left + rect.width * (0.3 + Math.random() * 0.4));
      const ty = Math.round(rect.top + rect.height * (0.3 + Math.random() * 0.4));
      await safeClickAt(tx, ty, true, targetEl);
    }
    targetEl.click();
  }

  function setState(patch) {
    chrome.storage.local.get(['runnerState'], (res) => {
      const next = {
        status: 'idle',
        total: 0,
        completed: 0,
        message: '',
        ...(res.runnerState || {}),
        ...patch,
      };
      chrome.storage.local.set({ runnerState: next });
    });
  }

  function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  async function sleepInterruptible(ms) {
    const step = 100;
    let remaining = ms;
    while (remaining > 0) {
      if (stopRequested) return false;
      if (paused) {
        await new Promise((resolve) => resumeResolvers.push(resolve));
        if (stopRequested) return false;
      }
      const chunk = Math.min(step, remaining);
      await new Promise((r) => setTimeout(r, chunk));
      remaining -= chunk;
    }
    return !stopRequested;
  }

  function detectGateOrCaptcha() {
    const hasTurnstile = Boolean(
      document.querySelector('iframe[src*="challenges.cloudflare.com"], #cf-turnstile, #challenge-form')
    );
    if (hasTurnstile) {
      return 'Security/CAPTCHA check detected. Please complete it manually, then click Resume.';
    }
    const loginBtn = document.querySelector('button[data-testid="login-button"]');
    if (loginBtn) {
      return 'Please log in to ChatGPT first, then click Resume.';
    }
    return null;
  }

  function findPromptInput() {
    return (
      document.querySelector('div#prompt-textarea[contenteditable="true"]') ||
      document.querySelector('textarea#prompt-textarea') ||
      document.querySelector('#prompt-textarea') ||
      document.querySelector('div.ProseMirror[contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('textarea')
    );
  }

  function findSendButton() {
    return (
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('button[aria-label="Send prompt"]') ||
      document.querySelector('button[aria-label*="Send"]')
    );
  }

  function isGenerating() {
    return Boolean(
      document.querySelector('button[data-testid="stop-button"]') ||
      document.querySelector('button[aria-label*="Stop generating"]') ||
      document.querySelector('button[aria-label*="Stop streaming"]')
    );
  }

  function getScrollContainer() {
    const main = document.querySelector('main');
    if (!main) return document.scrollingElement || document.documentElement;
    const candidates = Array.from(main.querySelectorAll('div')).filter((el) => {
      const style = window.getComputedStyle(el);
      return (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 50
      );
    });
    return candidates[0] || document.scrollingElement || document.documentElement;
  }

  function getTypingDelay(ch, speedMode) {
    if (speedMode === 'fast') {
      return ch === ' ' ? randomInt(25, 60) : randomInt(18, 45);
    }
    if (speedMode === 'medium') {
      return ch === ' ' ? randomInt(70, 145) : randomInt(50, 110);
    }
    // Default: 'slow' (natural human typing with brief word/punctuation pauses)
    if (ch === ',' || ch === '?' || ch === '.') {
      return randomInt(180, 380);
    }
    if (ch === ' ') {
      return Math.random() < 0.2 ? randomInt(200, 400) : randomInt(95, 190);
    }
    return randomInt(85, 195);
  }

  async function typeIntoInput(el, text, speedMode) {
    el.focus();
    const isTextarea = el.tagName === 'TEXTAREA';

    if (speedMode === 'instant') {
      if (isTextarea) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          'value'
        )?.set;
        if (setter) setter.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        document.execCommand('insertText', false, text);
      }
      return true;
    }

    // Clear existing content cleanly (ProseMirror & textarea safe)
    if (isTextarea) {
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
    }

    let current = '';
    for (const ch of text) {
      if (stopRequested) return false;
      if (paused) {
        await new Promise((resolve) => resumeResolvers.push(resolve));
        if (stopRequested) return false;
      }

      if (isTextarea) {
        current += ch;
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          'value'
        )?.set;
        if (setter) setter.call(el, current);
        else el.value = current;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        el.focus();
        const okInsert = document.execCommand('insertText', false, ch);
        if (!okInsert) {
          current += ch;
          el.textContent = current;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
        }
      }

      const delay = getTypingDelay(ch, speedMode);
      const ok = await sleepInterruptible(delay);
      if (!ok) return false;
    }
    return true;
  }

  async function waitForResponseComplete() {
    // Wait up to 8s for generation to start
    let started = false;
    for (let i = 0; i < 40; i++) {
      if (stopRequested) return false;
      if (isGenerating()) {
        started = true;
        break;
      }
      const ok = await sleepInterruptible(200);
      if (!ok) return false;
    }

    if (!started) {
      // Short fallback wait if response was instant
      return sleepInterruptible(1500);
    }

    // Wait up to 3 minutes for generation to finish
    for (let i = 0; i < 600; i++) {
      if (stopRequested) return false;
      const gate = detectGateOrCaptcha();
      if (gate) {
        paused = true;
        setState({ status: 'paused', message: gate });
        await new Promise((resolve) => resumeResolvers.push(resolve));
        if (stopRequested) return false;
      }
      if (!isGenerating()) {
        return sleepInterruptible(600);
      }
      const ok = await sleepInterruptible(300);
      if (!ok) return false;
    }
    return true;
  }

  async function naturalScrollPause(minSec, maxSec, qIndex, total, humanMouse) {
    const totalMs = randomInt(minSec * 1000, maxSec * 1000);
    const container = getScrollContainer();
    let elapsed = 0;

    while (elapsed < totalMs) {
      if (stopRequested) return false;
      const remainingSec = Math.ceil((totalMs - elapsed) / 1000);
      setState({
        status: 'running',
        message: `Reading, moving mouse & scrolling (${remainingSec}s) after ${qIndex}/${total}...`,
      });

      const delta = randomInt(-260, 320);
      if (container && typeof container.scrollBy === 'function') {
        container.scrollBy({ top: delta, behavior: 'smooth' });
      }

      if (humanMouse) {
        const rx = randomInt(Math.round(window.innerWidth * 0.28), Math.round(window.innerWidth * 0.72));
        const ry = randomInt(Math.round(window.innerHeight * 0.22), Math.round(window.innerHeight * 0.72));
        if (Math.random() < 0.45) {
          await safeClickAt(rx, ry, true, null);
        } else {
          await moveMouseSmooth(rx, ry, true);
        }
      }

      const stepMs = Math.min(randomInt(1000, 2200), totalMs - elapsed);
      const ok = await sleepInterruptible(stepMs);
      if (!ok) return false;
      elapsed += stepMs;
    }
    return true;
  }

  async function runQueue(questions, options) {
    if (isLoopRunning) return;
    isLoopRunning = true;
    stopRequested = false;
    paused = false;

    const total = questions.length;
    setState({
      status: 'running',
      total,
      completed: 0,
      message: `Starting queue (${total} questions)...`,
    });

    try {
      for (let i = 0; i < total; i++) {
        if (stopRequested) break;

        const gate = detectGateOrCaptcha();
        if (gate) {
          paused = true;
          setState({ status: 'paused', message: gate });
          await new Promise((resolve) => resumeResolvers.push(resolve));
          if (stopRequested) break;
        }

        const q = questions[i];
        setState({
          status: 'running',
          total,
          completed: i,
          message: `Typing question ${i + 1}/${total}: "${q.slice(0, 40)}${q.length > 40 ? '...' : ''}"`,
        });

        const inputEl = findPromptInput();
        if (!inputEl) {
          setState({
            status: 'error',
            message: 'ChatGPT input box not found. Make sure a chat is open.',
          });
          return;
        }

        if (options.humanMouse) {
          const rect = inputEl.getBoundingClientRect();
          await safeClickAt(
            Math.round(rect.left + Math.min(rect.width * 0.4, 140)),
            Math.round(rect.top + rect.height * 0.5),
            true,
            inputEl
          );
        }

        const speedMode = options.typingSpeedMode || (options.humanTyping === false ? 'instant' : 'slow');
        const typed = await typeIntoInput(inputEl, q, speedMode);
        if (!typed || stopRequested) break;

        await sleepInterruptible(randomInt(250, 550));
        if (stopRequested) break;

        const sendBtn = findSendButton();
        if (sendBtn && !sendBtn.disabled) {
          await moveAndClickElement(sendBtn, options.humanMouse);
        } else {
          inputEl.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
          );
        }

        setState({
          status: 'running',
          total,
          completed: i,
          message: `Waiting for ChatGPT answer (${i + 1}/${total})...`,
        });

        const done = await waitForResponseComplete();
        if (!done || stopRequested) break;

        setState({
          status: 'running',
          total,
          completed: i + 1,
          message: `Answer ${i + 1}/${total} complete.`,
        });

        if (i < total - 1) {
          const scrolled = await naturalScrollPause(
            options.minScrollSec,
            options.maxScrollSec,
            i + 1,
            total,
            options.humanMouse !== false
          );
          if (!scrolled || stopRequested) break;
        }
      }

      if (stopRequested) {
        setState({ status: 'idle', message: 'Stopped by user.' });
      } else {
        setState({
          status: 'completed',
          total,
          completed: total,
          message: `All ${total} questions completed!`,
        });
      }
    } finally {
      removeCursorOverlay();
      isLoopRunning = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'START') {
      void runQueue(msg.questions || [], msg.options || { minScrollSec: 5, maxScrollSec: 15, humanTyping: true });
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === 'PAUSE') {
      paused = true;
      setState({ status: 'paused', message: 'Paused by user. Click Resume to continue.' });
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === 'RESUME') {
      const gate = detectGateOrCaptcha();
      if (gate) {
        setState({ status: 'paused', message: gate });
        sendResponse({ ok: false });
        return true;
      }
      paused = false;
      setState({ status: 'running', message: 'Resumed...' });
      const list = resumeResolvers.splice(0);
      for (const r of list) r();
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === 'STOP') {
      stopRequested = true;
      paused = false;
      const list = resumeResolvers.splice(0);
      for (const r of list) r();
      setState({ status: 'idle', message: 'Stopping...' });
      sendResponse({ ok: true });
      return true;
    }

    return false;
  });
})();
