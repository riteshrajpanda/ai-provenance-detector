// Service worker: opens the side panel from the toolbar icon and adds the "Check provenance" context menu for images,
// audio and video. The selected media's URL (plus its tab/frame, for blob: URLs that only exist inside the page) is handed to the panel
// through chrome.storage.session; the panel downloads it.

const MENU_ID = 'check-provenance';

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('Could not set side panel behavior:', err));

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: 'Check provenance', contexts: ['image', 'audio', 'video'] }, () => {
    if (chrome.runtime.lastError) console.error('Could not create context menu:', chrome.runtime.lastError.message);
  });
});

/**
 * Handles a context-menu click on an image, audio or video: opens the side panel and queues it for analysis.
 * Exposed on `self` so automated tests can trigger it without a real right-click.
 *
 * @param {{ menuItemId: string, srcUrl?: string, pageUrl?: string, frameId?: number }} info  Context menu click info
 * @param {{ id: number, windowId: number } | undefined} tab  Tab the click happened in
 * @returns {Promise<void>}
 */
async function handleCheckProvenance(info, tab) {
  if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
  // open() must be called synchronously within the user gesture, so start it before awaiting anything
  const opening = tab ? chrome.sidePanel.open({ windowId: tab.windowId }) : Promise.resolve();
  await chrome.storage.session.set({
    pendingImage: {
      srcUrl: info.srcUrl,
      pageUrl: info.pageUrl || null,
      tabId: tab ? tab.id : null,
      frameId: info.frameId || 0,
      requestedAt: Date.now(),
    },
  });
  try {
    await opening;
  } catch (err) {
    console.error('Could not open side panel:', err);
  }
}

self.handleCheckProvenance = handleCheckProvenance;
chrome.contextMenus.onClicked.addListener(handleCheckProvenance);
