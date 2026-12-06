document.getElementById('saveBtn')?.addEventListener('click', () => {
  const key = document.getElementById('geminiKey').value.trim();
  chrome.storage.local.set({ geminiKey: key }, () => {
    const status = document.getElementById('status');
    if (status) {
      status.innerText = 'API Key 保存成功！';
      setTimeout(() => { status.innerText = ''; }, 2000);
    }
  });
});

chrome.storage.local.get(['geminiKey'], (data) => {
  if (data.geminiKey && document.getElementById('geminiKey')) {
    document.getElementById('geminiKey').value = data.geminiKey;
  }
});

document.getElementById('startBtn')?.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'TRIGGER_SELECTION_FROM_POPUP' });
  window.close();
});