// Background entry point: a service worker on Chrome, an event page on Firefox.

import { hostnameOf } from '../shared/hostname.ts';
import { loadLanguage, t } from '../shared/i18n.ts';
import type { Request, Response } from '../shared/messages.ts';
import { trustKey } from '../shared/frames.ts';
import { addLoginFrame, clearTab, clearVerdict, editServices, getVerdict, trust } from '../shared/storage.ts';
import { trustedSite } from '../shared/trust.ts';
import { analyzeTab, tellFrames, updateBadge } from './analysis.ts';
import { addLoginHost, answerLogin, learnLogin, measureLogin, resultOf, saveReferenceFromTab, startTask } from './learn.ts';
import { updateLists } from './lists.ts';
import { importService } from './import.ts';
import { registerNavigationListeners } from './navigation.ts';

const LIST_ALARM = 'update-lists';
const EXTENSION_ORIGIN = chrome.runtime.getURL('');

registerNavigationListeners();

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await editServices(() => {}); // saves the built-in services, new ones included
  // Leaves time to choose "local only" on the welcome page before the first download.
  // Checked every day, so that a failed download does not wait for another week.
  await chrome.alarms.create(LIST_ALARM, { periodInMinutes: 24 * 60, delayInMinutes: 5 });
  // The welcome page asks for the mode and, on Firefox, for the host permission
  // (optional there in MV3).
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  if (reason === 'install' || !granted) await chrome.tabs.create({ url: chrome.runtime.getURL('ui/onboarding.html') });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === LIST_ALARM) loadLanguage().then(() => updateLists(7)).catch((e) => console.warn('List update failed', e));
});

// Moving to another site invalidates the previous verdict. On the same site it
// stays until the next analysis replaces it: history.pushState() looks like a
// page load here, and a page could use it to clear its own warning.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'loading' || !info.url) return;
  const verdict = await getVerdict(tabId);
  if (!verdict || verdict.hostname === hostnameOf(info.url)) return;
  await clearVerdict(tabId);
  await updateBadge(tabId, null);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  clearTab(tabId).catch(() => {});
});

function fromExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return !!sender.url?.startsWith(EXTENSION_ORIGIN) && sender.id === chrome.runtime.id;
}

async function handle(req: Request, sender: chrome.runtime.MessageSender): Promise<Response> {
  await loadLanguage();
  switch (req.type) {
    case 'page-signals': {
      const tabId = sender.tab?.id;
      if (tabId === undefined || sender.frameId !== 0) return { ok: false, error: 'not a top frame' };
      return { ok: true, verdict: await analyzeTab(tabId, req.signals) };
    }
    case 'frame-login': {
      if (!sender.tab?.id || !sender.frameId) return { ok: false, error: 'not a frame' };
      await addLoginFrame(sender.tab.id, sender.frameId);
      // The page is analysed again as a whole. If it is not ready yet, it will be soon.
      await chrome.tabs.sendMessage(sender.tab.id, { type: 'collect' }, { frameId: 0 }).catch(() => {});
      return { ok: true };
    }
    case 'get-verdict':
      return { ok: true, verdict: await getVerdict(req.tabId) };
    case 'reanalyze': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      await chrome.tabs.sendMessage(req.tabId, { type: 'collect' }, { frameId: 0 }).catch(() => {});
      return { ok: true };
    }
    case 'open-false-positive': {
      // The banner lives in the page, which could trick the user into clicking
      // it (overlays) but cannot fake a trusted event. The final decision is
      // taken on an extension page that the website cannot touch.
      if (!req.trusted || !sender.tab?.id || sender.frameId !== 0) return { ok: false, error: 'untrusted' };
      const frame = (await getVerdict(sender.tab.id))?.frameHost ?? '';
      const params = new URLSearchParams({ host: req.hostname, frame, tab: String(sender.tab.id) });
      const url = chrome.runtime.getURL(`ui/confirm.html?${params}`);
      await chrome.tabs.create({ url, index: (sender.tab.index ?? 0) + 1 });
      return { ok: true };
    }
    case 'confirm-false-positive': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      const verdict = await getVerdict(req.tabId);
      const same = verdict?.hostname === req.hostname && verdict.frameHost === req.frameHost;
      await trust(trustedSite(trustKey(req.hostname, req.frameHost), same ? verdict : null, Date.now()));
      return { ok: true, message: t('nowTrusted', req.hostname) };
    }
    case 'password-attempt': {
      if (!sender.tab?.id || !sender.frameId) return { ok: false, error: 'not a frame' };
      await chrome.tabs.sendMessage(sender.tab.id, { type: 'password-attempt' }, { frameId: 0 }).catch(() => {});
      return { ok: true };
    }
    case 'allow-password': {
      if (!sender.tab?.id || sender.frameId !== 0) return { ok: false, error: 'not a top frame' };
      await tellFrames(sender.tab.id, { type: 'password-allowed' });
      return { ok: true };
    }
    case 'save-reference': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      return { ok: true, message: await saveReferenceFromTab(req.tabId, req.serviceId, req.serviceName, req.legitDomains) };
    }
    case 'learn-login': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      return { ok: true, task: startTask(learnLogin(req.url, req.name, req.layouts)) };
    }
    case 'add-login-host': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      await addLoginHost(req.serviceId, req.host);
      return { ok: true };
    }
    case 'import-service': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      await importService(req.file);
      return { ok: true };
    }
    case 'measure-login': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      return { ok: true, task: startTask(measureLogin(req.url, req.layouts)) };
    }
    case 'opened-result': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      return { ok: true, layouts: await resultOf(req.task) };
    }
    case 'login-approved':
    case 'login-reopen': {
      // Counts only in a tab opened to learn a login. It says when to look, not that the page is good.
      if (!sender.tab?.id || sender.frameId !== 0) return { ok: false, error: 'not a top frame' };
      answerLogin(sender.tab.id, req.type);
      return { ok: true };
    }
    case 'update-lists': {
      if (!fromExtensionPage(sender)) return { ok: false, error: 'forbidden' };
      return { ok: true, message: await updateLists(1) };
    }
  }
}

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse) => {
  handle(req, sender)
    .then(sendResponse)
    .catch((e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true; // keep the channel open for the async response
});
