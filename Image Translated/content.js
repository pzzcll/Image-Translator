/**
 * Manhwa Area Selection Translator (TJHL) - Content Script
 * Uses dual-channel capture mechanism (Capture + DOM Fallback) + Gemini Vision AI translation
 */

(function () {
  if (window.__TJHL_WEBTOON_TRANSLATOR_INJECTED__) {
    return;
  }
  window.__TJHL_WEBTOON_TRANSLATOR_INJECTED__ = true;

  let isSelecting = false;
  let startX = 0;
  let startY = 0;
  let selectionBox = null;
  let overlayMask = null;
  let shadowHost = null;
  let shadowRoot = null;
  let activeResultCard = null;

  // 1. Initialize Shadow DOM container for 100% style isolation
  function getOrCreateShadowContainer() {
    if (shadowRoot) return shadowRoot;

    shadowHost = document.createElement('div');
    shadowHost.id = 'tjhl-webtoon-translator-host';
    shadowHost.style.all = 'initial';
    shadowHost.style.position = 'fixed';
    shadowHost.style.top = '0';
    shadowHost.style.left = '0';
    shadowHost.style.width = '100vw';
    shadowHost.style.height = '100vh';
    shadowHost.style.pointerEvents = 'none';
    shadowHost.style.zIndex = '2147483647';

    shadowRoot = shadowHost.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, "Apple SD Gothic Neo", sans-serif;
      }
      .tjhl-result-card {
        position: fixed;
        background: #FFFFFF !important;
        border: 2px solid #E3B1CD !important;
        border-radius: 12px !important;
        padding: 16px 20px !important;
        box-shadow: 0 8px 24px rgba(227, 177, 205, 0.35), 0 2px 10px rgba(0, 0, 0, 0.08) !important;
        max-width: 460px !important;
        min-width: 280px !important;
        pointer-events: auto !important;
        z-index: 2147483647 !important;
        animation: tjhl-pop 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards !important;
        line-height: 1.4 !important;
        cursor: move !important;
        user-select: none;
      }
      @keyframes tjhl-pop {
        0% { opacity: 0; transform: scale(0.92) translateY(6px); }
        100% { opacity: 1; transform: scale(1) translateY(0); }
      }
      .tjhl-status-badge {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        font-size: 14px;
        font-weight: 600;
        color: #A34877;
        padding: 4px 0;
      }
      .tjhl-spinner {
        width: 18px;
        height: 18px;
        min-width: 18px;
        border: 2.5px solid #F6D6E7;
        border-top-color: #A34877;
        border-radius: 50%;
        animation: tjhl-spin 0.8s linear infinite;
      }
      @keyframes tjhl-spin { to { transform: rotate(360deg); } }
      .tjhl-line-original {
        font-size: 14px !important;
        color: #666666 !important;
        margin-bottom: 6px !important;
        word-break: break-word !important;
        user-select: text !important;
        cursor: text;
      }
      .tjhl-line-translated {
        font-size: 20px !important;
        font-weight: bold !important;
        color: #000000 !important;
        word-break: break-word !important;
        user-select: text !important;
        cursor: text;
      }
      .tjhl-close-btn {
        position: absolute;
        top: 8px;
        right: 8px;
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background: #F8EDF3;
        border: none;
        color: #A34877;
        font-size: 13px;
        cursor: pointer !important;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tjhl-close-btn:hover { background: #E3B1CD; color: #FFFFFF; }
      .tjhl-actions-bar {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px dashed #F6D6E7;
      }
      .tjhl-action-btn {
        background: transparent;
        border: 1px solid #E3B1CD;
        color: #A34877;
        font-size: 11px;
        padding: 3px 8px;
        border-radius: 6px;
        cursor: pointer !important;
      }
      .tjhl-action-btn:hover { background: #E3B1CD; color: #FFFFFF; }
    `;

    shadowRoot.appendChild(style);
    document.body.appendChild(shadowHost);
    return shadowRoot;
  }

  // Bind drag-and-drop behavior
  function makeDraggable(element) {
    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;

    element.addEventListener('mousedown', (e) => {
      // Prevent dragging when clicking buttons or selectable text areas
      if (
        e.target.closest('button') ||
        e.target.closest('.tjhl-line-original') ||
        e.target.closest('.tjhl-line-translated')
      ) {
        return;
      }

      isDragging = true;
      element.style.animation = 'none'; // Disable entrance animation to prevent coordinate jump
      const rect = element.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;

      const onMouseMove = (moveEvent) => {
        if (!isDragging) return;
        let newX = moveEvent.clientX - offsetX;
        let newY = moveEvent.clientY - offsetY;

        // Viewport boundary protection
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        newX = Math.max(10, Math.min(newX, viewportWidth - element.offsetWidth - 10));
        newY = Math.max(10, Math.min(newY, viewportHeight - element.offsetHeight - 10));

        element.style.left = `${newX}px`;
        element.style.top = `${newY}px`;
      };

      const onMouseUp = () => {
        isDragging = false;
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    });
  }

  // 2. Display result card
  function showShadowResult(targetX, targetY, state, data = {}) {
    const root = getOrCreateShadowContainer();

    if (activeResultCard) {
      activeResultCard.remove();
      activeResultCard = null;
    }

    const card = document.createElement('div');
    card.className = 'tjhl-result-card';
    activeResultCard = card;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    let posX = Math.max(16, targetX);
    let posY = targetY + 14;

    if (posX + 440 > viewportWidth) posX = Math.max(16, viewportWidth - 460);
    if (posY + 160 > viewportHeight) posY = Math.max(16, targetY - 140);

    card.style.left = `${posX}px`;
    card.style.top = `${posY}px`;

    // Enable free dragging for result card
    makeDraggable(card);

    if (state === 'loading') {
      const initialText = data.text || 'TJHL is analyzing and translating...';
      card.innerHTML = `
        <div class="tjhl-status-badge">
          <div class="tjhl-spinner"></div>
          <span class="tjhl-status-text">${escapeHTML(initialText)}</span>
        </div>
      `;
    } else if (state === 'success') {
      const original = (data.originalText || '').trim();
      const translated = (data.translatedText || '').trim();

      card.innerHTML = `
        <button class="tjhl-close-btn" id="tjhl-close" title="Close">×</button>
        ${original ? `<div class="tjhl-line-original">${escapeHTML(original)}</div>` : ''}
        <div class="tjhl-line-translated">${escapeHTML(translated)}</div>
        <div class="tjhl-actions-bar">
          <button class="tjhl-action-btn" id="tjhl-copy-en">Copy English</button>
          ${original ? `<button class="tjhl-action-btn" id="tjhl-copy-ko">Copy Korean</button>` : ''}
        </div>
      `;

      card.querySelector('#tjhl-close')?.addEventListener('click', () => {
        card.remove();
        activeResultCard = null;
      });

      card.querySelector('#tjhl-copy-en')?.addEventListener('click', (e) => {
        navigator.clipboard.writeText(translated);
        e.target.textContent = 'Copied!';
        setTimeout(() => { e.target.textContent = 'Copy English'; }, 1500);
      });

      if (original) {
        card.querySelector('#tjhl-copy-ko')?.addEventListener('click', (e) => {
          navigator.clipboard.writeText(original);
          e.target.textContent = 'Copied!';
          setTimeout(() => { e.target.textContent = 'Copy Korean'; }, 1500);
        });
      }
    } else if (state === 'error') {
      card.innerHTML = `
        <button class="tjhl-close-btn" id="tjhl-close" title="Close">×</button>
        <div style="color: #dc2626; font-size: 14px; font-weight: 600; margin-bottom: 4px;">Recognition or Translation Failed</div>
        <div style="color: #666666; font-size: 12px; line-height: 1.5;">${escapeHTML(data.error || 'Request error')}</div>
      `;
      card.querySelector('#tjhl-close')?.addEventListener('click', () => card.remove());
    }

    root.appendChild(card);
  }

  function escapeHTML(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // 3. Compatible with both Mac (Option+Z) and Windows (Alt+Z)
  window.addEventListener('keydown', (e) => {
    const isZKey = e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z' || e.key === 'Ω' || e.key === '¸';
    const isAltOrOption = e.altKey;

    if (isAltOrOption && isZKey) {
      e.preventDefault();
      e.stopPropagation();
      startSelectionMode();
    } else if (e.key === 'Escape') {
      cancelSelectionMode();
      if (activeResultCard) {
        activeResultCard.remove();
        activeResultCard = null;
      }
    }
  }, true);

  // 4. Listen for trigger message
  chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
    if (req.action === 'START_SELECTION') {
      startSelectionMode();
      sendResponse({ status: 'ok' });
    }
  });

  // 5. Selection overlay mask
  function startSelectionMode() {
    if (overlayMask) return;

    overlayMask = document.createElement('div');
    overlayMask.id = 'tjhl-selection-overlay';
    overlayMask.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: rgba(0, 0, 0, 0.28);
      cursor: crosshair;
      z-index: 2147483640;
      user-select: none;
      -webkit-user-select: none;
    `;

    selectionBox = document.createElement('div');
    selectionBox.style.cssText = `
      position: fixed;
      border: 2px dashed #E3B1CD;
      background: rgba(227, 177, 205, 0.22);
      border-radius: 6px;
      pointer-events: none;
      display: none;
      z-index: 2147483641;
      box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.15);
    `;

    overlayMask.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    document.body.appendChild(overlayMask);
    document.body.appendChild(selectionBox);
  }

  function cancelSelectionMode() {
    isSelecting = false;
    if (overlayMask) {
      overlayMask.remove();
      overlayMask = null;
    }
    if (selectionBox) {
      selectionBox.remove();
      selectionBox = null;
    }
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
  }

  function onMouseDown(e) {
    if (e.button !== 0) return;
    isSelecting = true;
    startX = e.clientX;
    startY = e.clientY;

    selectionBox.style.left = `${startX}px`;
    selectionBox.style.top = `${startY}px`;
    selectionBox.style.width = '0px';
    selectionBox.style.height = '0px';
    selectionBox.style.display = 'block';
  }

  function onMouseMove(e) {
    if (!isSelecting) return;
    const currentX = e.clientX;
    const currentY = e.clientY;

    const left = Math.min(startX, currentX);
    const top = Math.min(startY, currentY);
    const width = Math.abs(currentX - startX);
    const height = Math.abs(currentY - startY);

    selectionBox.style.left = `${left}px`;
    selectionBox.style.top = `${top}px`;
    selectionBox.style.width = `${width}px`;
    selectionBox.style.height = `${height}px`;
  }

  function onMouseUp(e) {
    if (!isSelecting) return;
    isSelecting = false;

    const endX = e.clientX;
    const endY = e.clientY;

    const rx = Math.min(startX, endX);
    const ry = Math.min(startY, endY);
    const rw = Math.abs(endX - startX);
    const rh = Math.abs(endY - startY);

    cancelSelectionMode();
    if (rw < 12 || rh < 12) return;

    showShadowResult(rx, ry + rh, 'loading', { text: 'TJHL is capturing screen...' });
    processSelectionArea(rx, ry, rw, rh);
  }

  // 6. Core: Dual-channel screen capture
  async function processSelectionArea(x, y, w, h) {
    try {
      const dpr = window.devicePixelRatio || 1;

      chrome.runtime.sendMessage({ action: 'CAPTURE_VISIBLE_TAB' }, (response) => {
        if (!response || !response.success || !response.dataUrl) {
          console.warn('[TJHL] captureVisibleTab did not respond, falling back to DOM crop...', response?.error);
          fallbackCropFromDOM(x, y, w, h);
          return;
        }

        const img = new Image();
        img.onload = () => {
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = w * dpr;
          cropCanvas.height = h * dpr;
          const ctx = cropCanvas.getContext('2d');
          ctx.drawImage(img, x * dpr, y * dpr, w * dpr, h * dpr, 0, 0, w * dpr, h * dpr);
          sendToGeminiVision(cropCanvas, x, y + h);
        };
        img.onerror = () => {
          fallbackCropFromDOM(x, y, w, h);
        };
        img.src = response.dataUrl;
      });
    } catch (err) {
      showShadowResult(x, y + h, 'error', { error: err.message });
    }
  }

  // Fallback crop directly from DOM image element
  function fallbackCropFromDOM(x, y, w, h) {
    const el = document.elementFromPoint(x + w / 2, y + h / 2);
    const imgEl = el && el.tagName === 'IMG' ? el : document.querySelector('img');

    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      const rect = imgEl.getBoundingClientRect();
      const naturalRatioX = imgEl.naturalWidth / rect.width;
      const naturalRatioY = imgEl.naturalHeight / rect.height;

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = w;
      cropCanvas.height = h;
      const ctx = cropCanvas.getContext('2d');

      const sx = (x - rect.left) * naturalRatioX;
      const sy = (y - rect.top) * naturalRatioY;
      ctx.drawImage(imgEl, sx, sy, w * naturalRatioX, h * naturalRatioY, 0, 0, w, h);
      sendToGeminiVision(cropCanvas, x, y + h);
    } else {
      showShadowResult(x, y + h, 'error', { error: 'Failed to capture manhwa image, please try again' });
    }
  }

  // 7. Send cropped image to Gemini Vision API for recognition and English translation
  async function sendToGeminiVision(canvas, resultX, resultY) {
    try {
      const base64Data = canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');

      const { geminiKey } = await chrome.storage.local.get(['geminiKey']);
      if (!geminiKey) {
        showShadowResult(resultX, resultY, 'error', { error: 'Please enter and save your Gemini API Key in the extension popup first!' });
        return;
      }

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=${geminiKey}`;

      const payload = {
        contents: [{
          parts: [
            { text: "You are an experienced Korean manhwa localization translator. Please recognize the Korean comic dialogue in the image and provide natural, vivid English dialogue. You must strictly output in the following two-line format only:\nOriginal: [Recognized Korean text]\nTranslation: [Translated English dialogue]" },
            { inline_data: { mime_type: "image/png", data: base64Data } }
          ]
        }]
      };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error?.message || `HTTP ${res.status}`);
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';

      let original = '';
      let translated = text;
      const origMatch = text.match(/Original[：:]\s*([^\n\r]+)/i);
      const transMatch = text.match(/Translation[：:]\s*([\s\S]+)/i);

      if (origMatch && origMatch[1]) original = origMatch[1].trim();
      if (transMatch && transMatch[1]) translated = transMatch[1].trim();

      showShadowResult(resultX, resultY, 'success', {
        originalText: original,
        translatedText: translated
      });
    } catch (err) {
      showShadowResult(resultX, resultY, 'error', { error: `Gemini API response error: ${err.message}` });
    }
  }
})();