const PRACTICE_PAGE = 'practice.html';

chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL(PRACTICE_PAGE);
  const existing = await chrome.tabs.query({ url });
  const tab = existing[0];

  if (tab?.id !== undefined) {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId !== undefined) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return;
  }

  await chrome.tabs.create({ url });
});
