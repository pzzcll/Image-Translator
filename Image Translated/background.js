/**
 * Manhwa Area Selection Translator (TJHL) - Background Service Worker
 */

async function triggerSelectionOnTab(tab) {
  if (!tab || !tab.id) return;
  const restrictedProtocols = ['chrome:', 'chrome-extension:', 'edge:', 'devtools:', 'about:', 'view-source:'];
  if (tab.url) {
    try {
      const urlObj = new URL(tab.url);
      if (restrictedProtocols.includes(urlObj.protocol)) return;
    } catch (e) {}
  }

  chrome.tabs.sendMessage(tab.id, { action: 'START_SELECTION' }, () => {
    if (chrome.runtime.lastError) {
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      }).then(() => {
        setTimeout(() => {
          chrome.tabs.sendMessage(tab.id, { action: 'START_SELECTION' });
        }, 120);
      }).catch(err => console.error('[TJHL] Script injection failed:', err));
    }
  });
}

// Keyboard shortcuts
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle-ocr-selection' || command === 'activate_ocr') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id) {
      triggerSelectionOnTab(tab);
    }
  }
});

// Message listener and API forwarding
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'TRIGGER_SELECTION_FROM_POPUP') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs[0]) {
        triggerSelectionOnTab(tabs[0]);
      }
    });
    sendResponse({ success: true });
    return true;
  }

  // Capture visible tab viewport
  if (request.action === 'CAPTURE_VISIBLE_TAB') {
    chrome.tabs.captureVisibleTab(null, { format: 'png' }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({ success: false, error: chrome.runtime.lastError?.message || 'Screenshot capture failed' });
      } else {
        sendResponse({ success: true, dataUrl });
      }
    });
    return true;
  }

  // Direct background translation via Gemini 3.6 Flash Vision API
  if (request.action === 'TRANSLATE_GEMINI') {
    (async () => {
      try {
        const { geminiKey } = await chrome.storage.local.get(['geminiKey']);
        if (!geminiKey || !geminiKey.trim()) {
          sendResponse({ success: false, error: 'Please paste and save your Gemini API Key in the extension popup first!' });
          return;
        }

        const base64Data = request.base64Data;
        const key = geminiKey.trim();

        // Prioritize recommended 3.6-flash, fallback to 3.7-flash
        const models = ['gemini-3.6-flash', 'gemini-3.7-flash'];
        let lastError = null;
        let data = null;

        const payload = {
          contents: [{
            parts: [
              { text: "You are an experienced Korean manhwa localization translator. Please recognize the Korean comic dialogue in the image and provide natural, vivid English dialogue. You must strictly output in the following two-line format only:\nOriginal: [Recognized Korean text]\nTranslation: [Translated English dialogue]" },
              { inline_data: { mime_type: "image/png", data: base64Data } }
            ]
          }]
        };

        for (const model of models) {
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
            const res = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });

            if (res.ok) {
              data = await res.json();
              break;
            } else {
              const errJson = await res.json().catch(() => ({}));
              lastError = new Error(errJson.error?.message || `HTTP ${res.status}`);
            }
          } catch (e) {
            lastError = e;
          }
        }

        if (!data) {
          throw lastError || new Error('All Gemini model endpoints failed to respond');
        }

        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        let original = '';
        let translated = text;
        const origMatch = text.match(/Original[：:]\s*([^\n\r]+)/i);
        const transMatch = text.match(/Translation[：:]\s*([\s\S]+)/i);

        if (origMatch && origMatch[1]) original = origMatch[1].trim();
        if (transMatch && transMatch[1]) translated = transMatch[1].trim();

        sendResponse({ success: true, original, translated });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true; // Keep async response channel open
  }
});