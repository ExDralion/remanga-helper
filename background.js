// Battlepass-фон подключён как есть (свой namespace, фильтрует сообщения по message.type === 'smbp_*').
/* ==================== inlined: battlepass-background.js ==================== */
const VISIT_TIMEOUT_MS = 25000;
const ACTION_TIMEOUT_MS = 60000;
const DEFAULT_STAY_MS = 5000;
const BATTLEPASS_STATE_CACHE_TTL_MS = 10000;
const REMANGA_TAB_URL_PATTERNS = [
  '*://remanga.org/*',
  '*://*.remanga.org/*',
  '*://xn--80aaig9ahr.xn--c1avg/*',
  '*://*.xn--80aaig9ahr.xn--c1avg/*'
];
const REMANGA_PRIMARY_HOST = 'remanga.org';
const REMANGA_MIRROR_HOST = 'xn--80aaig9ahr.xn--c1avg';

let battlepassStateCache = {
  key: '',
  savedAt: 0,
  data: null
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'smbp_get_battlepass_state') {
    respondToMessage(sendResponse, 'smbp_get_battlepass_state', message, sender, () => getBattlepassState(message, sender));
    return true;
  }

  if (message?.type === 'smbp_visit_urls') {
    respondToMessage(sendResponse, 'smbp_visit_urls', message, sender, () => visitUrls(message.urls || [], message.delayMs || DEFAULT_STAY_MS, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_inventory_task') {
    respondToMessage(sendResponse, 'smbp_run_inventory_task', message, sender, () => runInventoryTask(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_ticket_spend_task') {
    respondToMessage(sendResponse, 'smbp_run_ticket_spend_task', message, sender, () => runTicketSpendTask(message, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_title_rating_task') {
    respondToMessage(sendResponse, 'smbp_run_title_rating_task', message, sender, () => runTitleRatingTask(message, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_comment_vote_task') {
    respondToMessage(sendResponse, 'smbp_run_comment_vote_task', message, sender, () => runCommentVoteTask(message, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_remanga_api') {
    respondToMessage(sendResponse, 'smbp_run_remanga_api', message, sender, () => runRemangaApi(message, sender));
    return true;
  }

  if (message?.type === 'smbp_run_profile_context_api') {
    respondToMessage(sendResponse, 'smbp_run_profile_context_api', message, sender, () => runProfileContextApi(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_profile_visit_task') {
    respondToMessage(sendResponse, 'smbp_run_profile_visit_task', message, sender, () => runProfileVisitTask(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_friend_request_page_task') {
    respondToMessage(sendResponse, 'smbp_run_friend_request_page_task', message, sender, () => runFriendRequestPageTask(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_guild_join_task') {
    respondToMessage(sendResponse, 'smbp_run_guild_join_task', message, sender, () => runGuildJoinTask(message, sender?.tab?.windowId));
    return true;
  }

  return undefined;
});

function respondToMessage(sendResponse, type, message, sender, runner) {
  Promise.resolve()
    .then(runner)
    .then(result => sendResponse({ ok: true, ...result }))
    .catch(async error => {
      const errorMessage = error?.message || String(error);
      await recordBackgroundDiagnostic(type, message, sender, errorMessage);
      sendResponse({ ok: false, error: errorMessage });
    });
}

async function visitUrls(urls, stayMs, windowId) {
  let visited = 0;
  for (const url of urls) {
    await visitOne(url, stayMs, windowId);
    visited += 1;
  }
  return { visited };
}

async function visitOne(url, stayMs, windowId) {
  return withTab(url, windowId, async () => {
    await delay(Math.max(Number(stayMs || 0), 0));
    return { visited: true, url };
  });
}

async function runInventoryTask(message, windowId, sourceTabId = null) {
  const url = message?.url;
  const mode = message?.mode || 'visit';
  const restoreOriginal = message?.restoreOriginal !== false;
  const restoreItemId = Number(message?.restoreItemId || 0) || null;
  const restoreImage = message?.restoreImage || '';
  const restoreUnequip = Boolean(message?.restoreUnequip);
  const restoreCategoryKey = message?.restoreCategoryKey || '';
  const categoryUrls = message?.categoryUrls && typeof message.categoryUrls === 'object'
    ? message.categoryUrls
    : {};
  const equippedImages = message?.equippedImages && typeof message.equippedImages === 'object'
    ? message.equippedImages
    : {};
  const categoryOrder = Array.isArray(message?.categoryOrder) && message.categoryOrder.length
    ? message.categoryOrder
    : ['wallpapers', 'frames', 'theme'];
  if (!url) throw new Error('Не передан URL инвентаря.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    if (mode === 'visit') {
      await waitForInventoryReady(tabId);
      await delay(1200);
      return { mode, visited: true };
    }

    if (mode === 'restore_customization') {
      const categoryKey = restoreCategoryKey || categoryOrder[0] || 'frames';
      const targetUrl = categoryUrls?.[categoryKey] || url;
      const categoryMeta = {
        avatars: { label: 'аватары' },
        wallpapers: { label: 'обои' },
        frames: { label: 'рамки' },
        theme: { label: 'темы' }
      };
      await navigateTab(tabId, targetUrl);
      await waitForInventoryReady(tabId);
      const result = await runScript(tabId, inventoryRestoreScript, [{
        categoryKey,
        categoryLabel: categoryMeta[categoryKey]?.label || categoryKey,
        itemId: restoreItemId,
        expectedImage: restoreImage,
        unequip: restoreUnequip
      }]);
      if (result?.status === 'error' && result?.error) {
        throw new Error(result.error);
      }
      return {
        mode,
        categoryKey,
        ...result
      };
    }

    if (mode !== 'swap_customization') {
      throw new Error(`Неизвестный режим инвентаря: ${mode}`);
    }

    const categoryMeta = {
      avatars: { label: 'аватары' },
      wallpapers: { label: 'обои' },
      frames: { label: 'рамки' },
      theme: { label: 'темы' }
    };
    const attempts = [];

    for (const categoryKey of categoryOrder) {
      const targetUrl = categoryUrls?.[categoryKey] || url;
      if (!targetUrl) continue;

      await navigateTab(tabId, targetUrl);
      await waitForInventoryReady(tabId);
      const categoryLabel = categoryMeta[categoryKey]?.label || categoryKey;
      const result = await runScript(tabId, inventorySwapScript, [{
        categoryKey,
        categoryLabel,
        equippedImage: equippedImages?.[categoryKey] || '',
        restoreOriginal
      }]);
      attempts.push({ categoryKey, ...result });

      if (result?.changed) {
        return {
          mode,
          categoryKey,
          attempts,
          ...result
        };
      }

      if (result?.status === 'error' && result?.error) {
        throw new Error(result.error);
      }
    }

    const attemptedLabels = attempts.length
      ? attempts.map(item => categoryMeta[item.categoryKey]?.label || item.categoryKey).join(', ')
      : 'обои, рамки, темы';
    throw new Error(`Не нашёл другой предмет для смены через инвентарь (${attemptedLabels}).`);
  });
}

async function runTicketSpendTask(message, windowId) {
  const url = message?.url;
  if (!url) throw new Error('Не передан URL платной главы.');

  return withTab(url, windowId, async tabId => {
    await waitForFunction(tabId, () => {
      const text = document.body?.innerText || '';
      return location.pathname.includes('/manga/') && (
        text.includes('Открыть за 1') ||
        text.includes('Открыть за 1') ||
        text.includes('тикет')
      );
    }, VISIT_TIMEOUT_MS, 'Платная глава не загрузила кнопку открытия за тикет.');

    const started = await runScript(tabId, ticketSpendScript);
    if (!started?.started) {
      throw new Error(started?.error || 'Не удалось нажать открытие главы за тикет.');
    }

    const result = await waitForFunction(tabId, () => {
      const text = document.body?.innerText || '';
      const stillLocked = text.includes('Открыть за 1') && text.toLowerCase().includes('тикет');
      const hasReaderContent = Boolean(
        location.search.includes('page=') ||
        document.querySelector('img[src*="/media/titles/"], img[src*="/media/chapters/"], canvas') ||
        Array.from(document.images || []).some(image => /chapters|titles/i.test(image.src || ''))
      );
      return (!stillLocked || hasReaderContent) ? {
        purchased: true,
        href: location.href,
        text: text.slice(0, 600)
      } : null;
    }, ACTION_TIMEOUT_MS, 'Глава не открылась после нажатия покупки за тикет.');

    return result;
  });
}

function ticketSpendScript() {
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const clickNode = node => {
    node.scrollIntoView?.({ block: 'center', inline: 'center' });
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
    node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    node.click();
  };

  const allButtons = () => Array.from(document.querySelectorAll('button, [role="button"]'))
    .filter(node => !node.disabled && normalize(node.innerText || node.textContent));

  const findTicketButton = () => {
    const buttons = allButtons();
    return buttons.find(button => normalize(button.innerText || button.textContent).includes('открыть за 1')) ||
      buttons.find(button => {
        const text = normalize(button.innerText || button.textContent);
        return text.includes('тикет') && (text.includes('открыть') || text.includes('купить') || text.includes('получить'));
      });
  };

  const beforeText = document.body?.innerText || '';
  const ticketButton = findTicketButton();
  if (!ticketButton) {
    return {
      started: false,
      error: 'На странице не найдена кнопка открытия главы за 1 тикет.',
      href: location.href,
      text: beforeText.slice(0, 500)
    };
  }

  setTimeout(() => clickNode(ticketButton), 0);
  setTimeout(() => {
    const confirmButton = allButtons().find(button => {
      const text = normalize(button.innerText || button.textContent);
      if (!text) return false;
      if (text.includes('отмена') || text.includes('закрыть')) return false;
      return (
        text.includes('подтверд') ||
        text.includes('купить') ||
        text.includes('открыть за 1') ||
        (text.includes('открыть') && text.includes('тикет'))
      );
    });
    if (confirmButton && confirmButton !== ticketButton) clickNode(confirmButton);
  }, 900);

  return {
    started: true,
    href: location.href,
    clickedText: normalize(ticketButton.innerText || ticketButton.textContent),
    text: beforeText.slice(0, 600)
  };
}

async function withInventoryTab(url, windowId, sourceTabId, runner) {
  const sourceTab = await getTabSafe(sourceTabId);
  const canReuseSourceTab = Boolean(
    sourceTab?.id &&
    typeof sourceTab.url === 'string' &&
    !sourceTab.url.startsWith('edge://') &&
    !sourceTab.url.startsWith('chrome://') &&
    !sourceTab.url.startsWith('devtools://')
  );

  if (!canReuseSourceTab) {
    return withTab(url, windowId, runner);
  }

  const originalUrl = sourceTab.url;
  try {
    await navigateTab(sourceTab.id, url);
    return await runner(sourceTab.id);
  } finally {
    if (originalUrl && originalUrl !== url) {
      try {
        await navigateTab(sourceTab.id, originalUrl);
      } catch (_error) {
        // If the source tab was closed or the restore failed, the task result is still valid.
      }
    }
  }
}

function inventorySwapScript(options = {}) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const normalize = value => String(value || '')
    .toLowerCase()
    .replace(/\u0451/g, '\u0435')
    .replace(/[В«В»"'`]/g, '')
    .replace(/[.,!?():;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const urlToken = value => {
    try {
      const url = new URL(String(value || ''), location.origin);
      return decodeURIComponent(url.pathname)
        .replace(/^\/media(?=\/)/i, '')
        .toLowerCase();
    } catch (_error) {
      return decodeURIComponent(String(value || ''))
        .replace(/^\/?media(?=\/)/i, '')
        .replace(/^(?!\/)/, '/')
        .toLowerCase();
    }
  };
  const visible = node => {
    if (!node) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const clickNode = async node => {
    if (!node) return false;
    node.scrollIntoView({ block: 'center', inline: 'center' });
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
      node.dispatchEvent(new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window
      }));
    });
    await sleep(220);
    return true;
  };
  const itemLabel = normalize(options.categoryLabel || '');
  const getTriggers = () => {
    const seen = new Set();
    const result = [];
    for (const node of document.querySelectorAll('[data-slot="dialog-trigger"],button,[role="button"]')) {
      if (!visible(node)) continue;
      if (seen.has(node)) continue;
      const text = normalize(node.innerText || node.textContent);
      const hasImage = Boolean(node.querySelector('img'));
      const isDirectTrigger = node.getAttribute('data-slot') === 'dialog-trigger';
      if (!isDirectTrigger && (!hasImage || text !== itemLabel)) continue;
      seen.add(node);
      result.push(node);
    }
    return result;
  };
  const getVisibleDialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(visible).slice(-1)[0] || null;
  const getActionButton = dialog => {
    if (!dialog) return null;
    return [...dialog.querySelectorAll('button,[role="button"]')].find(button => {
      if (!visible(button)) return false;
      const text = normalize(button.innerText || button.textContent);
      return text.includes('надеть') || text.includes('снять') || text.includes('использ');
    }) || null;
  };
  const readCurrentCustomization = async kind => {
    if (!kind) return '';
    try {
      const response = await fetch('/api/v2/users/current/', { credentials: 'include' });
      const data = await response.json();
      return data?.[kind]?.high || data?.[kind]?.mid || data?.[kind]?.image?.high || data?.[kind]?.image?.mid || '';
    } catch (_error) {
      return '';
    }
  };
  const closeDialogs = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dialog = getVisibleDialog();
      if (!dialog) break;
      const closeButton = [...document.querySelectorAll('button,[role="button"]')].find(button => {
        if (!visible(button)) return false;
        const text = normalize(button.innerText || button.textContent);
        return !text && String(button.className || '').includes('absolute');
      });
      if (closeButton) {
        await clickNode(closeButton);
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await sleep(180);
    }
  };
  const ensureCustomizationTab = async () => {
    const tab = [...document.querySelectorAll('[role="tab"],button')].find(node => {
      if (!visible(node)) return false;
      return normalize(node.innerText || node.textContent) === 'кастомизация';
    });
    if (!tab) return false;
    if (tab.getAttribute('data-state') === 'active') return true;
    await clickNode(tab);
    await sleep(600);
    return true;
  };
  const inspectTrigger = async index => {
    const triggers = getTriggers();
    const trigger = triggers[index];
    if (!trigger) return null;
    const reactPropKey = Object.keys(trigger).find(key => key.startsWith('__reactProps$'));
    const reactFiberKey = Object.keys(trigger).find(key => key.startsWith('__reactFiber$'));
    const reactProps = reactPropKey ? trigger[reactPropKey] : null;
    const image = reactProps?.children?.props?.imgSrc
      || trigger.querySelector('img')?.currentSrc
      || trigger.querySelector('img')?.src
      || '';
    const imageKey = urlToken(image);
    const itemName = String(reactProps?.children?.props?.name || '').trim();
    const isUsing = Boolean(reactProps?.children?.props?.isUsing);

    const searchItemMeta = root => {
      const queue = [root];
      const seen = new WeakSet();

      while (queue.length) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (seen.has(node)) continue;
        seen.add(node);

        const candidate = node?.pendingProps?.item || node?.memoizedProps?.item || node?.item;
        if (candidate && typeof candidate === 'object' && Number(candidate?.id || 0) > 0) {
          return {
            itemId: Number(candidate.id || 0),
            itemDir: String(candidate?.dir || '').trim(),
            imageItemId: Number(candidate?.image_item?.id || 0) || null,
            imageItemType: String(candidate?.image_item?.type || '').trim(),
            imageItemName: String(candidate?.image_item?.name || '').trim()
          };
        }

        for (const value of Object.values(node)) {
          if (value && typeof value === 'object') queue.push(value);
        }
      }

      return null;
    };

    const itemMeta = reactFiberKey ? searchItemMeta(trigger[reactFiberKey]) : null;
    return {
      index,
      image,
      imageKey,
      itemId: Number(itemMeta?.itemId || 0) || null,
      itemDir: itemMeta?.itemDir || '',
      itemName: itemMeta?.imageItemName || itemName,
      canWear: !isUsing,
      isEquipped: isUsing
    };
  };
  const clickAction = async (index, actionText) => {
    await closeDialogs();
    const triggers = getTriggers();
    const trigger = triggers[index];
    if (!trigger) return false;
    await clickNode(trigger);
    await sleep(420);
    const dialog = getVisibleDialog();
    const actionButton = getActionButton(dialog);
    const normalizedAction = normalize(actionButton?.innerText || actionButton?.textContent || '');
    if (!actionButton || !normalizedAction.includes(actionText)) {
      await closeDialogs();
      return false;
    }
    await clickNode(actionButton);
    await sleep(1600);
    await closeDialogs();
    return true;
  };

  return (async () => {
    try {
      await ensureCustomizationTab();
      await closeDialogs();

      const triggers = getTriggers();
      if (!triggers.length) {
        const bodyText = normalize(document.body?.innerText || '');
        return {
          status: 'no-items',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          reason: bodyText.includes('нет результатов') ? 'Нет результатов' : 'Нет предметов'
        };
      }

      const equippedImageKey = urlToken(options.equippedImage || '');
      const currentUser = await fetch('/api/v2/users/current/', { credentials: 'include' }).then(response => response.json()).catch(() => null);
      const currentUserId = Number(currentUser?.id || 0);
      if (!currentUserId) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: 'Не удалось определить текущего пользователя для API инвентаря.'
        };
      }
      const customizationKind = options.categoryKey === 'avatars'
        ? 'avatar'
        : options.categoryKey === 'wallpapers'
        ? 'wallpaper'
        : options.categoryKey === 'frames'
          ? 'frame'
          : '';
      const rawItems = [];
      for (let index = 0; index < triggers.length; index += 1) {
        const info = await inspectTrigger(index);
        if (info) rawItems.push(info);
      }

      const uniqueItems = [];
      const seenItems = new Set();
      for (const info of rawItems) {
        const key = info.itemId ? `id:${info.itemId}` : info.imageKey ? `img:${info.imageKey}` : `idx:${info.index}`;
        if (seenItems.has(key)) continue;
        seenItems.add(key);
        uniqueItems.push(info);
      }

      const hasEquippedItem = uniqueItems.some(info => info.isEquipped);
      if (uniqueItems.length < 2 && (equippedImageKey || hasEquippedItem)) {
        return {
          status: 'not-enough-items',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          itemCount: uniqueItems.length
        };
      }

      let equipped = null;
      let alternative = null;
      if (equippedImageKey) {
        for (const info of uniqueItems) {
          if (info?.imageKey && info.imageKey === equippedImageKey) {
            equipped = info;
            break;
          }
        }
        if (!equipped) {
          return {
            status: 'missing-original',
            changed: false,
            categoryKey: options.categoryKey,
            categoryLabel: options.categoryLabel,
            reason: 'Текущий предмет не найден в инвентаре для возврата.'
          };
        }
      }

      for (const info of uniqueItems) {
        if (!equipped && info.isEquipped) equipped = info;
        if (!alternative && info.canWear && (!equippedImageKey || info.imageKey !== equippedImageKey)) alternative = info;
        if (equipped && alternative && alternative.index !== equipped.index) break;
      }

      if (!alternative && !equippedImageKey && !equipped) {
        alternative = uniqueItems.find(info => info.itemId) || null;
      }

      if (alternative && equipped && alternative.index === equipped.index) {
        alternative = null;
        for (const info of uniqueItems) {
          if (info.index === equipped.index) continue;
          if (info?.canWear) {
            alternative = info;
            break;
          }
        }
      }

      if (!alternative) {
        await closeDialogs();
        return {
          status: 'no-alternative',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          equippedIndex: equipped?.index ?? null
        };
      }

      const applyByApi = async itemId => {
        const response = await fetch(`/api/inventory/${currentUserId}/`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ item: Number(itemId) })
        });
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          throw new Error(text || `HTTP ${response.status}`);
        }
        return response.text().catch(() => '');
      };

      if (!alternative.itemId) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: `Не удалось определить item.id для ${options.categoryLabel || options.categoryKey}.`
        };
      }

      let changed = false;
      try {
        await applyByApi(alternative.itemId);
        changed = true;
      } catch (error) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: `Не удалось применить другой предмет через API (${options.categoryLabel || options.categoryKey}): ${error?.message || error}`
        };
      }
      if (!changed) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: `Не удалось надеть другой предмет через API (${options.categoryLabel || options.categoryKey}).`
        };
      }

      if (customizationKind) {
        const changedAsset = await readCurrentCustomization(customizationKind);
        if (urlToken(changedAsset) !== alternative.imageKey) {
          return {
            status: 'error',
            changed: false,
            categoryKey: options.categoryKey,
            categoryLabel: options.categoryLabel,
            error: `Сайт не применил другой предмет (${options.categoryLabel || options.categoryKey}).`
          };
        }
      }

      let restored = !options.restoreOriginal;
      if (options.restoreOriginal && equipped && equipped.index !== alternative.index && equipped.itemId) {
        try {
          await applyByApi(equipped.itemId);
          restored = true;
        } catch (_error) {
          restored = false;
        }
        if (restored && customizationKind && equippedImageKey) {
          const restoredAsset = await readCurrentCustomization(customizationKind);
          restored = urlToken(restoredAsset) === equippedImageKey;
        }
      }

      return {
        status: 'changed',
        changed: true,
        restored,
        categoryKey: options.categoryKey,
        categoryLabel: options.categoryLabel,
        equippedIndex: equipped?.index ?? null,
        equippedImage: equipped?.image || '',
        equippedItemId: equipped?.itemId ?? null,
        alternativeIndex: alternative.index,
        alternativeImage: alternative.image || '',
        alternativeItemId: alternative.itemId ?? null,
        alternativeName: alternative.itemName || '',
        itemCount: uniqueItems.length
      };
    } catch (error) {
      return {
        status: 'error',
        changed: false,
        categoryKey: options.categoryKey,
        categoryLabel: options.categoryLabel,
        error: error?.message || String(error)
      };
    }
  })();
}

function inventoryRestoreScript(options = {}) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const urlToken = value => {
    try {
      const url = new URL(String(value || ''), location.origin);
      return decodeURIComponent(url.pathname)
        .replace(/^\/media(?=\/)/i, '')
        .toLowerCase();
    } catch (_error) {
      return decodeURIComponent(String(value || ''))
        .replace(/^\/?media(?=\/)/i, '')
        .replace(/^(?!\/)/, '/')
        .toLowerCase();
    }
  };
  const normalize = value => String(value || '')
    .toLowerCase()
    .replace(/\u0451/g, '\u0435')
    .replace(/[В«В»"'`]/g, '')
    .replace(/[.,!?():;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const visible = node => {
    if (!node) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const clickNode = async node => {
    if (!node) return false;
    node.scrollIntoView({ block: 'center', inline: 'center' });
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
      node.dispatchEvent(new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window
      }));
    });
    await sleep(300);
    return true;
  };
  const getVisibleDialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(visible).slice(-1)[0] || null;
  const closeDialogs = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dialog = getVisibleDialog();
      if (!dialog) break;
      const closeButton = [...document.querySelectorAll('button,[role="button"]')].find(button => {
        if (!visible(button)) return false;
        const text = normalize(button.innerText || button.textContent);
        return !text && String(button.className || '').includes('absolute');
      });
      if (closeButton) {
        await clickNode(closeButton);
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await sleep(180);
    }
  };
  const getTriggers = () => [...document.querySelectorAll('[data-slot="dialog-trigger"],button,[role="button"]')]
    .filter(node => visible(node) && (node.getAttribute('data-slot') === 'dialog-trigger' || node.querySelector('img')));
  const inspectTrigger = index => {
    const trigger = getTriggers()[index];
    if (!trigger) return null;
    const reactPropKey = Object.keys(trigger).find(key => key.startsWith('__reactProps$'));
    const reactFiberKey = Object.keys(trigger).find(key => key.startsWith('__reactFiber$'));
    const reactProps = reactPropKey ? trigger[reactPropKey] : null;
    const image = reactProps?.children?.props?.imgSrc
      || trigger.querySelector('img')?.currentSrc
      || trigger.querySelector('img')?.src
      || '';
    const imageKey = urlToken(image);
    const isUsing = Boolean(reactProps?.children?.props?.isUsing);

    const searchItemMeta = root => {
      const queue = [root];
      const seen = new WeakSet();
      while (queue.length) {
        const node = queue.shift();
        if (!node || typeof node !== 'object' || seen.has(node)) continue;
        seen.add(node);
        const candidate = node?.pendingProps?.item || node?.memoizedProps?.item || node?.item;
        if (candidate && typeof candidate === 'object' && Number(candidate?.id || 0) > 0) {
          return Number(candidate.id || 0);
        }
        for (const value of Object.values(node)) {
          if (value && typeof value === 'object') queue.push(value);
        }
      }
      return null;
    };

    return {
      index,
      image,
      imageKey,
      isEquipped: isUsing,
      itemId: reactFiberKey ? searchItemMeta(trigger[reactFiberKey]) : null
    };
  };
  const clickDialogAction = async (index, actionText) => {
    await closeDialogs();
    const trigger = getTriggers()[index];
    if (!trigger) return false;
    await clickNode(trigger);
    await sleep(420);
    const dialog = getVisibleDialog();
    const actionButton = [...(dialog?.querySelectorAll('button,[role="button"]') || [])].find(button => {
      if (!visible(button)) return false;
      return normalize(button.innerText || button.textContent).includes(actionText);
    });
    if (!actionButton) {
      await closeDialogs();
      return false;
    }
    await clickNode(actionButton);
    await sleep(1600);
    await closeDialogs();
    return true;
  };

  return (async () => {
    try {
      const currentUser = await fetch('/api/v2/users/current/', { credentials: 'include' }).then(response => response.json()).catch(() => null);
      const currentUserId = Number(currentUser?.id || 0);
      const itemId = Number(options.itemId || 0);
      if (!currentUserId) {
        return {
          status: 'error',
          restored: false,
          error: 'Не удалось определить пользователя для возврата кастомизации.'
        };
      }

      if (options.unequip) {
        await closeDialogs();
        const expectedImageKey = urlToken(options.expectedImage || '');
        const inspected = getTriggers().map((_, index) => inspectTrigger(index)).filter(Boolean);
        const target = inspected.find(info => expectedImageKey && info.imageKey === expectedImageKey) ||
          inspected.find(info => info.isEquipped);
        if (!target) {
          return {
            status: 'restored',
            restored: true,
            itemId: null,
            unequipped: true,
            reason: 'Предмет уже снят.'
          };
        }
        const unequipped = await clickDialogAction(target.index, 'снять');
        if (!unequipped) {
          return {
            status: 'error',
            restored: false,
            error: 'Не удалось нажать кнопку снятия предмета кастомизации.'
          };
        }
        await sleep(1000);
        return {
          status: 'restored',
          restored: true,
          itemId: null,
          unequipped: true
        };
      }

      if (!itemId) {
        return {
          status: 'error',
          restored: false,
          error: 'Не удалось определить исходный item для возврата.'
        };
      }

      const response = await fetch(`/api/inventory/${currentUserId}/`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ item: itemId })
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        return {
          status: 'error',
          restored: false,
          error: text || `HTTP ${response.status}`
        };
      }

      await sleep(1200);
      const expectedImage = String(options.expectedImage || '');
      const kind = options.categoryKey === 'avatars'
        ? 'avatar'
        : options.categoryKey === 'wallpapers'
        ? 'wallpaper'
        : options.categoryKey === 'frames'
          ? 'frame'
          : '';

      if (kind && expectedImage) {
        const refreshedUser = await fetch('/api/v2/users/current/', { credentials: 'include' }).then(result => result.json()).catch(() => null);
        const currentImage = refreshedUser?.[kind]?.high ||
          refreshedUser?.[kind]?.mid ||
          refreshedUser?.[kind]?.image?.high ||
          refreshedUser?.[kind]?.image?.mid ||
          '';
        if (urlToken(currentImage) !== urlToken(expectedImage)) {
          return {
            status: 'error',
            restored: false,
            error: 'Сайт не вернул исходный предмет кастомизации.'
          };
        }
      }

      return {
        status: 'restored',
        restored: true,
        itemId
      };
    } catch (error) {
      return {
        status: 'error',
        restored: false,
        error: error?.message || String(error)
      };
    }
  })();
}

async function runTitleRatingTask(message, windowId) {
  const url = message?.url;
  const rating = Number(message?.rating || 10) || 10;
  if (!url) throw new Error('Не передан URL тайтла для оценки.');

  return withTab(url, windowId, async tabId => {
    await waitForFunction(tabId, () => {
      return [...document.querySelectorAll('button')].some(button => {
        const text = (button.innerText || button.textContent || '').trim();
        return text.includes('Оценить') || text.includes('Оценка:');
      });
    }, 25000, 'Кнопка оценки тайтла не появилась.');

    const result = await runScript(tabId, async targetRating => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const clickButton = matcher => {
        const buttons = [...document.querySelectorAll('button, [role="button"]')];
        const button = buttons.find(node => matcher((node.innerText || node.textContent || '').trim(), node));
        if (!button) return false;
        button.click();
        return true;
      };

      const opened = clickButton(text => text.includes('Оценить') || text.includes('Оценка:'));
      if (!opened) {
        throw new Error('Не удалось открыть окно оценки.');
      }

      await sleep(500);

      const clickedRating = clickButton(text => text === String(targetRating));
      if (!clickedRating) {
        throw new Error(`Не удалось выбрать оценку ${targetRating}.`);
      }

      await sleep(1500);
      const ratingApplied = [...document.querySelectorAll('button')].some(button => {
        const text = (button.innerText || button.textContent || '').trim();
        return text.includes(`Оценка: ${targetRating}`);
      });

      return {
        opened: true,
        rating: targetRating,
        ratingApplied
      };
    }, [rating]);

    return result;
  });
}

async function runCommentVoteTask(message, windowId) {
  const urls = Array.isArray(message?.urls) ? message.urls.filter(Boolean) : [];
  const maxClicks = Math.max(Number(message?.maxClicks || 1), 1);
  if (!urls.length) throw new Error('Не переданы URL для оценки комментариев.');

  const results = [];
  let clicked = 0;

  for (const url of urls) {
    if (clicked >= maxClicks) break;

    const result = await withTab(url, windowId, async tabId => {
      await waitForFunction(tabId, () => {
        return document.querySelectorAll('button[data-sentry-component="LikeButton"]').length > 0;
      }, 25000, 'Кнопки лайков комментариев не появились.');

      const clickResult = await runScript(tabId, () => {
        const normalize = value => String(value || '')
          .toLowerCase()
          .replace(/\u0451/g, '\u0435')
          .replace(/[«»"'`]/g, '')
          .replace(/[.,!?():;]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const visible = el => {
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const looksLikeCommentAction = button => {
          if (!button) return false;
          const scope = button.closest('article, li, section, div');
          const text = normalize(scope?.innerText || button.parentElement?.innerText || '');
          return text.includes('ответить') && (
            text.includes('назад') ||
            text.includes('дней') ||
            text.includes('дня') ||
            text.includes('месяц') ||
            text.includes('месяца') ||
            text.includes('месяцев') ||
            text.includes('час') ||
            text.includes('мин') ||
            text.includes('только что')
          );
        };

        const buttons = [...document.querySelectorAll('button[data-sentry-component="LikeButton"]')].filter(visible);
        const commentButtons = buttons.filter(looksLikeCommentAction);
        const target = commentButtons.find(button => (button.innerText || button.textContent || '').trim() === '0')
          || commentButtons[0]
          || null;
        if (!target) {
          return {
            clicked: false,
            title: document.title,
            foundButtons: buttons.length,
            foundCommentButtons: commentButtons.length
          };
        }

        target.click();
        return {
          clicked: true,
          title: document.title,
          label: (target.innerText || target.textContent || '').trim(),
          foundButtons: buttons.length,
          foundCommentButtons: commentButtons.length
        };
      });

      if (clickResult?.clicked) await delay(1800);
      return clickResult;
    });

    results.push({
      url,
      ...result
    });

    if (result?.clicked) clicked += 1;
  }

  return {
    clicked,
    results
  };
}

async function runGuildJoinTask(message, windowId) {
  const url = message?.url;
  if (!url) throw new Error('\u041d\u0435 \u043f\u0435\u0440\u0435\u0434\u0430\u043d URL \u0433\u0438\u043b\u044c\u0434\u0438\u0438.');

  return withTab(url, windowId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && Boolean(document.body),
      25000,
      '\u0421\u0442\u0440\u0430\u043d\u0438\u0446\u0430 \u0433\u0438\u043b\u044c\u0434\u0438\u0438 \u043d\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043b\u0430\u0441\u044c.'
    );

    return runScript(tabId, async () => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const normalize = value => String(value || '')
        .toLowerCase()
        .replace(/\u0451/g, '\u0435')
        .replace(/[В«В»"'`]/g, '')
        .replace(/[.,!?():;]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const visible = node => {
        if (!node) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const textMatches = (text, values) => values.some(value => text.includes(value));
      const controls = () => [...document.querySelectorAll('button, [role="button"], a')].filter(visible);
      const bodyText = () => normalize(document.body?.innerText || '');
      const readGuildMeta = () => {
        const scripts = [...document.scripts];
        for (const script of scripts) {
          const text = String(script.textContent || '');
          if (!text.includes('members_count') || !text.includes('max_members_count')) continue;

          const membersMatch = text.match(/"members_count":\s*(\d+)/);
          const maxMatch = text.match(/"max_members_count":\s*(\d+)/);
          const isPublicMatch = text.match(/"is_public":\s*(true|false)/);
          const isWaitingMatch = text.match(/"is_waiting":\s*(true|false)/);
          const isMemberMatch = text.match(/"is_member":\s*(true|false)/);

          if (!membersMatch || !maxMatch) continue;
          return {
            membersCount: Number(membersMatch[1]),
            maxMembersCount: Number(maxMatch[1]),
            isPublic: isPublicMatch ? isPublicMatch[1] === 'true' : null,
            isWaiting: isWaitingMatch ? isWaitingMatch[1] === 'true' : null,
            isMember: isMemberMatch ? isMemberMatch[1] === 'true' : null
          };
        }
        return null;
      };
      const successTexts = [
        '\u0437\u0430\u044f\u0432\u043a\u0430 \u043e\u0442\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u0430',
        '\u043e\u0436\u0438\u0434\u0430\u0435\u0442 \u0440\u0430\u0441\u0441\u043c\u043e\u0442\u0440\u0435\u043d\u0438\u044f',
        '\u043e\u0442\u043e\u0437\u0432\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
        '\u0432\u044b \u0443\u0436\u0435 \u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u0438',
        '\u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u0438'
      ];
      const startTexts = [
        '\u043f\u043e\u0434\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
        '\u0432\u0441\u0442\u0443\u043f\u0438\u0442\u044c',
        '\u043f\u0440\u0438\u0441\u043e\u0435\u0434\u0438\u043d\u0438\u0442\u044c\u0441\u044f'
      ];
      const confirmTexts = [
        '\u043e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c',
        '\u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044c',
        '\u043f\u043e\u0434\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
        '\u0432\u0441\u0442\u0443\u043f\u0438\u0442\u044c'
      ];

      const guildMeta = readGuildMeta();
      if (guildMeta?.isMember) {
        return {
          applied: false,
          status: 'already_member',
          title: document.title,
          guild: guildMeta
        };
      }

      if (guildMeta?.isWaiting) {
        return {
          applied: false,
          status: 'already_requested',
          title: document.title,
          guild: guildMeta
        };
      }

      if (
        guildMeta &&
        Number.isFinite(guildMeta.membersCount) &&
        Number.isFinite(guildMeta.maxMembersCount) &&
        guildMeta.maxMembersCount > 0 &&
        guildMeta.membersCount >= guildMeta.maxMembersCount
      ) {
        return {
          applied: false,
          status: 'full',
          title: document.title,
          guild: guildMeta
        };
      }

      if (textMatches(bodyText(), successTexts)) {
        return {
          applied: false,
          status: 'already_requested',
          title: document.title,
          guild: guildMeta
        };
      }

      const startButton = controls().find(node => textMatches(normalize(node.innerText || node.textContent), startTexts));
      if (!startButton) {
        return {
          applied: false,
          status: 'no_button',
          title: document.title,
          guild: guildMeta
        };
      }

      startButton.click();
      await sleep(500);

      const note = [...document.querySelectorAll('textarea, [contenteditable="true"]')].find(visible);
      if (note) {
        if ('value' in note) {
          note.value = note.value || '.';
          note.dispatchEvent(new Event('input', { bubbles: true }));
          note.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          note.textContent = note.textContent || '.';
          note.dispatchEvent(new InputEvent('input', { bubbles: true, data: '.' }));
        }
        await sleep(250);
      }

      const confirmButton = controls().find(node => {
        if (node === startButton) return false;
        return textMatches(normalize(node.innerText || node.textContent), confirmTexts);
      });
      if (confirmButton) confirmButton.click();

      for (let attempt = 0; attempt < 20; attempt += 1) {
        await sleep(400);
        if (textMatches(bodyText(), successTexts)) {
          return {
            applied: true,
            status: 'submitted',
            title: document.title,
            guild: guildMeta
          };
        }
      }

      return {
        applied: Boolean(confirmButton),
        status: 'unknown',
        title: document.title,
        guild: guildMeta
      };
    });
  });
}

async function runRemangaApi(message, sender) {
  const endpoint = String(message?.endpoint || '').trim();
  if (!endpoint) throw new Error('Не передан endpoint для API-запроса.');

  const tabId = await resolveRemangaTabId(sender?.tab?.id, sender?.tab?.windowId);
  if (!tabId) {
    throw new Error('Не удалось найти вкладку ReManga для API-запроса.');
  }

  return runScript(tabId, async request => {
    const method = String(request?.method || 'GET').toUpperCase();
    const endpoint = String(request?.endpoint || '').trim();
    const url = endpoint.startsWith('http')
      ? endpoint
      : new URL(endpoint, location.origin).toString();
    const headers = {
      Accept: 'application/json, text/plain, */*',
      ...(request?.headers && typeof request.headers === 'object' ? request.headers : {})
    };
    const options = {
      method,
      credentials: 'include',
      headers
    };

    if (request?.body !== undefined && request?.body !== null && method !== 'GET' && method !== 'HEAD') {
      if (!options.headers['Content-Type']) {
        options.headers['Content-Type'] = 'application/json';
      }
      options.body = typeof request.body === 'string'
        ? request.body
        : JSON.stringify(request.body);
    }

    const response = await fetch(url, options);
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    const rawText = await response.text();
    let data = null;

    if (rawText) {
      if (contentType.includes('application/json')) {
        try {
          data = JSON.parse(rawText);
        } catch (_error) {
          data = null;
        }
      } else {
        data = rawText;
      }
    }

    return {
      status: Number(response.status || 0),
      ok: Boolean(response.ok),
      url: response.url,
      contentType,
      data,
      text: rawText
    };
  }, [message]);
}

async function runProfileContextApi(message, windowId, sourceTabId = null) {
  const url = String(message?.url || '').trim();
  const endpoint = String(message?.endpoint || '').trim();
  if (!url) throw new Error('Не передан URL профиля для context API.');
  if (!endpoint) throw new Error('Не передан endpoint для context API.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && /\/user\/\d+\/about/.test(location.pathname),
      25000,
      'Профиль для context API не загрузился.'
    );

    await delay(1500);

    return runScript(tabId, async request => {
      const method = String(request?.method || 'GET').toUpperCase();
      const endpoint = String(request?.endpoint || '').trim();
      const url = endpoint.startsWith('http')
        ? endpoint
        : new URL(endpoint, location.origin).toString();
      const headers = {
        Accept: 'application/json, text/plain, */*',
        ...(request?.headers && typeof request.headers === 'object' ? request.headers : {})
      };
      const options = {
        method,
        credentials: 'include',
        headers
      };

      if (request?.body !== undefined && request?.body !== null && method !== 'GET' && method !== 'HEAD') {
        if (!options.headers['Content-Type']) {
          options.headers['Content-Type'] = 'application/json';
        }
        options.body = typeof request.body === 'string'
          ? request.body
          : JSON.stringify(request.body);
      }

      const response = await fetch(url, options);
      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      const rawText = await response.text();
      let data = null;

      if (rawText) {
        if (contentType.includes('application/json')) {
          try {
            data = JSON.parse(rawText);
          } catch (_error) {
            data = null;
          }
        } else {
          data = rawText;
        }
      }

      return {
        status: Number(response.status || 0),
        ok: Boolean(response.ok),
        url: response.url,
        contentType,
        data,
        text: rawText,
        pageHref: location.href
      };
    }, [message]);
  });
}

async function runProfileVisitTask(message, windowId, sourceTabId = null) {
  const url = message?.url;
  if (!url) throw new Error('Не передан URL профиля.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && /\/user\/\d+\/about/.test(location.pathname),
      25000,
      'Профиль пользователя не загрузился.'
    );

    const result = await runScript(tabId, async () => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const smoothVisit = async () => {
        const root = document.scrollingElement || document.documentElement || document.body;
        if (!root) return;
        root.scrollTo({ top: 0, behavior: 'instant' });
        await sleep(700);
        root.scrollTo({ top: Math.max(320, Math.floor((root.scrollHeight || 0) * 0.25)), behavior: 'instant' });
        await sleep(1100);
        root.scrollTo({ top: 0, behavior: 'instant' });
      };

      await sleep(2500);
      await smoothVisit();
      await sleep(1200);
      return {
        visited: true,
        href: location.href,
        title: document.title
      };
    });

    return result;
  });
}

async function runFriendRequestPageTask(message, windowId, sourceTabId = null) {
  const url = message?.url;
  if (!url) throw new Error('Не передан URL профиля для заявки в друзья.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && /\/user\/\d+\/about/.test(location.pathname),
      25000,
      'Профиль для заявки в друзья не загрузился.'
    );

    return runScript(tabId, async () => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const normalize = value => String(value || '')
        .toLowerCase()
        .replace(/\u0451/g, '\u0435')
        .replace(/[«»"'`]/g, '')
        .replace(/[.,!?():;]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const visible = node => {
        if (!node) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const clickNode = async node => {
        if (!node) return false;
        node.scrollIntoView({ block: 'center', inline: 'center' });
        node.click?.();
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
          node.dispatchEvent(new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window
          }));
        });
        await sleep(300);
        return true;
      };
      const buttons = () => [...document.querySelectorAll('button,[role="button"],a')].filter(visible);
      const findFriendButton = () => buttons().find(node => {
        const text = normalize(node.innerText || node.textContent);
        return text.includes('друз') || text.includes('заявка в друзья');
      }) || null;
      const findFriendMenu = () => [...document.querySelectorAll('[role="menu"]')].filter(visible).slice(-1)[0] || null;
      const findFriendSubmit = menu => {
        if (!menu) return null;
        return [...menu.querySelectorAll('button[type="submit"],button,[role="button"]')].find(button => {
          if (!visible(button)) return false;
          if (button.getAttribute('type') === 'submit') return true;
          const text = normalize(button.innerText || button.textContent);
          return text.includes('отправ') || text.includes('добав') || text.includes('заявк');
        }) || null;
      };

      const initialButton = findFriendButton();
      if (!initialButton) {
        return {
          applied: false,
          status: 'no_button',
          href: location.href,
          title: document.title
        };
      }

      const initialText = normalize(initialButton.innerText || initialButton.textContent);
      if (initialText.includes('отмен') || initialText.includes('принят') || initialText.includes('в друзьях')) {
        return {
          applied: false,
          status: 'already_sent',
          href: location.href,
          title: document.title,
          buttonText: initialText
        };
      }

      await clickNode(initialButton);
      await sleep(700);

      const friendMenu = findFriendMenu();
      const submitButton = findFriendSubmit(friendMenu);
      if (submitButton) {
        await clickNode(submitButton);
      }

      await sleep(2200);
      const nextText = normalize(findFriendButton()?.innerText || findFriendButton()?.textContent || '');
      return {
        applied: true,
        status: nextText && nextText !== initialText ? 'submitted' : submitButton ? 'submitted' : 'clicked',
        href: location.href,
        title: document.title,
        buttonText: nextText || initialText
      };
    });
  });
}

async function withTab(url, windowId, runner) {
  const tabId = await createInactiveTab(url, windowId);
  try {
    await waitForTabComplete(tabId, VISIT_TIMEOUT_MS);
    await delay(1000);
    return await runner(tabId);
  } finally {
    await removeTab(tabId);
  }
}

function createInactiveTab(url, windowId) {
  return new Promise((resolve, reject) => {
    const createOptions = {
      url,
      active: false
    };
    if (Number.isInteger(windowId)) {
      createOptions.windowId = windowId;
    }

    chrome.tabs.create(createOptions, tab => {
      if (chrome.runtime.lastError || !tab?.id) {
        reject(new Error(getChromeRuntimeError('Не удалось открыть вкладку.')));
        return;
      }
      resolve(tab.id);
    });
  });
}

function getTabSafe(tabId) {
  return new Promise(resolve => {
    if (!tabId) {
      resolve(null);
      return;
    }
    chrome.tabs.get(tabId, tab => {
      if (chrome.runtime.lastError || !tab?.id) {
        resolve(null);
        return;
      }
      resolve(tab);
    });
  });
}

async function navigateTab(tabId, url) {
  await new Promise((resolve, reject) => {
    chrome.tabs.update(tabId, { url }, tab => {
      if (chrome.runtime.lastError || !tab?.id) {
        reject(new Error(getChromeRuntimeError('Не удалось обновить вкладку.')));
        return;
      }
      resolve();
    });
  });
  await waitForTabComplete(tabId, VISIT_TIMEOUT_MS);
  await delay(900);
}

async function waitForInventoryReady(tabId) {
  await waitForFunction(tabId, () => {
    const text = document.body?.innerText || '';
    return location.pathname.includes('/inventory') && text.length > 0;
  }, 25000, 'Рнвентарь не загрузился.');
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const finish = error => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };

    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'complete') finish();
    };

    const onRemoved = removedTabId => {
      if (removedTabId !== tabId) return;
      finish(new Error('Вкладка была закрыта до завершения операции.'));
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    timer = setTimeout(() => finish(new Error('Таймаут загрузки вкладки.')), timeoutMs);

    chrome.tabs.get(tabId, tab => {
      if (chrome.runtime.lastError) {
        finish(new Error(getChromeRuntimeError('Не удалось получить состояние вкладки.')));
        return;
      }
      if (tab?.status === 'complete') finish();
    });
  });
}

function runScript(tabId, func, args = []) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        func,
        args
      },
      results => {
        if (chrome.runtime.lastError) {
          reject(new Error(getChromeRuntimeError('Не удалось выполнить код во вкладке.')));
          return;
        }

        const firstResult = results?.[0];
        if (!firstResult) {
          reject(new Error('Не удалось получить результат выполнения во вкладке.'));
          return;
        }

        if (firstResult.exceptionDetails) {
          const description = firstResult.exceptionDetails.exception?.description
            || firstResult.exceptionDetails.text
            || 'Неизвестная ошибка скрипта.';
          reject(new Error(description));
          return;
        }

        resolve(firstResult.result);
      }
    );
  });
}

async function waitForFunction(tabId, func, timeoutMs, errorMessage, args = []) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    let result = null;
    try {
      result = await runScript(tabId, func, args);
    } catch (error) {
      const message = String(error?.message || error || '');
      const isTransient = (
        message.includes('The tab was closed')
        || message.includes('Frame with ID 0 is showing error page')
        || message.includes('Cannot access contents of')
        || message.includes('No tab with id')
        || message.includes('before a response was received')
      );
      if (!isTransient) throw error;
    }
    if (result) return result;
    await delay(500);
  }
  throw new Error(errorMessage);
}

function removeTab(tabId) {
  return new Promise(resolve => {
    chrome.tabs.remove(tabId, () => resolve());
  });
}

function getChromeRuntimeError(fallback) {
  return chrome.runtime.lastError?.message || fallback;
}

async function recordBackgroundDiagnostic(type, message, sender, errorMessage) {
  try {
    const entries = await new Promise(resolve => {
      chrome.storage.local.get(['smbp-diagnostics'], data => {
        resolve(Array.isArray(data?.['smbp-diagnostics']) ? data['smbp-diagnostics'] : []);
      });
    });

    entries.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      at: new Date().toISOString(),
      level: 'error',
      scope: 'background',
      type: 'runtime_failure',
      message: String(errorMessage || 'Неизвестная ошибка background.'),
      details: {
        handler: String(type || ''),
        senderTabId: Number(sender?.tab?.id || 0) || null,
        senderWindowId: Number(sender?.tab?.windowId || 0) || null,
        request: safeCloneBackgroundMessage(message)
      }
    });

    await new Promise(resolve => {
      chrome.storage.local.set({
        'smbp-diagnostics': entries.slice(0, 120)
      }, () => resolve());
    });
  } catch (_error) {
    // Diagnostics must never break the primary response path.
  }
}

function safeCloneBackgroundMessage(message) {
  if (!message || typeof message !== 'object') return null;
  return {
    type: message.type ? String(message.type) : '',
    mode: message.mode ? String(message.mode) : '',
    endpoint: message.endpoint ? String(message.endpoint) : '',
    url: message.url ? String(message.url) : '',
    taskId: Number(message.taskId || 0) || null
  };
}

async function resolveRemangaTabId(sourceTabId, preferredWindowId) {
  const sourceTab = await getTabSafe(sourceTabId);
  if (sourceTab?.id && isRemangaUrl(sourceTab.url)) return sourceTab.id;

  const tabs = await queryTabs({ url: REMANGA_TAB_URL_PATTERNS });
  const preferredWindowTab = tabs.find(tab => tab.windowId === preferredWindowId && isRemangaUrl(tab.url));
  if (preferredWindowTab?.id) return preferredWindowTab.id;

  const activeTab = tabs.find(tab => tab.active && isRemangaUrl(tab.url));
  if (activeTab?.id) return activeTab.id;

  return tabs.find(tab => isRemangaUrl(tab.url))?.id || null;
}

async function getBattlepassState(message, sender) {
  const sourceTabId = Number(message?.tabId || sender?.tab?.id || 0) || null;
  const cacheKey = `${Number(sender?.tab?.windowId || 0)}:${sourceTabId || 0}`;
  const force = Boolean(message?.force);

  if (!force && battlepassStateCache.data && battlepassStateCache.key === cacheKey) {
    const ageMs = Date.now() - Number(battlepassStateCache.savedAt || 0);
    if (ageMs >= 0 && ageMs < BATTLEPASS_STATE_CACHE_TTL_MS) {
      return {
        tasksPayload: battlepassStateCache.data.tasksPayload,
        currentPayload: battlepassStateCache.data.currentPayload,
        cached: true,
        ageMs
      };
    }
  }

  const tabId = await resolveRemangaTabId(sourceTabId, sender?.tab?.windowId);
  if (!tabId) {
    throw new Error('Не удалось найти вкладку ReManga для проверки battlepass.');
  }

  const data = await runScript(tabId, fetchBattlepassStateScript);
  if (!data?.tasksPayload || !data?.currentPayload) {
    throw new Error('Не удалось получить состояние battlepass с сервера.');
  }

  battlepassStateCache = {
    key: cacheKey,
    savedAt: Date.now(),
    data
  };

  return {
    tasksPayload: data.tasksPayload,
    currentPayload: data.currentPayload,
    cached: false,
    ageMs: 0
  };
}

function fetchBattlepassStateScript() {
  return Promise.all([
    fetch('/api/battlepass/tasks/', { credentials: 'include' }).then(response => response.json()),
    fetch('/api/battlepass/current/', { credentials: 'include' }).then(response => response.json())
  ]).then(([tasksPayload, currentPayload]) => ({ tasksPayload, currentPayload }));
}

function queryTabs(queryInfo) {
  return new Promise(resolve => {
    chrome.tabs.query(queryInfo, tabs => resolve(Array.isArray(tabs) ? tabs : []));
  });
}

function isRemangaUrl(url) {
  return getRemangaSiteContext(url).isRemanga;
}

function getRemangaSiteContext(url) {
  try {
    const parsed = new URL(String(url || ''));
    const host = parsed.hostname.toLowerCase();
    const isPrimary = host === REMANGA_PRIMARY_HOST || host.endsWith(`.${REMANGA_PRIMARY_HOST}`);
    const isMirror = host === REMANGA_MIRROR_HOST || host.endsWith(`.${REMANGA_MIRROR_HOST}`);
    return {
      isRemanga: isPrimary || isMirror,
      isPrimary,
      isMirror,
      mode: isMirror ? 'mirror' : 'primary',
      origin: isPrimary || isMirror ? parsed.origin : `https://${REMANGA_PRIMARY_HOST}`
    };
  } catch (_error) {
    return {
      isRemanga: false,
      isPrimary: true,
      isMirror: false,
      mode: 'primary',
      origin: `https://${REMANGA_PRIMARY_HOST}`
    };
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}


/* ==================== end battlepass-background.js ==================== */

(() => {
  const STORE_KEY = 'remanga-helper-state';
  const LOG_LIMIT = 140;
  const SIGNAL_LIMIT = 120;
  const PLAN_LIMIT = 80;
  const REMANGA_PRIMARY = 'https://remanga.org';
  const REMANGA_HOSTS = new Set(['remanga.org', 'xn--80aaig9ahr.xn--c1avg']);
  const CARD_INVENTORY_FALLBACK_INTERVAL = 6;
  const CARD_FARM_DELAY_MS = 300;
  const CARD_SIGNAL_RE = /(card|cards|deck|drop|inventory|character|карточ|карт[ауы]|колод)/i;
  const CARD_DROP_TOAST_RE = /(?:вы получили карту за чтение|вам выпала карточка)/i;
  const CARD_DROP_PARSE_RE = /выпала карточка\s+(.+?)\s*\(([A-ZА-Я0-9+-]+)\)/i;

  const DEFAULT_STATE = {
    siteOrigin: REMANGA_PRIMARY,
    activeTab: 'chapters',
    settings: {
      sourceMode: 'catalog',
      genres: '',
      categories: '',
      titleDirs: '',
      pageTitleDirs: '',
      chapterCount: 10,
      catalogPages: 3,
      minChapters: 50,
      maxChapters: '',
      chaptersPerTitle: 5,
      ordering: '-chapter_date',
      skipLocked: true,
      openChapterPages: false,
      backgroundReader: true,
      readerWaitMs: 1700,
      readerSimulationMode: 'turbo',
      chapterDelayMs: 850,
      selectedDeckId: '',
      commentsCount: 10,
      commentText: 'норм\nнеплохо\nинтересно',
      deleteComments: true,
      commentCooldownMin: 3,
      dailyChaptersTarget: 120,
      dailyLikesTarget: 120,
      farmMaxChapters: 150,
      premiumPlusEnabled: false,
      premiumPlusThemeId: 0,
      premiumPlusThemeName: '',
      premiumPlusThemeCss: '',
      premiumPlusPreview: '',
      premiumPlusBgId: 0,
      premiumPlusBgName: '',
      premiumPlusBgImage: '',
      premiumPlusAvatarId: 0,
      premiumPlusAvatarName: '',
      premiumPlusAvatarImage: '',
      premiumPlusFrameId: 0,
      premiumPlusFrameName: '',
      premiumPlusFrameImage: '',
      ppHidePromo: false,
      ppHideRecommend: false,
      ppHideAvatarPremium: false,
      ppHideProfilePremium: false,
      ppPseudoPremium: false
    },
    lightning: { day: '', commentsDone: 0, chaptersBaseline: null, userId: 0 },
    likeHistory: [],
    readerTabId: null,
    running: null,
    stopRequested: false,
    plan: [],
    packs: [],
    pendingPack: null,
    cardInventory: null,
    stats: {
      chaptersRead: 0,
      cardSignals: 0,
      packsOpened: 0,
      inventoryCards: 0,
      inventoryUniqueCards: 0,
      newCardsFound: 0,
      rewardCardDrops: 0,
      rewardCoins: 0,
      rewardEvents: 0,
      lastRewardAt: null,
      lastRewardKey: '',
      lastInventoryCheckAt: null,
      lastCardDrop: null,
      lastMergeCard: null,
      cardDropLog: [],
      lastRunAt: null
    },
    logs: [],
    signals: []
  };

  const tagDirectoryCache = { genres: null, categories: null };
  const titleDetailsCache = new Map();
  let farmUntilCardActive = false;
  const shopItemCache = {};

  chrome.runtime.onInstalled.addListener(() => {
    getState().then(state => saveState(state)).catch(() => {});
  });

  // ===== Фоновое авто-выполнение «Мурим» через chrome.alarms — работает, когда браузер свёрнут/в фоне,
  // и стартует вместе с браузером (onStartup). Логика самой автоматизации живёт в контент-скрипте,
  // поэтому SW держит живую вкладку ReManga и дёргает её по будильнику. =====
  const MURIM_AUTO_KEY = 'rh-murim-auto';
  const MURIM_ALARM = 'sailorm-murim-auto';
  const MURIM_PERIOD_MIN = 5;
  const REMANGA_TAB_RE = /:\/\/([^/]*\.)?(remanga\.org|xn--80aaig9ahr\.xn--c1avg)\//i;
  const murimDelay = ms => new Promise(r => setTimeout(r, ms));

  async function isMurimAutoOn() {
    try { const d = await chrome.storage.local.get(MURIM_AUTO_KEY); return !!d[MURIM_AUTO_KEY]; } catch (_e) { return false; }
  }
  function scheduleMurimAlarm() { try { chrome.alarms.create(MURIM_ALARM, { periodInMinutes: MURIM_PERIOD_MIN }); } catch (_e) {} }
  function clearMurimAlarm() { try { chrome.alarms.clear(MURIM_ALARM); } catch (_e) {} }
  async function ensureMurimAlarm() { if (await isMurimAutoOn()) scheduleMurimAlarm(); else clearMurimAlarm(); }

  function waitTabComplete(tabId, timeoutMs = 15000) {
    return new Promise(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; try { chrome.tabs.onUpdated.removeListener(onUpd); } catch (_e) {} resolve(); };
      const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
      chrome.tabs.onUpdated.addListener(onUpd);
      chrome.tabs.get(tabId).then(t => { if (t && t.status === 'complete') finish(); }).catch(() => {});
      setTimeout(finish, timeoutMs);
    });
  }

  // Живая вкладка ReManga: переиспользуем существующую (будим discarded), иначе создаём фоновую.
  async function ensureRemangaTab() {
    let tabs = [];
    try { tabs = await chrome.tabs.query({}); } catch (_e) { return null; }
    const tab = tabs.find(t => REMANGA_TAB_RE.test(t.url || ''));
    if (tab) {
      if (tab.discarded) { try { await chrome.tabs.reload(tab.id); await waitTabComplete(tab.id); await murimDelay(2500); } catch (_e) {} }
      return tab.id;
    }
    try {
      const created = await chrome.tabs.create({ url: 'https://remanga.org/murim-cards', active: false });
      await waitTabComplete(created.id);
      await murimDelay(3000);
      return created.id;
    } catch (_e) { return null; }
  }

  let murimAutoRunning = false;
  async function runMurimAutoNow() {
    if (murimAutoRunning) return;
    if (!(await isMurimAutoOn())) { clearMurimAlarm(); return; }
    murimAutoRunning = true;
    try {
      const tabId = await ensureRemangaTab();
      if (tabId == null) return;
      try { await chrome.tabs.sendMessage(tabId, { action: 'rh_murim_run' }); }
      catch (_e) {
        try { await chrome.tabs.reload(tabId); await waitTabComplete(tabId); await murimDelay(3000); await chrome.tabs.sendMessage(tabId, { action: 'rh_murim_run' }); } catch (_e2) {}
      }
    } finally { murimAutoRunning = false; }
  }

  chrome.runtime.onStartup.addListener(() => { ensureMurimAlarm().then(() => isMurimAutoOn()).then(on => { if (on) runMurimAutoNow(); }); });
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === MURIM_ALARM) runMurimAutoNow(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[MURIM_AUTO_KEY]) return;
    if (changes[MURIM_AUTO_KEY].newValue) { scheduleMurimAlarm(); runMurimAutoNow(); }
    else clearMurimAlarm();
  });
  ensureMurimAlarm();   // при загрузке/пробуждении SW — синхронизируем будильник с флагом (без запуска)

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const action = String(message?.action || '');
    // Чужие сообщения (battlepass использует message.type) — не трогаем, пусть их слушатель ответит.
    if (!action) return false;
    (async () => {
      switch (action) {
        case 'rh_get_state':
          return getState();
        case 'rh_set_active_tab':
          return setActiveTab(message.tab);
        case 'rh_save_settings':
          return saveSettings(message.settings || {});
        case 'rh_clear_logs':
          return clearLogs();
        case 'rh_clear_signals':
          return clearSignals();
        case 'rh_scan_card_inventory':
          return scanCardInventoryNow();
        case 'rh_scan_full_inventory':
          return scanFullInventoryNow();
        case 'rh_merge_cards':
          return mergeCardsNow(message.itemIds, message.type);
        case 'rh_stop':
          return requestStop();
        case 'rh_record_signal':
          return recordSignal(message.signal || {}, sender);
        case 'rh_collect_page_titles':
          return collectPageTitles();
        case 'rh_plan_chapters':
          return planChapters();
        case 'rh_start_reading':
          startRun('reading').catch(error => logError('Чтение остановлено', error));
          return getState();
        case 'rh_start_card_farm':
          farmUntilCard({ continuous: true }).catch(error => logError('Фарм карточек остановлен', error));
          return getState();
        case 'rh_start_card_farm_until_card':
          farmUntilCard({ maxChapters: message.maxChapters }).catch(error => logError('Farm until card stopped', error));
          return getState();
        case 'rh_run_lightning':
          runLightning({ mode: message.mode || 'all' }).catch(error => logError('Молнии остановлены', error));
          return getState();
        case 'rh_run_comments':
          runLightning({ mode: 'comments' }).catch(error => logError('Молнии остановлены', error));
          return getState();
        case 'rh_lightning_status':
          return lightningStatus();
        case 'rh_subscription_status':
          return getSubscriptionStatus();
        case 'rh_set_norma_lock':
          return setNormaLock(message.locked);
        case 'rh_run_likes':
          runLikes().catch(error => logError('Лайки остановлены', error));
          return getState();
        case 'rh_like_status':
          return likeStatus();
        case 'rh_clear_like_history':
          return updateState(next => { next.likeHistory = []; return next; });
        case 'rh_list_shop_items':
          return listShopItems(message.type, message.pages);
        case 'rh_set_premium_item':
          return setPremiumItem(message);
        case 'rh_list_packs':
          return refreshPacks();
        case 'rh_open_pack':
          return openSelectedPack(message.deckId);
        case 'rh_choose_pack_card':
          return choosePendingPackCard(message.cardId);
        case 'rh_list_shop_decks':
          return listShopDecks(await getState());
        case 'rh_deck_pool':
          return getDeckPool(message.deckId, await getState());
        case 'rh_fetch_tg':
          return fetchTelegramPosts(message.url);
        default:
          throw new Error(`Неизвестная команда: ${action}`);
      }
    })()
      .then(data => sendResponse({ ok: true, data }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  });

  async function getState() {
    const stored = await chrome.storage.local.get(STORE_KEY);
    return mergeState(stored[STORE_KEY] || {});
  }

  // Тянет публичную веб-превью ТГ-канала (t.me/s/<channel>) и достаёт тексты постов.
  // Фон имеет host_permissions на t.me → CORS не мешает (в отличие от контент-скрипта).
  async function fetchTelegramPosts(url) {
    const response = await fetch(url, { method: 'GET', headers: { accept: 'text/html,*/*' } });
    const html = await response.text();
    const texts = [];
    const re = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
    let m;
    while ((m = re.exec(html)) !== null && texts.length < 60) {
      const t = m[1]
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
        .replace(/&[a-z]+;/gi, ' ')
        .replace(/\s+/g, ' ').trim();
      if (t) texts.push(t);
    }
    return { ok: response.ok, status: response.status, texts };
  }

  async function saveState(state) {
    const next = mergeState(state || {});
    next.logs = trimArray(next.logs, LOG_LIMIT);
    next.signals = trimArray(next.signals, SIGNAL_LIMIT);
    next.plan = trimArray(next.plan, PLAN_LIMIT);
    await chrome.storage.local.set({ [STORE_KEY]: next });
    return next;
  }

  function mergeState(state) {
    const settings = { ...DEFAULT_STATE.settings, ...(state.settings || {}) };
    const stats = { ...DEFAULT_STATE.stats, ...(state.stats || {}) };
    const running = normalizeRunningState(state.running || null, stats);
    return {
      ...DEFAULT_STATE,
      ...state,
      settings,
      running,
      stopRequested: running ? Boolean(state.stopRequested) : false,
      pendingPack: state.pendingPack || null,
      stats,
      logs: Array.isArray(state.logs) ? state.logs : [],
      signals: Array.isArray(state.signals) ? state.signals : [],
      plan: Array.isArray(state.plan) ? state.plan : [],
      packs: Array.isArray(state.packs) ? state.packs : []
    };
  }

  function normalizeRunningState(running, stats) {
    if (!running) return null;
    const status = String(running.status || '');
    const lastActivity = Math.max(Number(stats?.lastRunAt || 0), Number(running.startedAt || 0));
    if (status === 'stopping' && lastActivity && Date.now() - lastActivity > 45000) {
      return null;
    }
    return running;
  }

  function trimArray(value, limit) {
    return Array.isArray(value) ? value.slice(0, limit) : [];
  }

  async function updateState(mutator) {
    const state = await getState();
    const result = await mutator(state);
    return saveState(result || state);
  }

  async function setActiveTab(tab) {
    return updateState(state => {
      state.activeTab = String(tab || 'chapters');
      return state;
    });
  }

  async function saveSettings(settings) {
    return updateState(state => {
      const { siteOrigin, ...nextSettings } = settings || {};
      state.settings = normalizeSettings({ ...state.settings, ...nextSettings });
      state.siteOrigin = normalizeOrigin(siteOrigin || state.siteOrigin || REMANGA_PRIMARY);
      return state;
    });
  }

  function normalizeSettings(settings) {
    const next = { ...DEFAULT_STATE.settings, ...(settings || {}) };
    next.chapterCount = clampInt(next.chapterCount, 1, 100, 10);
    next.catalogPages = clampInt(next.catalogPages, 1, 12, 3);
    next.minChapters = next.minChapters === '' ? '' : clampInt(next.minChapters, 0, 10000, 0);
    next.maxChapters = next.maxChapters === '' ? '' : clampInt(next.maxChapters, 1, 10000, 0);
    next.chaptersPerTitle = clampInt(next.chaptersPerTitle, 1, 50, 5);
    next.readerWaitMs = clampInt(next.readerWaitMs, 400, 30000, 1700);
    next.readerSimulationMode = ['turbo', 'fast', 'balanced', 'natural'].includes(next.readerSimulationMode)
      ? next.readerSimulationMode
      : 'turbo';
    next.chapterDelayMs = clampInt(next.chapterDelayMs, 100, 60000, 850);
    next.sourceMode = ['catalog', 'direct', 'page'].includes(next.sourceMode) ? next.sourceMode : 'catalog';
    next.ordering = String(next.ordering || '-chapter_date');
    next.skipLocked = Boolean(next.skipLocked);
    next.openChapterPages = Boolean(next.openChapterPages);
    next.backgroundReader = next.backgroundReader !== false;
    next.commentsCount = clampInt(next.commentsCount, 0, 10, 0);
    next.commentText = String(next.commentText || 'норм').slice(0, 500) || 'норм';
    next.deleteComments = next.deleteComments !== false;
    next.commentCooldownMin = clampInt(next.commentCooldownMin, 1, 10, 3);
    next.dailyChaptersTarget = clampInt(next.dailyChaptersTarget, 0, 300, 120);
    next.dailyLikesTarget = clampInt(next.dailyLikesTarget, 0, 500, 120);
    next.farmMaxChapters = clampInt(next.farmMaxChapters, 1, 1000, 150);
    next.premiumPlusEnabled = Boolean(next.premiumPlusEnabled);
    next.premiumPlusThemeId = clampInt(next.premiumPlusThemeId, 0, 1000000000, 0);
    next.premiumPlusThemeName = String(next.premiumPlusThemeName || '');
    next.premiumPlusThemeCss = String(next.premiumPlusThemeCss || '');
    next.premiumPlusPreview = String(next.premiumPlusPreview || '');
    next.premiumPlusBgId = clampInt(next.premiumPlusBgId, 0, 1000000000, 0);
    next.premiumPlusBgName = String(next.premiumPlusBgName || '');
    next.premiumPlusBgImage = String(next.premiumPlusBgImage || '');
    next.premiumPlusAvatarId = clampInt(next.premiumPlusAvatarId, 0, 1000000000, 0);
    next.premiumPlusAvatarName = String(next.premiumPlusAvatarName || '');
    next.premiumPlusAvatarImage = String(next.premiumPlusAvatarImage || '');
    next.premiumPlusFrameId = clampInt(next.premiumPlusFrameId, 0, 1000000000, 0);
    next.premiumPlusFrameName = String(next.premiumPlusFrameName || '');
    next.premiumPlusFrameImage = String(next.premiumPlusFrameImage || '');
    next.ppHidePromo = Boolean(next.ppHidePromo);
    next.ppHideRecommend = Boolean(next.ppHideRecommend);
    next.ppHideAvatarPremium = Boolean(next.ppHideAvatarPremium);
    next.ppHideProfilePremium = Boolean(next.ppHideProfilePremium);
    next.ppPseudoPremium = Boolean(next.ppPseudoPremium);
    return next;
  }

  function clampInt(value, min, max, fallback) {
    const number = Number.parseInt(value, 10);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  async function clearLogs() {
    return updateState(state => {
      state.logs = [];
      return state;
    });
  }

  async function clearSignals() {
    return updateState(state => {
      state.signals = [];
      state.stats.cardSignals = 0;
      state.stats.newCardsFound = 0;
      state.stats.lastCardDrop = null;
      return state;
    });
  }

  async function scanCardInventoryNow() {
    const state = await getState();
    const snapshot = await snapshotCardInventory(state);
    return updateState(next => {
      applyInventorySnapshot(next, snapshot);
      pushLog(next, 'success', `Инвентарь карт проверен: ${snapshot.totalStacks} карт, ${snapshot.entries.length} уникальных.`);
      return next;
    });
  }

  async function requestStop() {
    return updateState(state => {
      state.stopRequested = true;
      if (state.running) state.running.status = 'stopping';
      pushLog(state, 'warn', 'Остановка запрошена.');
      return state;
    });
  }

  async function logInfo(message, details) {
    return updateState(state => {
      pushLog(state, 'info', message, details);
      return state;
    });
  }

  async function logError(message, error) {
    return updateState(state => {
      pushLog(state, 'error', `${message}: ${error?.message || error}`);
      state.running = null;
      return state;
    });
  }

  function pushLog(state, type, message, details) {
    state.logs = [
      {
        time: Date.now(),
        type: String(type || 'info'),
        message: String(message || ''),
        details: details || null
      },
      ...(Array.isArray(state.logs) ? state.logs : [])
    ].slice(0, LOG_LIMIT);
  }

  async function recordSignal(signal, sender) {
    return updateState(state => {
      const normalized = normalizeSignal(signal, sender);
      state.signals = [normalized, ...(state.signals || [])].slice(0, SIGNAL_LIMIT);
      if (normalized.important) state.stats.cardSignals += 1;
      const payload = tryParseJson(normalized.text);
      if (payload) applyRewardsFromPayload(state, payload, { url: normalized.url, source: normalized.kind });
      recordDomCardDropSignal(state, normalized);
      return state;
    });
  }

  function recordDomCardDropSignal(state, signal) {
    if (!['dom', 'reader-card-drop'].includes(String(signal.kind || ''))) return;
    if (!CARD_DROP_TOAST_RE.test(signal.text || '')) return;

    const parsed = parseDomCardDrop(signal.text, signal.meta);
    const chapter = findChapterForSignal(state, signal.url);
    const duplicate = isRecentSameCardDrop(state, parsed, 10 * 60 * 1000);
    if (!duplicate) state.stats.newCardsFound += 1;
    state.stats.lastCardDrop = {
      source: 'dom-toast',
      time: signal.time || Date.now(),
      chapter,
      cards: [parsed]
    };
    pushLog(state, duplicate ? 'info' : 'success', duplicate
      ? `Дроп карты уже был зафиксирован: ${parsed.name}.`
      : `Дроп карты в ридере: ${parsed.name}${parsed.rank ? ` (${parsed.rank})` : ''}.`);
  }

  function parseDomCardDrop(text, meta = {}) {
    const match = String(text || '').match(CARD_DROP_PARSE_RE);
    const name = (meta?.cardName || match?.[1] || 'New card').replace(/\s+/g, ' ').trim();
    const rank = (meta?.rank || match?.[2] || '').replace(/\s+/g, ' ').trim();
    return {
      name,
      rank,
      title: '',
      delta: 1,
      source: 'reader-toast'
    };
  }

  function findChapterForSignal(state, url) {
    const urlInfo = parseMangaUrl(url);
    const plan = Array.isArray(state.plan) ? state.plan : [];
    const byChapter = urlInfo?.chapterId ? plan.find(item => Number(item.id) === Number(urlInfo.chapterId)) : null;
    const byDir = urlInfo?.dir ? plan.find(item => String(item.dir || '') === urlInfo.dir) : null;
    const found = byChapter || byDir;
    if (found) {
      return {
        id: found.id,
        title: found.title,
        index: found.index,
        url: found.url
      };
    }
    const currentTitle = String(state.running?.current || '').split(', глава ')[0].trim();
    return {
      id: urlInfo?.chapterId || null,
      title: currentTitle,
      index: '',
      url: String(url || '')
    };
  }

  function parseMangaUrl(url) {
    try {
      const parsed = new URL(String(url || ''));
      const match = parsed.pathname.match(/^\/manga\/([^/]+)\/(\d+)/i);
      if (!match) return null;
      return {
        dir: decodeURIComponent(match[1]),
        chapterId: Number(match[2] || 0) || null
      };
    } catch (_error) {
      return null;
    }
  }

  function isRecentSameCardDrop(state, card, ttlMs) {
    const last = state.stats?.lastCardDrop;
    if (!last?.time || Date.now() - Number(last.time) > ttlMs) return false;
    const cards = Array.isArray(last.cards) ? last.cards : [];
    return cards.some(item => {
      const sameName = card?.name && item?.name && String(item.name).trim() === String(card.name).trim();
      const sameRank = !card?.rank || !item?.rank || String(item.rank).trim() === String(card.rank).trim();
      return sameName && sameRank;
    });
  }

  function normalizeSignal(signal, sender) {
    const url = String(signal.url || sender?.tab?.url || '').slice(0, 280);
    const text = String(signal.text || signal.message || '').replace(/\s+/g, ' ').trim().slice(0, 800);
    const kind = String(signal.kind || signal.source || 'signal').slice(0, 80);
    const important = Boolean(signal.important || CARD_SIGNAL_RE.test(`${url} ${text} ${kind}`));
    return {
      time: Date.now(),
      kind,
      title: String(signal.title || '').slice(0, 160),
      url,
      status: signal.status || null,
      text,
      important,
      meta: compactObject(signal.meta || null)
    };
  }

  function compactObject(value) {
    if (!value || typeof value !== 'object') return null;
    const out = {};
    for (const [key, entry] of Object.entries(value).slice(0, 10)) {
      if (entry === null || entry === undefined) continue;
      out[key] = typeof entry === 'object' ? JSON.stringify(entry).slice(0, 180) : String(entry).slice(0, 180);
    }
    return out;
  }

  function tryParseJson(text) {
    if (!text || typeof text !== 'string') return null;
    const value = text.trim();
    if (!value || !/^[{[]/.test(value)) return null;
    try {
      return JSON.parse(value);
    } catch (_error) {
      return null;
    }
  }

  function normalizeOrigin(origin) {
    try {
      const url = new URL(String(origin || REMANGA_PRIMARY));
      if (REMANGA_HOSTS.has(url.hostname)) return url.origin;
    } catch (_error) {}
    return REMANGA_PRIMARY;
  }

  function siteUrl(state, path = '/') {
    return new URL(String(path || '/'), normalizeOrigin(state.siteOrigin)).toString();
  }

  async function api(path, options = {}, stateArg = null) {
    const state = stateArg || await getState();
    const method = String(options.method || 'GET').toUpperCase();
    const headers = {
      Accept: 'application/json, text/plain, */*',
      ...(options.headers || {})
    };
    let body = options.body;
    if (body && typeof body === 'object' && !(body instanceof FormData)) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      body = JSON.stringify(body);
    }
    const url = /^https?:\/\//i.test(String(path)) ? String(path) : siteUrl(state, path);
    const response = await fetch(url, {
      method,
      headers,
      body,
      credentials: 'include'
    });
    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    let payload = text;
    if (contentType.includes('json') && text) {
      try {
        payload = JSON.parse(text);
      } catch (_error) {
        payload = text;
      }
    }
    if (!response.ok) {
      if (!options.retrying && [429, 502, 503, 504].includes(response.status)) {
        const retryAfter = clampInt(response.headers.get('retry-after'), 0, 10, 0) * 1000;
        await sleep(retryAfter || 900);
        return api(path, { ...options, retrying: true }, state);
      }
      const message = extractApiMessage(payload) || `${response.status} ${response.statusText}`.trim();
      throw new Error(`${message} (HTTP ${response.status})`);
    }
    return payload;
  }

  function apiGet(path, state) {
    return api(path, { method: 'GET' }, state);
  }

  function apiPost(path, body, state) {
    return api(path, { method: 'POST', body }, state);
  }

  function extractApiMessage(payload) {
    if (!payload) return '';
    if (typeof payload === 'string') return payload.replace(/\s+/g, ' ').trim().slice(0, 240);
    if (typeof payload.detail === 'string') return payload.detail;
    if (Array.isArray(payload.detail) && payload.detail.length) return extractApiMessage(payload.detail[0]);
    if (typeof payload.message === 'string') return payload.message;
    if (typeof payload.error === 'string') return payload.error;
    return '';
  }

  async function scanPayloadSignals(payload, meta) {
    const rewards = await recordRewardsFromPayload(payload, meta);
    const found = findCardSignals(payload);
    if (!found.length) return { rewards, cardRewards: rewards.filter(isCardReward), signalCount: 0 };
    await updateState(state => {
      for (const item of found.slice(0, 5)) {
        state.signals.unshift({
          time: Date.now(),
          kind: 'api-payload',
          title: item.title,
          url: String(meta?.url || '').slice(0, 280),
          status: null,
          text: item.text,
          important: true,
          meta: { path: item.path, method: meta?.method || 'GET' }
        });
        state.stats.cardSignals += 1;
      }
      state.signals = state.signals.slice(0, SIGNAL_LIMIT);
      return state;
    });
    return { rewards, cardRewards: rewards.filter(isCardReward), signalCount: found.length };
  }

  function isCardReward(reward) {
    return String(reward?.type || reward?.reward_type || '').toLowerCase() === 'card';
  }

  async function recordRewardsFromPayload(payload, meta = {}) {
    const rewards = extractRewards(payload);
    if (!rewards.length) return [];
    await updateState(state => {
      applyRewardsFromPayload(state, payload, meta);
      return state;
    });
    return rewards;
  }

  function applyRewardsFromPayload(state, payload, meta = {}) {
    const rewards = extractRewards(payload);
    if (!rewards.length) return null;

    const key = makeRewardKey(rewards, meta);
    const now = Date.now();
    if (key && state.stats.lastRewardKey === key && now - Number(state.stats.lastRewardAt || 0) < 10000) {
      return null;
    }

    const cards = [];
    let coins = 0;
    let eventPoints = 0;
    for (const reward of rewards) {
      const type = String(reward?.type || reward?.reward_type || '').toLowerCase();
      if (type === 'coins') coins += Number(reward?.value || reward?.amount || 0) || 0;
      if (type === 'event_points') eventPoints += Number(reward?.value || reward?.amount || 0) || 0;
      if (type === 'card') {
        const card = normalizeRewardCard(reward?.value || reward?.card || reward);
        if (card.id || card.name) cards.push(card);
      }
    }

    state.stats.lastRewardAt = now;
    state.stats.lastRewardKey = key;
    state.stats.rewardCoins += coins;
    state.stats.rewardEvents += eventPoints;

    if (cards.length) {
      state.stats.rewardCardDrops += cards.length;
      state.stats.newCardsFound += cards.length;
      state.stats.lastCardDrop = {
        source: 'reward-payload',
        time: now,
        chapter: meta?.chapter ? {
          id: meta.chapter.id,
          title: meta.chapter.title,
          index: meta.chapter.index,
          url: meta.chapter.url
        } : meta?.chapterId ? { id: meta.chapterId, title: '', index: '', url: meta?.url || '' } : null,
        cards: cards.slice(0, 6)
      };
      appendCardDrops(state, cards.slice(0, 6), 'reward');
      pushLog(state, 'success', `Награда за чтение: получено карт: ${cards.length}.`);
    }

    return { rewards, cards, coins, eventPoints };
  }

  function extractRewards(payload) {
    const out = [];
    const queue = [payload];
    const seen = new WeakSet();
    while (queue.length && out.length < 40) {
      const value = queue.shift();
      if (!value || typeof value !== 'object') continue;
      if (seen.has(value)) continue;
      seen.add(value);
      if (Array.isArray(value?.rewards)) out.push(...value.rewards.filter(Boolean));
      for (const entry of Object.values(value).slice(0, 80)) {
        if (entry && typeof entry === 'object') queue.push(entry);
      }
    }
    return out;
  }

  function makeRewardKey(rewards, meta) {
    try {
      const parts = rewards.map(reward => {
        const value = reward?.value;
        const cardId = value && typeof value === 'object' ? value.id || value.card_id || value.card?.id : '';
        return [reward?.action || '', reward?.type || '', cardId || value || reward?.amount || ''].join(':');
      });
      return `${meta?.url || ''}:${meta?.chapterId || meta?.chapter?.id || ''}:${parts.join('|')}`.slice(0, 500);
    } catch (_error) {
      return '';
    }
  }

  function normalizeRewardCard(item) {
    const card = item?.card || item || {};
    const title = card?.title || card?.entity || item?.title || item?.entity || {};
    const character = card?.character || item?.character || {};
    const id = Number(card?.id || item?.card_id || item?.id || 0);
    return {
      id,
      cardId: id,
      name: pickText(character?.name || card?.name || card?.titles || item?.name || `Карта #${id || '?'}`),
      title: pickText(title?.rus_name || title?.main_name || title?.name || title?.titles || title?.dir || ''),
      rank: String(card?.rank || item?.rank || '').replace(/^rank_/i, '').toUpperCase(),
      image: absolutizeMedia(pickImage(card?.cover || card?.image || item?.image || item?.cover || ''))
    };
  }

  function pickText(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      const ru = value.find(item => /ru|rus/i.test(String(item?.lang || item?.language || '')));
      return String(ru?.content || ru?.value || value[0]?.content || value[0]?.value || '');
    }
    if (typeof value === 'object') {
      return String(value.rus_name || value.main_name || value.name || value.content || value.value || '');
    }
    return String(value);
  }

  function pickImage(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return pickImage(value[0]);
    if (typeof value === 'object') {
      return value.high || value.mid || value.low || value.url || value.original?.url || value.default?.url || value.variants?.[0]?.url || '';
    }
    return '';
  }

  function findCardSignals(payload) {
    const found = [];
    const queue = [{ value: payload, path: '$' }];
    const seen = new WeakSet();
    while (queue.length && found.length < 12) {
      const current = queue.shift();
      const value = current.value;
      if (!value) continue;
      if (typeof value === 'string') {
        if (CARD_SIGNAL_RE.test(value)) {
          found.push({ path: current.path, title: 'text', text: value.replace(/\s+/g, ' ').slice(0, 500) });
        }
        continue;
      }
      if (typeof value !== 'object') continue;
      if (seen.has(value)) continue;
      seen.add(value);
      for (const [key, entry] of Object.entries(value).slice(0, 80)) {
        const path = `${current.path}.${key}`;
        const entryText = typeof entry === 'string' ? entry : '';
        if (CARD_SIGNAL_RE.test(`${key} ${entryText}`)) {
          found.push({
            path,
            title: String(key).slice(0, 80),
            text: summarizeValue(entry)
          });
        }
        if (entry && typeof entry === 'object') queue.push({ value: entry, path });
      }
    }
    return found;
  }

  function summarizeValue(value) {
    if (typeof value === 'string') return value.replace(/\s+/g, ' ').slice(0, 500);
    try {
      return JSON.stringify(value).slice(0, 500);
    } catch (_error) {
      return String(value).slice(0, 500);
    }
  }

  async function fetchCatalog(params, state) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
      if (Array.isArray(value)) {
        for (const item of value) query.append(key, String(item));
      } else if (value !== undefined && value !== null && value !== '') {
        query.append(key, String(value));
      }
    }
    return apiGet(`/api/v2/search/catalog/?${query.toString()}`, state);
  }

  async function fetchTagDirectory(field, state) {
    const key = field === 'genres' ? 'genres' : 'categories';
    if (tagDirectoryCache[key]) return tagDirectoryCache[key];
    const payload = await apiGet(`/api/v2/titles/${key}/`, state);
    tagDirectoryCache[key] = Array.isArray(payload) ? payload : [];
    return tagDirectoryCache[key];
  }

  async function resolveTagIds(field, source, state) {
    const names = parseList(source);
    if (!names.length) return [];
    const directory = await fetchTagDirectory(field, state);
    const resolved = [];
    for (const name of names) {
      const directId = Number(name);
      if (Number.isInteger(directId) && directId > 0) {
        resolved.push(directId);
        continue;
      }
      const normalized = normalizeText(name);
      const match = directory.find(item => {
        return normalizeText(item?.name) === normalized ||
          normalizeText(item?.dir) === normalized ||
          normalizeText(item?.rus_name) === normalized;
      });
      if (Number(match?.id || 0) > 0) resolved.push(Number(match.id));
    }
    return uniqueNumbers(resolved);
  }

  function parseList(value) {
    return String(value || '')
      .split(/[\n,;]+/)
      .map(item => item.trim())
      .filter(Boolean);
  }

  function parseTitleDirs(value) {
    const raw = parseList(value).flatMap(item => {
      const match = item.match(/\/manga\/([^/?#]+)/i);
      return [match ? match[1] : item];
    });
    return [...new Set(raw.map(item => item.replace(/[^a-zA-Z0-9_-]/g, '').trim()).filter(Boolean))];
  }

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\p{L}\p{N}_ -]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function uniqueNumbers(values) {
    return [...new Set(values.map(Number).filter(value => Number.isInteger(value) && value > 0))];
  }

  async function collectTitleCandidates(settings, state) {
    if (settings.sourceMode === 'direct') {
      return parseTitleDirs(settings.titleDirs).map(dir => ({ dir, name: dir, reason: 'manual' }));
    }
    if (settings.sourceMode === 'page') {
      return parseTitleDirs(settings.pageTitleDirs).map(dir => ({ dir, name: dir, reason: 'page' }));
    }

    const genreIds = await resolveTagIds('genres', settings.genres, state);
    const categoryIds = await resolveTagIds('categories', settings.categories, state);
    const candidates = new Map();
    const pages = clampInt(settings.catalogPages, 1, 12, 3);

    const baseParams = { count: 30, ordering: settings.ordering || '-chapter_date' };
    if (genreIds.length) baseParams.genres = genreIds;
    if (categoryIds.length) baseParams.categories = categoryIds;
    if (genreIds.length || categoryIds.length) baseParams.unstrict_search_fields = ['genres', 'categories'];
    if (settings.minChapters !== '') baseParams.count_chapters_gte = Number(settings.minChapters);
    if (settings.maxChapters !== '') baseParams.count_chapters_lte = Number(settings.maxChapters);

    // Fetch all catalog pages in parallel (no global rate limiter), keep page order for priority.
    const payloads = await Promise.all(
      Array.from({ length: pages }, (_, i) => fetchCatalog({ ...baseParams, page: i + 1 }, state).catch(() => null))
    );
    for (let i = 0; i < payloads.length; i += 1) {
      const results = Array.isArray(payloads[i]?.results) ? payloads[i].results : [];
      for (const title of results) {
        const dir = String(title?.dir || '').trim();
        if (!dir || candidates.has(dir)) continue;
        candidates.set(dir, {
          dir,
          name: title?.rus_name || title?.main_name || title?.en_name || dir,
          reason: `catalog:${i + 1}`,
          countChapters: Number(title?.count_chapters || 0),
          rating: Number(title?.avg_rating || 0)
        });
      }
    }
    return [...candidates.values()];
  }

  async function getTitleDetails(dir, state) {
    const cacheKey = `${normalizeOrigin(state.siteOrigin)}:${dir}`;
    if (titleDetailsCache.has(cacheKey)) return titleDetailsCache.get(cacheKey);
    const details = await apiGet(`/api/v2/titles/${encodeURIComponent(dir)}/`, state);
    titleDetailsCache.set(cacheKey, details);
    return details;
  }

  function getTitleLicenseBlockReason(title) {
    const status = normalizeText(`${title?.status?.name || ''} ${title?.translate_status?.name || ''}`);
    if (title?.is_licensed || status.includes('лиценз')) return 'licensed';
    return '';
  }

  function getUnreadChapterStartIndex(title) {
    const continueIndex = Number(title?.continue_reading?.index || 0);
    const currentIndex = Number(title?.current_reading?.index || 0);
    const nextAfterCurrent = currentIndex > 0 ? currentIndex + 1 : 0;
    return Math.max(continueIndex || 0, nextAfterCurrent || 0);
  }

  function isLockedChapter(chapter) {
    if (!chapter) return true;
    if (chapter?.is_bought || chapter?.is_free_today) return false;
    const priceValue = chapter?.price;
    const numericPrice = Number.parseFloat(String(priceValue ?? '').replace(',', '.'));
    const hasPrice = priceValue !== null && priceValue !== undefined && String(priceValue).trim() !== '' &&
      (!Number.isFinite(numericPrice) || numericPrice > 0);
    return Boolean(chapter?.is_paid || hasPrice || Number(chapter?.purchase_type || 0) === 3);
  }

  function isViewedChapter(chapter) {
    return Boolean(
      chapter?.viewed ||
      chapter?.is_viewed ||
      chapter?.is_read ||
      chapter?.user_data?.viewed ||
      chapter?.user_data?.is_viewed ||
      chapter?.user?.viewed ||
      chapter?.reading?.viewed
    );
  }

  async function getReadableChapters(candidate, limit, settings, state) {
    const details = await getTitleDetails(candidate.dir, state);
    if (getTitleLicenseBlockReason(details)) return [];
    const branch = Array.isArray(details?.branches) ? details.branches[0] : null;
    if (!branch?.id) return [];
    const unreadStartIndex = getUnreadChapterStartIndex(details);
    const out = [];
    const seen = new Set();

    const append = payload => {
      const chapters = Array.isArray(payload?.results) ? payload.results : [];
      for (const chapter of chapters) {
        const id = Number(chapter?.id || 0);
        const index = Number(chapter?.index || 0);
        const locked = isLockedChapter(chapter);
        const read = isViewedChapter(chapter) || (unreadStartIndex > 0 && index > 0 && index < unreadStartIndex);
        if (!id || seen.has(id)) continue;
        if (!chapter?.is_published) continue;
        if (settings.skipLocked && locked) continue;
        if (read) continue; // пропуск прочитанных встроен (перечитка не засчитывается)
        seen.add(id);
        out.push({
          id,
          index,
          dir: candidate.dir,
          title: candidate.name || details?.rus_name || details?.main_name || candidate.dir,
          branchId: Number(branch.id),
          url: siteUrl(state, `/manga/${candidate.dir}/${id}?page=1`)
        });
        if (out.length >= limit) break;
      }
    };

    for (let page = 1; page <= 4 && out.length < limit; page += 1) {
      const payload = await apiGet(`/api/v2/titles/chapters/?branch_id=${branch.id}&chapter=&ordering=index&count=30&page=${page}&user_data=1`, state);
      append(payload);
      if (!payload?.next) break;
    }
    for (let page = 1; page <= 3 && out.length < limit; page += 1) {
      const payload = await apiGet(`/api/v2/titles/chapters/?branch_id=${branch.id}&chapter=&ordering=-index&count=30&page=${page}&user_data=1`, state);
      append(payload);
      if (!payload?.next) break;
    }
    return out;
  }

  async function buildChapterPlan(state) {
    const settings = normalizeSettings(state.settings);
    const target = settings.chapterCount;
    const perTitle = settings.chaptersPerTitle;
    const candidates = await collectTitleCandidates(settings, state);
    const shuffled = shuffle(candidates);
    const plan = [];
    const rejected = [];
    const CONCURRENCY = 6;

    // Resolve readable chapters for several candidates in parallel (per-title
    // detail + chapter fetches were the main bottleneck when done one by one).
    for (let i = 0; i < shuffled.length && plan.length < target; i += CONCURRENCY) {
      const batch = shuffled.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map(candidate =>
        getReadableChapters(candidate, perTitle, settings, state)
          .then(chapters => ({ candidate, chapters }))
          .catch(error => ({ candidate, chapters: [], error }))
      ));
      for (const { candidate, chapters, error } of results) {
        if (plan.length >= target) break;
        if (error) {
          rejected.push(`${candidate.dir}: ${error?.message || error}`);
          continue;
        }
        if (!chapters.length) {
          rejected.push(`${candidate.dir}: нет подходящих глав`);
          continue;
        }
        plan.push(...chapters);
      }
    }

    return {
      plan: plan.slice(0, target),
      candidates: candidates.length,
      rejected: rejected.slice(0, 20)
    };
  }

  function shuffle(items) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  async function planChapters() {
    const state = await getState();
    await logInfo('Подбираю главы...');
    const result = await buildChapterPlan(state);
    return updateState(next => {
      next.plan = result.plan;
      pushLog(next, 'info', `План готов: ${result.plan.length} глав, кандидатов: ${result.candidates}.`);
      for (const item of result.rejected.slice(0, 5)) pushLog(next, 'muted', item);
      return next;
    });
  }

  async function farmUntilCard(options = {}) {
    if (farmUntilCardActive) return getState();
    farmUntilCardActive = true;
    try {
      return await farmUntilCardInner(options);
    } finally {
      farmUntilCardActive = false;
    }
  }

  async function farmUntilCardInner(options = {}) {
    const startedAt = Date.now();
    const initialState = await getState();
    if (initialState.running) return initialState;
    const settings = normalizeSettings(initialState.settings);
    const continuous = Boolean(options.continuous);
    const maxChapters = clampInt(options.maxChapters || settings.farmMaxChapters || 300, 1, 1000, 300);
    const batchSize = settings.chapterCount;
    let readTotal = 0;

    await updateState(state => {
      pushLog(state, 'info', continuous
        ? `Фарм карт включён. Лимит: ${maxChapters} глав, пачка: ${batchSize}. Выпавшие карты копятся в одно окно.`
        : `Фарм до карты включён. Лимит: ${maxChapters} глав, пачка: ${batchSize}.`);
      return state;
    });

    while (readTotal < maxChapters) {
      const remaining = maxChapters - readTotal;
      const result = await startRun('cards', {
        chapterLimit: Math.min(batchSize, remaining),
        untilCardBatch: !continuous,
        progressOffset: readTotal,
        progressTotal: maxChapters,
        runStartedAt: startedAt,
        suppressCompletionLog: true
      });
      readTotal += Number(result?.chaptersRead || 0);

      const state = await getState();
      if (!continuous && hasCardDropSince(state, startedAt)) {
        await updateState(next => {
          pushLog(next, 'success', `Фарм до карты завершён: карта найдена после ${readTotal} глав.`);
          return next;
        });
        return state;
      }
      if (result?.stopped) {
        await updateState(next => {
          pushLog(next, 'warn', `Фарм до карты остановлен вручную. Прочитано глав: ${readTotal}.`);
          return next;
        });
        return state;
      }
      if (result?.noPlan || !result?.chaptersRead) {
        await updateState(next => {
          pushLog(next, 'warn', `Фарм остановлен: больше нет подходящих глав. Прочитано: ${readTotal}.`);
          return next;
        });
        return state;
      }
    }

    return updateState(state => {
      pushLog(state, continuous ? 'success' : 'warn', continuous
        ? `Фарм завершён: прочитано ${readTotal} глав.`
        : `Фарм до карты дошёл до лимита ${maxChapters} глав, карта не найдена.`);
      return state;
    });
  }

  function hasCardDropSince(state, startedAt) {
    const drop = state?.stats?.lastCardDrop;
    return Boolean(drop?.time && Number(drop.time) >= startedAt);
  }

  async function startRun(mode, options = {}) {
    let state = await getState();
    if (state.running) throw new Error('Уже выполняется другая операция.');

    state.stopRequested = false;
    state.running = {
      type: mode,
      status: 'planning',
      startedAt: Number(options.runStartedAt || 0) || Date.now(),
      done: Number(options.progressOffset || 0) || 0,
      total: Number(options.progressTotal || 0) || 0,
      current: '',
      untilCard: Boolean(options.untilCardBatch)
    };
    if (mode === 'cards') {
      state.settings.backgroundReader = state.settings.backgroundReader !== false;
      // fast API reading like the daily norm — cards still drop via /api/activity/views/.
      // The per-chapter pause is a local constant (CARD_FARM_DELAY_MS); the user's
      // chapterDelayMs setting is left untouched.
    }
    pushLog(state, 'info', mode === 'cards' ? 'Запускаю фарм карточек через чтение.' : 'Запускаю чтение глав.');
    if (mode === 'cards') {
      pushLog(state, 'info', 'Формула фарма: быстрое API-чтение (как в норме), подтверждение инвентарём.');
    }
    state = await saveState(state);

    const planState = options.chapterLimit
      ? { ...state, settings: { ...state.settings, chapterCount: options.chapterLimit } }
      : state;
    const result = await buildChapterPlan(planState);
    state = await updateState(next => {
      next.plan = result.plan;
      if (next.running) {
        next.running.status = 'running';
        next.running.total = Number(options.progressTotal || 0) || result.plan.length;
      }
      pushLog(next, 'info', `Найдено глав для запуска: ${result.plan.length}.`);
      return next;
    });

    if (!result.plan.length) {
      await updateState(next => {
        next.running = null;
        pushLog(next, 'warn', 'Нет подходящих глав для чтения.');
        return next;
      });
      return { stopped: false, noPlan: true, chaptersRead: 0 };
    }

    let inventorySnapshot = null;
    if (mode === 'cards') {
      inventorySnapshot = await snapshotCardInventory(state).catch(error => {
        pushBackgroundWarning(`Не удалось сделать стартовый снимок инвентаря: ${error?.message || error}`);
        return null;
      });
      if (inventorySnapshot) {
        await updateState(next => {
          applyInventorySnapshot(next, inventorySnapshot);
          pushLog(next, 'info', `Стартовый инвентарь: ${inventorySnapshot.totalStacks} карт.`);
          return next;
        });
      }
    }

    let readInRun = 0;
    let foundCardInRun = false;
    for (let index = 0; index < result.plan.length; index += 1) {
      state = await getState();
      if (state.stopRequested) break;
      const chapter = result.plan[index];
      await updateState(next => {
        if (next.running) {
          next.running.done = (Number(options.progressOffset || 0) || 0) + index;
          next.running.current = `${chapter.title}, глава ${chapter.index || chapter.id}`;
        }
        pushLog(next, 'info', `Читаю: ${chapter.title}, глава ${chapter.index || chapter.id}`);
        return next;
      });

      const useReaderPage = mode !== 'cards' && state.settings.openChapterPages;
      if (useReaderPage) {
        if (mode === 'cards') {
          await openChapterAndFinishInActiveTab(chapter.url, state.settings);
        } else {
          await openChapterInActiveTab(chapter.url, state.settings.readerWaitMs);
        }
      }

      const chapterRewards = mode === 'cards' && useReaderPage
        ? await submitChapterActivityView(chapter, state).catch(error => {
          pushBackgroundWarning(`activity/views после ридера не прошел: ${error?.message || error}`);
          return { rewards: [], cardRewards: [] };
        })
        : await submitChapterView(chapter, state);
      if (mode === 'cards' && inventorySnapshot) {
        const postReadState = await getState();
        const readerDropSeen = hasRecentReaderDrop(postReadState, chapter);
        const mustConfirmDrop = Boolean(chapterRewards?.cardRewards?.length) || readerDropSeen;
        const fallbackInterval = options.untilCardBatch ? 5 : CARD_INVENTORY_FALLBACK_INTERVAL;
        const fallbackCheck = (index + 1) % fallbackInterval === 0 || index === result.plan.length - 1;
        if (mustConfirmDrop || fallbackCheck) {
          await updateState(next => {
            if (next.running) next.running.current = mustConfirmDrop
              ? `Подтверждаю дроп карты: ${chapter.title}`
              : `Фоновая сверка инвентаря: ${chapter.title}`;
            return next;
          });
          const monitorAttempts = mustConfirmDrop ? 5 : options.untilCardBatch ? 1 : 2;
          const monitor = await waitForInventoryChanges(inventorySnapshot, state, chapter, monitorAttempts);
          if (monitor.stopped) break;
          if (monitor.latest) {
            inventorySnapshot = monitor.latest;
            await updateState(next => {
              applyInventorySnapshot(next, monitor.latest);
              recordCardInventoryChanges(next, monitor.changes, chapter);
              return next;
            });
            if (monitor.changes?.length) foundCardInRun = true;
          }
        }
        if (chapterRewards?.cardRewards?.length || readerDropSeen) foundCardInRun = true;
      }
      await updateState(next => {
        next.stats.chaptersRead += 1;
        next.stats.lastRunAt = Date.now();
        if (next.running) next.running.done = (Number(options.progressOffset || 0) || 0) + index + 1;
        return next;
      });
      readInRun += 1;
      if (options.untilCardBatch && foundCardInRun) break;
      await sleep(mode === 'cards' ? CARD_FARM_DELAY_MS : state.settings.chapterDelayMs);
    }

    const finalState = await getState();
    const stopped = Boolean(finalState.stopRequested);
    await updateState(next => {
      if (!options.suppressCompletionLog || stopped) {
        pushLog(next, stopped ? 'warn' : 'success', stopped ? 'Выполнение остановлено.' : 'Выполнение завершено.');
      }
      next.running = null;
      next.stopRequested = false;
      return next;
    });
    return { stopped, noPlan: false, chaptersRead: readInRun, foundCard: foundCardInRun };
  }

  async function submitChapterView(chapter, state) {
    const summary = { rewards: [], cardRewards: [] };
    const addScan = scan => {
      if (!scan) return;
      summary.rewards.push(...(scan.rewards || []));
      summary.cardRewards.push(...(scan.cardRewards || []));
    };
    const first = await apiPost('/api/activity/views/', { chapter: chapter.id }, state).catch(error => {
      throw new Error(`activity/views: ${error?.message || error}`);
    });
    addScan(await scanPayloadSignals(first, { url: '/api/activity/views/', method: 'POST', chapterId: chapter.id, chapter }));
    // view-page page 1 and finish (-1) are independent page markers — fire together.
    const [pageOne, finish] = await Promise.all([
      apiPost('/api/v2/activity/view-page/', { chapter_id: chapter.id, page: 1 }, state).catch(error => {
        pushBackgroundWarning(`view-page 1 не прошел: ${error?.message || error}`);
        return null;
      }),
      apiPost('/api/v2/activity/view-page/', { chapter_id: chapter.id, page: -1 }, state).catch(error => {
        pushBackgroundWarning(`view-page finish не прошел: ${error?.message || error}`);
        return null;
      })
    ]);
    if (pageOne) addScan(await scanPayloadSignals(pageOne, { url: '/api/v2/activity/view-page/', method: 'POST', chapterId: chapter.id, chapter }));
    if (finish) addScan(await scanPayloadSignals(finish, { url: '/api/v2/activity/view-page/', method: 'POST', chapterId: chapter.id, chapter }));
    return summary;
  }

  async function submitChapterActivityView(chapter, state) {
    const summary = { rewards: [], cardRewards: [] };
    const first = await apiPost('/api/activity/views/', { chapter: chapter.id }, state).catch(error => {
      throw new Error(`activity/views: ${error?.message || error}`);
    });
    const scan = await scanPayloadSignals(first, { url: '/api/activity/views/', method: 'POST', chapterId: chapter.id, chapter });
    summary.rewards.push(...(scan.rewards || []));
    summary.cardRewards.push(...(scan.cardRewards || []));
    return summary;
  }

  // ---- ReManga Daily Lightning (молнии): комментарии + дневная цель чтения ----
  // Curated long titles (hundreds of unread chapters) to hit the daily chapter
  // goal fast; falls back to the catalog planner. No battlepass reward claim.
  const LIGHTNING_TITLES = [
    'cultivation-return-on-campus', 'dragon-inside-me', 'mochi-the-pug',
    'forty-millenniums-of-cultivation_', 'dali-si-rizhi', 'i-dont-play-by-the-rules',
    'does-your-mother-need-a-soninlaw', 'peerless-battle-spirit', 'black_haze',
    '1hp-club_', 'the-lich-who-became-a-paladin', 'the-system-of-superior-genius',
    'i-am-not-the-leader', 'legendary_moonlight_sculptor_', 'peerless-alchemist',
    'to-me-the-game-is-murder', 'the-queen-is-busy', 'anyway-its-ok', 'zombie-breaker',
    'losing-money-to-become-the-richest-man-starts-from-the-game', 'the-portal-of-wonderland',
    'a-magnificent-soninlaw', 'children-of-the-moon', 'deity-of-mountains-and-seas',
    'my-wife-is-a-mahayana-big-shot', 'how-to-be-god', 'god-of-war', 'path-of-the-sword',
    'martial-kings-retired-life', 'martial_peak'
  ];

  function lightningTodayKey() {
    // remanga's daily reading norm resets at Moscow midnight (UTC+3), not UTC —
    // key the day on MSK so the helper's counters reset together with the site.
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function lightningEstimate(commentsDone, chaptersToday) {
    return Math.min(60, Math.max(0, commentsDone) * 6) + Math.min(60, Math.floor(Math.max(0, chaptersToday) / 10) * 6);
  }

  function ensureLightningDay(state) {
    const day = lightningTodayKey();
    const fresh = () => ({ day, commentsDone: 0, chaptersBaseline: null, userId: 0, earnedToday: 0, lastBalance: null, lockedManual: false });
    if (!state.lightning || typeof state.lightning !== 'object') state.lightning = fresh();
    if (state.lightning.day !== day) state.lightning = fresh(); // resets at MSK midnight, like the site
    if (state.lightning.earnedToday == null) state.lightning.earnedToday = 0;
    if (state.lightning.lastBalance === undefined) state.lightning.lastBalance = null;
    if (state.lightning.lockedManual === undefined) state.lightning.lockedManual = false;
    return state.lightning;
  }

  // Accumulate REAL lightning earned today from balance increases (so guild/sub
  // multipliers are reflected, and spending packs doesn't subtract from earnings).
  function accrueLightningEarned(lt, balance) {
    if (balance == null || !Number.isFinite(balance)) return;
    if (lt.lastBalance != null && balance > lt.lastBalance) {
      lt.earnedToday = Number(lt.earnedToday || 0) + (balance - lt.lastBalance);
    }
    lt.lastBalance = balance;
  }

  async function fetchLightningBalance(state) {
    try {
      const data = await apiGet('/api/v2/billing/lightning-balance/', state);
      const c = data?.content || data;
      const value = Number(c?.balance_free);
      return Number.isFinite(value) ? value : null;
    } catch (_error) {
      return null;
    }
  }

  async function getProfileChaptersRead(state) {
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт.');
    const profile = await apiGet(`/api/v2/users/${userId}/`, state);
    return { userId, total: Math.max(0, Number(profile?.chapters_read || 0)) };
  }

  async function lightningChaptersToday(state) {
    const { userId, total } = await getProfileChaptersRead(state);
    let baseline = total;
    await updateState(next => {
      const lt = ensureLightningDay(next);
      if (lt.chaptersBaseline === null || Number(lt.userId || 0) !== userId) {
        lt.chaptersBaseline = total;
        lt.userId = userId;
      }
      baseline = Number(lt.chaptersBaseline ?? total);
      return next;
    });
    return Math.max(0, total - baseline);
  }

  async function submitComment(text, state) {
    return apiPost('/api/activity/comments/', { text }, state);
  }

  async function deleteComment(commentId, state) {
    return api(`/api/activity/comments/${commentId}/`, { method: 'DELETE' }, state);
  }

  async function submitChapterViewLight(chapterId, state) {
    return apiPost('/api/activity/views/', { chapter: chapterId }, state);
  }

  async function lightningSleepInterruptible(ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const cur = await getState();
      if (cur.stopRequested) return false;
      await sleep(Math.min(2000, Math.max(0, until - Date.now())));
    }
    return true;
  }

  function commentTextPool(settings) {
    // one comment text per line; remanga rejects comments shorter than 4 NON-SPACE
    // characters (400 "Комментарий меньше допустимого размера в 4 символов"), so drop
    // too-short lines here — otherwise one bad line 400s and aborts the whole run.
    return String(settings.commentText || '')
      .split(/\r?\n/)
      .map(l => l.replace(/\r$/, ''))
      .filter(l => l.replace(/\s/g, '').length >= 4);
  }

  async function runLightningComments(state) {
    const settings = normalizeSettings(state.settings);
    const target = Math.max(0, Math.min(Number(settings.commentsCount || 0), 10));
    if (target <= 0) return 0;
    const cooldown = Math.max(60000, Number(settings.commentCooldownMin || 3) * 60000);
    const pool = commentTextPool(settings);
    if (!pool.length) {
      await updateState(next => { pushLog(next, 'error', 'Тексты комментариев слишком короткие — нужно ≥4 символов без пробелов (напр. «норм», «топчик»). Комментарии пропущены.'); return next; });
      return 0;
    }
    let textIdx = Math.floor(Math.random() * pool.length); // random start, then rotate evenly
    let done = 0;
    for (let i = 0; i < target; i += 1) {
      if ((await getState()).stopRequested) break;
      await updateState(next => {
        if (next.running) next.running.current = `Комментарий ${i + 1}/${target}`;
        pushLog(next, 'info', `Публикую комментарий ${i + 1}/${target}.`);
        return next;
      });
      const text = pool[textIdx % pool.length];
      textIdx += 1;
      const created = await submitComment(text, state);
      const commentId = Number(created?.content?.id || created?.id || 0);
      if (!commentId) throw new Error('Сайт не вернул id комментария.');
      done += 1;
      await updateState(next => {
        const lt = ensureLightningDay(next);
        lt.commentsDone = Math.max(0, Number(lt.commentsDone || 0)) + 1;
        return next;
      });
      if (settings.deleteComments) {
        await sleep(800);
        await deleteComment(commentId, state).catch(() => {});
      }
      if (i < target - 1) {
        const mins = (cooldown / 60000).toFixed(1).replace(/\.0$/, '');
        await updateState(next => {
          if (next.running) next.running.current = `Пауза ~${mins} мин до следующего комментария`;
          return next;
        });
        if (!await lightningSleepInterruptible(cooldown)) break;
      }
    }
    return done;
  }

  async function collectLightningChapters(limit, settings, state) {
    const out = [];
    const seen = new Set();
    const push = chapters => {
      for (const ch of chapters || []) {
        if (!ch?.id || seen.has(ch.id)) continue;
        seen.add(ch.id);
        out.push(ch);
        if (out.length >= limit) return true;
      }
      return out.length >= limit;
    };
    const titles = LIGHTNING_TITLES.map(dir => ({ dir, name: dir }));
    const CONCURRENCY = 4;
    for (let i = 0; i < titles.length && out.length < limit; i += CONCURRENCY) {
      if ((await getState()).stopRequested) return out;
      const batch = titles.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map(candidate =>
        // Пропуск прочитанных встроен в getReadableChapters; skipLocked — из настроек пользователя.
        getReadableChapters(candidate, Math.min(40, Math.max(15, limit - out.length)), settings, state).catch(() => [])
      ));
      for (const chapters of results) if (push(chapters)) return out;
    }
    if (out.length < limit) {
      const extra = await buildChapterPlan({
        ...state,
        settings: { ...settings, chapterCount: limit - out.length, chaptersPerTitle: 20, catalogPages: 4 }
      }).catch(() => ({ plan: [] }));
      push(extra.plan);
    }
    return out;
  }

  async function runLightningChapters(state) {
    const settings = normalizeSettings(state.settings);
    const target = Math.max(0, Math.min(Number(settings.dailyChaptersTarget || 0), 200));
    if (target <= 0) return 0;
    let today = await lightningChaptersToday(state);
    if (today >= target) {
      await updateState(next => { pushLog(next, 'success', `Дневная цель чтения уже закрыта: ${today}/${target}.`); return next; });
      return today;
    }
    const need = target - today;
    await updateState(next => {
      if (next.running) { next.running.total = target; next.running.done = today; next.running.current = 'Подбираю главы для молний...'; }
      pushLog(next, 'info', `Молнии: читаю до дневной цели ${target} (осталось ${need}).`);
      return next;
    });
    const pool = await collectLightningChapters(need + 25, settings, state);
    if (!pool.length) throw new Error('Не удалось подобрать бесплатные главы.');
    const startToday = today;
    let submitted = 0;
    // Exact copy of the original remanga-daily-lightning reading: read strictly
    // one chapter at a time up to the daily target, pause 350ms, sync the profile
    // chapters_read after EACH chapter, count from the profile, pause 250ms.
    // No mid-run lightning-balance polling / cap auto-stop — remanga credits
    // lightning via a delayed cron, so polling mid-run mis-stops and mis-counts.
    // Cap is just the daily target (here 120, original used 200).
    for (const chapter of pool) {
      if ((await getState()).stopRequested) break;
      if (submitted >= need) break;
      await submitChapterViewLight(chapter.id, state).catch(() => {});
      submitted += 1;
      await sleep(350);
      // Sync the profile chapters_read only every few chapters (it's an extra /users/{id}/
      // GET per chapter). In between, count locally from startToday+submitted — read
      // chapters are always skipped, so each submit is a genuinely new chapter and the count is exact;
      // the periodic profile sync just reconciles (and catches chapters read elsewhere).
      if (submitted % 5 === 0 || submitted >= need) {
        today = await lightningChaptersToday(state).catch(() => today);
      }
      const done = Math.max(today, startToday + submitted);
      await updateState(next => {
        next.stats.chaptersRead = Number(next.stats.chaptersRead || 0) + 1;
        if (next.running) {
          next.running.total = target;
          next.running.done = done;
          next.running.current = `Молнии: глава ${done}/${target} (${chapter.title})`;
        }
        return next;
      });
      if (done >= target) break;
      await sleep(250);
    }
    return await lightningChaptersToday(state).catch(() => today);
  }

  // ---- Like farming: same principle as reading, but POSTs a chapter "like" (vote) ----
  // remanga like = POST /api/activity/votes/ {chapter, vote:1} (verified: sets chapter
  // `rated`=true, bumps `score` +1; re-voting is idempotent — no toggle). We only like
  // OPEN chapters (not locked/paid) that aren't already `rated`. No lightning reward.
  function ensureLikesDay(state) {
    const day = lightningTodayKey();
    if (!state.likes || typeof state.likes !== 'object') state.likes = { day, likesDone: 0 };
    if (state.likes.day !== day) state.likes = { day, likesDone: 0 };
    return state.likes;
  }

  // История поставленных лайков (тайтл + глава + время), переживает смену дня. Кап 200.
  function pushLikeHistory(state, chapter) {
    if (!Array.isArray(state.likeHistory)) state.likeHistory = [];
    state.likeHistory.unshift({
      dir: String(chapter?.dir || ''),
      title: String(chapter?.title || chapter?.dir || ''),
      chapterId: Number(chapter?.id || 0),
      index: Number(chapter?.index || 0),
      at: Date.now()
    });
    if (state.likeHistory.length > 200) state.likeHistory.length = 200;
  }

  async function submitChapterLike(chapterId, state) {
    return apiPost('/api/activity/votes/', { chapter: chapterId, vote: 1 }, state);
  }

  // Mirror of getReadableChapters but for likes: keep OPEN (not locked) chapters that the
  // viewer has NOT yet liked (`rated` is the like-equivalent of `viewed`); ignore `viewed`.
  async function getLikeableChapters(candidate, limit, settings, state) {
    const details = await getTitleDetails(candidate.dir, state);
    if (getTitleLicenseBlockReason(details)) return [];
    const branch = Array.isArray(details?.branches) ? details.branches[0] : null;
    if (!branch?.id) return [];
    const out = [];
    const seen = new Set();
    const append = payload => {
      const chapters = Array.isArray(payload?.results) ? payload.results : [];
      for (const chapter of chapters) {
        const id = Number(chapter?.id || 0);
        if (!id || seen.has(id)) continue;
        if (!chapter?.is_published) continue;
        if (settings.skipLocked && isLockedChapter(chapter)) continue;   // honor "Пропускать платные главы"
        if (chapter?.rated) continue;             // skip already-liked
        seen.add(id);
        out.push({ id, index: Number(chapter?.index || 0), dir: candidate.dir, title: details?.rus_name || details?.main_name || candidate.name || candidate.dir });
        if (out.length >= limit) break;
      }
    };
    for (let page = 1; page <= 5 && out.length < limit; page += 1) {
      const payload = await apiGet(`/api/v2/titles/chapters/?branch_id=${branch.id}&chapter=&ordering=index&count=30&page=${page}&user_data=1`, state);
      append(payload);
      if (!payload?.next) break;
    }
    return out;
  }

  async function collectLikeableChapters(limit, settings, state) {
    const out = [];
    const seen = new Set();
    const push = chapters => {
      for (const ch of chapters || []) {
        if (!ch?.id || seen.has(ch.id)) continue;
        seen.add(ch.id);
        out.push(ch);
        if (out.length >= limit) return true;
      }
      return out.length >= limit;
    };
    const titles = LIGHTNING_TITLES.map(dir => ({ dir, name: dir }));
    const CONCURRENCY = 4;
    for (let i = 0; i < titles.length && out.length < limit; i += CONCURRENCY) {
      if ((await getState()).stopRequested) return out;
      const batch = titles.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map(candidate =>
        getLikeableChapters(candidate, Math.min(60, Math.max(20, limit - out.length)), settings, state).catch(() => [])
      ));
      for (const chapters of results) if (push(chapters)) return out;
    }
    return out;
  }

  async function runLikeChapters(state) {
    const settings = normalizeSettings(state.settings);
    const target = Math.max(0, Math.min(Number(settings.dailyLikesTarget || 0), 500));
    if (target <= 0) return 0;
    let done = Number(ensureLikesDay(state).likesDone || 0);
    if (done >= target) {
      await updateState(next => { pushLog(next, 'success', `Дневная цель лайков уже закрыта: ${done}/${target}.`); return next; });
      return done;
    }
    const need = target - done;
    await updateState(next => {
      if (next.running) { next.running.total = target; next.running.done = done; next.running.current = 'Подбираю открытые главы для лайков...'; }
      pushLog(next, 'info', `Лайки: ставлю до дневной цели ${target} (осталось ${need}).`);
      return next;
    });
    const pool = await collectLikeableChapters(need + 25, settings, state);
    if (!pool.length) throw new Error('Не удалось подобрать открытые главы без лайка.');
    let liked = 0;
    for (const chapter of pool) {
      if ((await getState()).stopRequested) break;
      if (liked >= need) break;
      try {
        await submitChapterLike(chapter.id, state);
        liked += 1;
      } catch (_error) { continue; }
      await updateState(next => {
        const lk = ensureLikesDay(next);
        lk.likesDone = Number(lk.likesDone || 0) + 1;
        pushLikeHistory(next, chapter);
        if (next.running) {
          next.running.total = target;
          next.running.done = lk.likesDone;
          next.running.current = `Лайк: глава ${lk.likesDone}/${target} (${chapter.title})`;
        }
        return next;
      });
      if (done + liked >= target) break;
      await sleep(400);
    }
    return Number(ensureLikesDay(await getState()).likesDone || 0);
  }

  async function likeStatus() {
    const state = await getState();
    const settings = normalizeSettings(state.settings);
    const lk = ensureLikesDay(state);
    await saveState(state).catch(() => {});
    return {
      likesDone: Number(lk.likesDone || 0),
      likesTarget: settings.dailyLikesTarget,
      running: state.running,
      history: (Array.isArray(state.likeHistory) ? state.likeHistory : []).slice(0, 80)
    };
  }

  async function runLikes() {
    if ((await getState()).running) throw new Error('Уже выполняется другая операция.');
    await updateState(next => {
      next.stopRequested = false;
      next.running = { type: 'likes', status: 'running', startedAt: Date.now(), done: 0, total: 0, current: '' };
      ensureLikesDay(next);
      pushLog(next, 'info', 'Запускаю фарм лайков (открытые главы).');
      return next;
    });
    try {
      const total = await runLikeChapters(await getState());
      await updateState(next => {
        pushLog(next, next.stopRequested ? 'warn' : 'success', `Лайки: поставлено за день ${total}.`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    } catch (error) {
      await updateState(next => {
        pushLog(next, 'warn', `Лайки остановлены: ${error?.message || error}`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    }
    return getState();
  }

  // ---- Premium+ : wear any shop theme/background locally (visual only) ----
  function extractThemeBackground(css) {
    const text = String(css || '');
    const match = text.match(/--background-no-blur:\s*url\(["']?([^"')]+)["']?\)/i)
      || text.match(/--background-with-blur:\s*url\(["']?([^"')]+)["']?\)/i)
      || text.match(/url\(["']?(\/media\/themes\/[^"')]+)["']?\)/i);
    return match ? absolutizeMedia(match[1]) : '';
  }

  function mediaUrl(path) {
    const value = String(path || '');
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('/')) return REMANGA_PRIMARY + value;
    return `${REMANGA_PRIMARY}/media/${value}`;
  }

  function shopItemImage(item) {
    const img = item?.image_item?.image;
    return mediaUrl(img?.high || img?.mid || '');
  }

  function shopItemPreview(item) {
    if (item?.theme?.css_code) return extractThemeBackground(item.theme.css_code);
    return shopItemImage(item);
  }

  function cleanItemName(raw) {
    let s = String(raw || '').trim();
    s = s.replace(/\.(webm|gif|png|jpe?g|webp|mp4|svg)$/i, '');
    s = s.replace(/[-_\s]*(theme[-_\s]*)?shop\s*$/i, '');
    s = s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return 'Без названия';
    return s.replace(/(^|\s)(\p{L})/gu, (m, sp, ch) => sp + ch.toUpperCase());
  }

  function extractThemeColor(css) {
    const text = String(css || '');
    const m = text.match(/--(?:button-color|glow-color-1|theme-border-color|menu-item-background-focus)\s*:\s*([^;\r\n]+)/i)
      || text.match(/(hsl\([^)]+\)|rgba?\([^)]+\)|#[0-9a-fA-F]{3,8})/);
    return m ? m[1].trim() : '';
  }

  const PREMIUM_TYPES = ['theme', 'wallpaper', 'avatar', 'frame', 'emoji'];

  async function listShopItems(typeArg, pagesArg) {
    const state = await getState();
    const type = PREMIUM_TYPES.includes(typeArg) ? typeArg : 'theme';
    const pages = clampInt(pagesArg, 1, 12, 6);
    const full = [];
    const seen = new Set();
    for (let page = 1; page <= pages; page += 1) {
      const payload = await apiGet(`/api/v2/shop/?count=20&page=${page}&type=${type}`, state).catch(() => null);
      const body = payload?.content || payload;
      const results = Array.isArray(body?.results) ? body.results : [];
      for (const item of results) {
        const id = Number((type === 'theme' ? item?.theme?.id : item?.id) || item?.id || 0);
        if (!id || seen.has(id)) continue;
        if (type === 'theme' && !item?.theme?.css_code) continue;
        seen.add(id);
        full.push({
          id,
          type,
          name: cleanItemName(item?.theme?.name || item?.image_item?.name || item?.dir || 'Айтем'),
          cost: Number(item.cost || 0),
          css: type === 'theme' ? String(item?.theme?.css_code || '') : '',
          image: type === 'theme' ? '' : shopItemImage(item),
          preview: shopItemPreview(item),
          color: type === 'theme' ? extractThemeColor(item?.theme?.css_code) : ''
        });
      }
      if (!body?.next || !results.length) break;
    }
    shopItemCache[type] = full;
    // lightweight list for the panel (full css stays in background memory)
    return { type, items: full.map(x => ({ id: x.id, type: x.type, name: x.name, cost: x.cost, image: x.image, preview: x.preview, color: x.color })) };
  }

  async function setPremiumItem(message) {
    const type = PREMIUM_TYPES.includes(message.type) ? message.type : 'theme';
    const id = Number(message.id || 0);
    const item = id ? (shopItemCache[type] || []).find(x => x.id === id) : null;
    return updateState(state => {
      const s = state.settings;
      if (type === 'theme') {
        s.premiumPlusThemeId = item ? item.id : 0;
        s.premiumPlusThemeName = item ? item.name : '';
        s.premiumPlusThemeCss = item ? item.css : '';
        s.premiumPlusPreview = item ? item.preview : '';
      } else if (type === 'wallpaper') {
        s.premiumPlusBgId = item ? item.id : 0;
        s.premiumPlusBgName = item ? item.name : '';
        s.premiumPlusBgImage = item ? (item.image || item.preview) : '';
      } else if (type === 'avatar') {
        s.premiumPlusAvatarId = item ? item.id : 0;
        s.premiumPlusAvatarName = item ? item.name : '';
        s.premiumPlusAvatarImage = item ? (item.image || item.preview) : '';
      } else if (type === 'frame') {
        s.premiumPlusFrameId = item ? item.id : 0;
        s.premiumPlusFrameName = item ? item.name : '';
        s.premiumPlusFrameImage = item ? (item.image || item.preview) : '';
      }
      if (item) s.premiumPlusEnabled = true;
      const labels = { theme: 'тема', wallpaper: 'обои', avatar: 'аватар', frame: 'рамка', emoji: 'эмодзи' };
      pushLog(state, item ? 'success' : 'info', item ? `Premium+: надет(а) ${labels[type]} «${item.name}».` : `Premium+: ${labels[type]} снят(а).`);
      return state;
    });
  }

  // Считает «выполненность» дневной нормы. chapters берём из счётчика helper
  // (total - baseline), comments — из lt.commentsDone. Часть с target=0 считается выполненной.
  function normaFlags(settings, lt, chaptersToday) {
    const chaptersTarget = Number(settings.dailyChaptersTarget || 0);
    const commentsTarget = Number(settings.commentsCount || 0);
    const commentsDone = Number(lt.commentsDone || 0);
    const chaptersOk = chaptersTarget > 0 ? chaptersToday >= chaptersTarget : true;
    const commentsOk = commentsTarget > 0 ? commentsDone >= commentsTarget : true;
    const lockedManual = Boolean(lt.lockedManual);
    return { chaptersTarget, commentsTarget, commentsDone, chaptersOk, commentsOk, lockedManual, normaDone: chaptersOk && commentsOk };
  }

  async function getNormaStatus() {
    let chaptersToday = 0;
    try { chaptersToday = await lightningChaptersToday(await getState()); } catch (_error) {}
    const state = await getState();
    const settings = normalizeSettings(state.settings);
    const lt = ensureLightningDay(state);
    return { chaptersToday, ...normaFlags(settings, lt, chaptersToday) };
  }

  async function setNormaLock(locked) {
    return updateState(next => {
      const lt = ensureLightningDay(next);
      lt.lockedManual = Boolean(locked);
      pushLog(next, 'info', locked
        ? 'Дневная норма помечена выполненной — запуск заблокирован.'
        : 'Блокировка дневной нормы снята.');
      return next;
    });
  }

  async function lightningStatus() {
    const settings = normalizeSettings((await getState()).settings);
    let chaptersToday = 0;
    try { chaptersToday = await lightningChaptersToday(await getState()); } catch (_error) {}
    const balance = await fetchLightningBalance(await getState());
    const state = await getState();
    const lt = ensureLightningDay(state);
    accrueLightningEarned(lt, balance);
    await saveState(state).catch(() => {});
    const flags = normaFlags(settings, lt, chaptersToday);
    return {
      balance,
      earnedToday: Math.round(Number(lt.earnedToday || 0)),
      commentsDone: Number(lt.commentsDone || 0),
      commentsTarget: settings.commentsCount,
      chaptersToday,
      chaptersTarget: settings.dailyChaptersTarget,
      chaptersOk: flags.chaptersOk,
      commentsOk: flags.commentsOk,
      lockedManual: flags.lockedManual,
      normaDone: flags.normaDone,
      estimate: lightningEstimate(lt.commentsDone || 0, chaptersToday),
      running: state.running
    };
  }

  async function runLightning(options = {}) {
    if ((await getState()).running) throw new Error('Уже выполняется другая операция.');
    const mode = options.mode || 'all';
    // Лок нормы: не даём запускать выполненную/заблокированную норму.
    const norma = await getNormaStatus();
    if (norma.lockedManual) throw new Error('Дневная норма помечена выполненной. Сними блокировку, чтобы запустить.');
    if (mode === 'comments' && norma.commentsOk) throw new Error('Комментарии за день уже выполнены.');
    if (mode === 'chapters' && norma.chaptersOk) throw new Error('Дневное чтение уже выполнено.');
    if (mode === 'all' && norma.normaDone) throw new Error('Дневная норма уже выполнена на сегодня.');
    await updateState(next => {
      next.stopRequested = false;
      next.running = { type: 'lightning', status: 'running', startedAt: Date.now(), done: 0, total: 0, current: '' };
      ensureLightningDay(next);
      pushLog(next, 'info', mode === 'comments' ? 'Молнии: только комментарии.' : mode === 'chapters' ? 'Молнии: только чтение.' : 'Запускаю молнии (комментарии + дневное чтение).');
      return next;
    });
    try {
      // Read chapters FIRST (fast, visible progress); comments run after, since
      // they are throttled by ~3 min cooldowns and would otherwise block reading.
      // Пропускаем уже выполненные части нормы.
      if (mode !== 'comments' && !norma.chaptersOk) {
        await runLightningChapters(await getState());
      }
      if (mode !== 'chapters' && !norma.commentsOk && !(await getState()).stopRequested
        && normalizeSettings((await getState()).settings).commentsCount > 0) {
        await runLightningComments(await getState());
      }
      const finalToday = await lightningChaptersToday(await getState()).catch(() => 0);
      await updateState(next => {
        const lt = ensureLightningDay(next);
        const est = lightningEstimate(lt.commentsDone, finalToday);
        pushLog(next, next.stopRequested ? 'warn' : 'success', `Молнии: ~${est} ⚡ (комментарии ${lt.commentsDone}, главы за день ${finalToday}).`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    } catch (error) {
      await updateState(next => {
        pushLog(next, 'warn', `Молнии остановлены: ${error?.message || error}`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    }
    return getState();
  }

  function hasRecentReaderDrop(state, chapter) {
    const drop = state.stats?.lastCardDrop;
    if (drop?.source !== 'dom-toast') return false;
    if (Date.now() - Number(drop.time || 0) > 120000) return false;
    const dropTitle = String(drop.chapter?.title || '').trim();
    const chapterTitle = String(chapter?.title || '').trim();
    const dropUrl = String(drop.chapter?.url || '');
    return !dropTitle || !chapterTitle || dropTitle === chapterTitle || dropUrl.includes(String(chapter?.dir || ''));
  }

  function pushBackgroundWarning(message) {
    updateState(state => {
      pushLog(state, 'warn', message);
      return state;
    }).catch(() => {});
  }

  async function openChapterInActiveTab(url, waitMs) {
    const tab = await getReaderTab(url);
    if (!tab?.id) return;
    await chrome.tabs.update(tab.id, { url });
    await waitForTabComplete(tab.id, Math.max(6000, Number(waitMs || 0) + 3000)).catch(() => {});
    await sleep(waitMs);
  }

  async function openChapterAndFinishInActiveTab(url, settings) {
    const waitMs = Number(settings?.readerWaitMs || settings || 0) || 0;
    const mode = ['turbo', 'fast', 'balanced', 'natural'].includes(settings?.readerSimulationMode)
      ? settings.readerSimulationMode
      : 'turbo';
    const tab = await getReaderTab(url, settings?.backgroundReader !== false);
    if (!tab?.id) return null;
    await chrome.tabs.update(tab.id, { url });
    const loadTimeout = mode === 'turbo'
      ? 2500
      : mode === 'fast'
        ? 4000
        : Math.max(6000, Number(waitMs || 0) + 3000);
    await waitForTabComplete(tab.id, loadTimeout).catch(() => {});
    await sleep(waitMs);
    const response = await sendReaderFinishMessage(tab.id, mode);
    if (response && !response.ok && !response.transient) {
      pushBackgroundWarning(`Reader simulation failed: ${response.error || 'unknown error'}`);
    }
    return response;
  }

  async function sendReaderFinishMessage(tabId, mode) {
    const message = {
      action: 'rh_finish_reader_chapter',
      options: { mode }
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await chrome.tabs.sendMessage(tabId, message);
      } catch (error) {
        if (isTransientReaderMessageError(error)) {
          if (attempt === 0) {
            await sleep(450);
            continue;
          }
          return {
            ok: false,
            transient: true,
            error: error?.message || String(error)
          };
        }
        pushBackgroundWarning(`Не удалось довести страницу главы до конца: ${error?.message || error}`);
        return null;
      }
    }
    return null;
  }

  function isTransientReaderMessageError(error) {
    const message = String(error?.message || error || '').toLowerCase();
    return message.includes('message channel closed')
      || message.includes('asynchronous response')
      || message.includes('receiving end does not exist')
      || message.includes('extension context invalidated')
      || message.includes('no frame with id');
  }

  async function getReaderTab(url, preferBackground = false) {
    const state = await getState();
    const storedTabId = Number(state.readerTabId || 0);
    if (storedTabId) {
      const stored = await chrome.tabs.get(storedTabId).catch(() => null);
      if (stored?.id && isRemangaPageUrl(stored.url)) return stored;
    }
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const remangaTabs = tabs.filter(tab => isRemangaPageUrl(tab.url));
    const activeRemanga = remangaTabs.find(tab => tab.active);
    const reusable = activeRemanga || remangaTabs[0] || null;
    if (reusable?.id) {
      await updateState(next => {
        next.readerTabId = reusable.id;
        return next;
      });
      return reusable;
    }
    pushBackgroundWarning('Нет открытой вкладки ReManga для чтения. Новая вкладка не создается.');
    return null;
  }

  function isRemangaPageUrl(url) {
    try {
      const parsed = new URL(url || '');
      return parsed.protocol === 'https:' && (
        parsed.hostname === 'remanga.org' ||
        parsed.hostname.endsWith('.remanga.org') ||
        parsed.hostname === 'xn--80aaig9ahr.xn--c1avg' ||
        parsed.hostname.endsWith('.xn--80aaig9ahr.xn--c1avg')
      );
    } catch (_) {
      return false;
    }
  }

  function waitForTabComplete(tabId, timeoutMs = 10000) {
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      };
      const listener = (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') finish();
      };
      const timer = setTimeout(finish, timeoutMs);
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  async function collectPageTitles() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('Активная вкладка не найдена.');
    const response = await chrome.tabs.sendMessage(tab.id, { action: 'rh_collect_titles_from_page' });
    if (!response?.ok) throw new Error(response?.error || 'Не удалось собрать ссылки со страницы.');
    const dirs = Array.isArray(response.dirs) ? response.dirs : [];
    return updateState(state => {
      const current = parseTitleDirs(state.settings.pageTitleDirs);
      const merged = [...new Set([...current, ...dirs])];
      state.settings.pageTitleDirs = merged.join('\n');
      pushLog(state, 'success', `Собрано тайтлов со страницы: ${dirs.length}. В закладке: ${merged.length}.`);
      return state;
    });
  }

  async function getCurrentUserProfile(state) {
    return apiGet('/api/v2/users/current/', state);
  }

  // Статус подписки (премиум) — по полю is_premium профиля.
  async function getSubscriptionStatus() {
    try {
      const user = await getCurrentUserProfile(await getState());
      const u = (user && (user.content || user)) || {};
      return { isPremium: Boolean(u.is_premium), checkedAt: Date.now() };
    } catch (error) {
      return { isPremium: null, error: String(error?.message || error), checkedAt: Date.now() };
    }
  }

  async function snapshotCardInventory(state, pageLimit = 5) {
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт для проверки карт.');

    const entries = [];
    for (let page = 1; page <= pageLimit; page += 1) {
      const payload = await apiGet(`/api/v2/inventory/items/cards/${encodeURIComponent(userId)}/?count=50&ordering=-id&page=${page}`, state);
      const results = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload) ? payload : [];
      for (const item of results) {
        const normalized = normalizeInventoryCard(item);
        if (normalized.key) entries.push(normalized);
      }
      if (!payload?.next || !results.length) break;
    }

    const byKey = {};
    for (const entry of entries) {
      byKey[entry.key] = entry;
    }

    return {
      checkedAt: Date.now(),
      userId,
      entries,
      byKey,
      totalStacks: entries.reduce((sum, entry) => sum + Math.max(1, Number(entry.count || 1)), 0)
    };
  }

  function normalizeInventoryCard(item) {
    const card = item?.card || {};
    const title = card?.title || item?.title || {};
    const character = card?.character || item?.character || {};
    const cardId = Number(card?.id || item?.card_id || 0);
    const inventoryItemId = Number(item?.id || 0);
    const count = Math.max(1, Number(item?.stack_count || item?.count || item?.amount || 1) || 1);
    const key = cardId > 0 ? `card:${cardId}` : inventoryItemId > 0 ? `item:${inventoryItemId}` : '';
    return {
      key,
      cardId,
      inventoryItemId,
      count,
      name: String(character?.name || card?.name || item?.name || `Карта #${cardId || inventoryItemId || '?'}`),
      title: String(title?.rus_name || title?.main_name || title?.name || title?.dir || ''),
      titleId: Number(title?.id || 0),
      titleDir: String(title?.dir || ''),
      rank: String(card?.rank || item?.rank || '').replace(/^rank_/i, '').toUpperCase(),
      isUpgradable: Boolean(card?.is_upgradable),
      image: absolutizeMedia(card?.cover?.high || card?.cover?.mid || card?.image || item?.image || '')
    };
  }

  const UPGRADE_RANK_ORDER = { S: 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 };
  // Качаются только обычные ранги B–F. Исключаем S и A (по требованию) и
  // спец-ранги вроде EV (событийные карты), которые мержатся иначе/не мержатся.
  const UPGRADE_RANKS = new Set(['B', 'C', 'D', 'E', 'F']);
  // «Обычный» апгрейд (type 1): 2 карты одного тайтла+ранга → 1 карта на ранг выше.
  const MERGE_GROUP_SIZE = 2;
  const MERGE_TYPE_REGULAR = 1;

  function rankWeight(rank) {
    const r = String(rank || '').toUpperCase();
    return r in UPGRADE_RANK_ORDER ? UPGRADE_RANK_ORDER[r] : 99;
  }

  // Полный скан инвентаря карт (все страницы).
  async function scanFullCardInventory(state) {
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт для проверки карт.');
    const entries = [];
    for (let page = 1; page <= 80; page += 1) {
      const payload = await apiGet(`/api/v2/inventory/items/cards/${encodeURIComponent(userId)}/?count=50&ordering=-id&page=${page}`, state);
      const results = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload) ? payload : [];
      for (const item of results) {
        const normalized = normalizeInventoryCard(item);
        if (normalized.inventoryItemId) entries.push(normalized);
      }
      if (!payload?.next || !results.length) break;
    }
    return { userId, entries };
  }

  // Группировка по «тайтл + ранг», исключая S и A (они не качаются).
  function groupCardsForUpgrade(entries) {
    const groups = new Map();
    for (const e of entries) {
      const rank = e.rank;
      if (!UPGRADE_RANKS.has(rank)) continue;
      if (!e.titleId) continue;
      const key = `${e.titleId}|${rank}`;
      if (!groups.has(key)) {
        groups.set(key, { titleId: e.titleId, title: e.title || e.titleDir || `#${e.titleId}`, titleDir: e.titleDir, rank, image: e.image, itemIds: [], names: [] });
      }
      const g = groups.get(key);
      g.itemIds.push(e.inventoryItemId);
      if (g.names.length < 6) g.names.push(e.name);
      if (!g.image && e.image) g.image = e.image;
    }
    const arr = [...groups.values()].map(g => ({ ...g, count: g.itemIds.length }));
    arr.sort((a, b) => b.count - a.count || rankWeight(a.rank) - rankWeight(b.rank) || String(a.title).localeCompare(String(b.title)));
    return arr;
  }

  async function scanFullInventoryNow() {
    const state = await getState();
    const { userId, entries } = await scanFullCardInventory(state);
    const groups = groupCardsForUpgrade(entries);
    return updateState(next => {
      next.cardInventory = {
        checkedAt: Date.now(),
        userId,
        totalCards: entries.length,
        groups
      };
      next.stats.inventoryCards = entries.length;
      next.stats.lastInventoryCheckAt = Date.now();
      const mergeable = groups.filter(g => g.count >= MERGE_GROUP_SIZE).length;
      pushLog(next, 'success', `Инвентарь: карт ${entries.length}, групп (тайтл+ранг, без S/A) ${groups.length}, готовых к прокачке ${mergeable}.`);
      return next;
    });
  }

  // Прокачка: мерж ровно 3 карт одного ранга через API (type 3 — случайный результат на ранг выше).
  async function mergeCardsNow(itemIds, type) {
    const ids = (Array.isArray(itemIds) ? itemIds : []).map(Number).filter(Boolean);
    if (ids.length !== MERGE_GROUP_SIZE) throw new Error(`Для прокачки нужно ровно ${MERGE_GROUP_SIZE} карты.`);
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт.');
    // На основном домене мерж живёт на api.remanga.org; на зеркале (реманга.орг) куки api.remanga.org
    // не валидны (401), но сам origin зеркала отдаёт этот эндпоинт — поэтому выбираем базу по сайту.
    const mergeOrigin = normalizeOrigin(state.siteOrigin);
    let mergeHost = 'remanga.org';
    try { mergeHost = new URL(mergeOrigin).hostname.toLowerCase(); } catch (_e) {}
    const isMainSite = mergeHost === 'remanga.org' || mergeHost.endsWith('.remanga.org');
    const mergeBase = isMainSite ? 'https://api.remanga.org' : mergeOrigin;
    const url = `${mergeBase}/api/inventory/${encodeURIComponent(userId)}/cards/merge/`;
    const result = await apiPost(url, { cards: ids, type: Number(type) || MERGE_TYPE_REGULAR }, state);
    const newCard = {
      cardId: Number(result?.id || 0),
      name: String(result?.character?.name || result?.name || 'Карта'),
      title: String(result?.title?.main_name || result?.title?.rus_name || result?.title?.dir || ''),
      rank: String(result?.rank || '').replace(/^rank_/i, '').toUpperCase(),
      image: absolutizeMedia(result?.cover?.high || result?.cover?.mid || '')
    };
    return updateState(next => {
      const used = new Set(ids);
      if (next.cardInventory && Array.isArray(next.cardInventory.groups)) {
        for (const g of next.cardInventory.groups) {
          g.itemIds = (g.itemIds || []).filter(id => !used.has(Number(id)));
          g.count = g.itemIds.length;
        }
        next.cardInventory.groups = next.cardInventory.groups.filter(g => g.count > 0);
      }
      next.stats.lastMergeCard = { ...newCard, time: Date.now() };
      pushLog(next, 'success', `Прокачка: получена карта ${newCard.name}${newCard.rank ? ` (ранг ${newCard.rank})` : ''}.`);
      return next;
    });
  }

  function diffCardInventory(before, after) {
    if (!before?.byKey || !after?.entries) return [];
    const changes = [];
    for (const entry of after.entries) {
      const oldCount = Number(before.byKey[entry.key]?.count || 0);
      const newCount = Number(entry.count || 0);
      if (newCount > oldCount) {
        changes.push({
          ...entry,
          delta: newCount - oldCount
        });
      }
    }
    return changes;
  }

  function applyInventorySnapshot(state, snapshot) {
    state.stats.inventoryCards = Number(snapshot?.totalStacks || 0);
    state.stats.inventoryUniqueCards = Number(snapshot?.entries?.length || 0);
    state.stats.lastInventoryCheckAt = Number(snapshot?.checkedAt || Date.now());
  }

  // Accumulate dropped cards into a session log so the panel can show every card
  // from a continuous farm in one window (deduped within 60s by name/title/rank).
  function appendCardDrops(state, cards, source) {
    if (!Array.isArray(state.stats.cardDropLog)) state.stats.cardDropLog = [];
    const now = Date.now();
    for (const raw of cards || []) {
      const card = {
        time: now,
        name: String(raw?.name || raw?.label || 'Карта'),
        title: String(raw?.title || raw?.subtitle || ''),
        rank: String(raw?.rank || raw?.rankLabel || '').replace(/^rank_/i, '').toUpperCase(),
        image: String(raw?.image || ''),
        source: source || 'farm'
      };
      const key = `${card.name}|${card.title}|${card.rank}`;
      const dup = state.stats.cardDropLog.some(item => `${item.name}|${item.title}|${item.rank}` === key && now - Number(item.time || 0) < 60000);
      if (dup) continue;
      state.stats.cardDropLog.push(card);
    }
    state.stats.cardDropLog = state.stats.cardDropLog.slice(-60);
  }

  function recordCardInventoryChanges(state, changes, chapter) {
    if (!changes?.length) return;
    const duplicateDrop = isRecentInventoryConfirmation(state, changes, chapter);
    if (!duplicateDrop) {
      state.stats.newCardsFound += changes.reduce((sum, item) => sum + Number(item.delta || 1), 0);
    }
    state.stats.lastCardDrop = {
      source: 'inventory',
      time: Date.now(),
      chapter: chapter ? {
        id: chapter.id,
        title: chapter.title,
        index: chapter.index,
        url: chapter.url
      } : null,
      cards: changes.slice(0, 6)
    };
    appendCardDrops(state, changes.slice(0, 6), 'inventory');
    for (const card of changes.slice(0, 8)) {
      state.signals.unshift({
        time: Date.now(),
        kind: 'inventory',
        title: `Новая карта: ${card.name}`,
        url: chapter?.url || '',
        status: null,
        text: `${card.title || 'без тайтла'}${card.rank ? ` · ранг ${card.rank}` : ''} · +${card.delta}`,
        important: true,
        meta: {
          cardId: card.cardId,
          inventoryItemId: card.inventoryItemId,
          chapterId: chapter?.id || null
        }
      });
      state.stats.cardSignals += 1;
    }
    state.signals = state.signals.slice(0, SIGNAL_LIMIT);
    pushLog(state, 'success', duplicateDrop
      ? `Инвентарь подтвердил карту: ${changes[0]?.name || changes.length}.`
      : `Инвентарь: найдено новых карт: ${changes.length}.`);
  }

  function isRecentInventoryConfirmation(state, changes, chapter) {
    const drop = state.stats?.lastCardDrop;
    if (!drop?.time || drop.source === 'inventory') return false;
    if (Date.now() - Number(drop.time || 0) > 10 * 60 * 1000) return false;
    const dropChapterId = Number(drop.chapter?.id || 0);
    const currentChapterId = Number(chapter?.id || 0);
    if (drop.source === 'reward-payload' && dropChapterId && currentChapterId && dropChapterId === currentChapterId) {
      return true;
    }
    const dropCards = Array.isArray(drop.cards) ? drop.cards : [];
    return changes.some(change => dropCards.some(card => {
      const sameName = card?.name && change?.name && String(card.name).trim() === String(change.name).trim();
      const sameRank = !card?.rank || !change?.rank || String(card.rank).trim() === String(change.rank).trim();
      return sameName && sameRank;
    }));
  }

  async function waitForInventoryChanges(before, state, chapter, attempts = 5) {
    let latest = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const currentState = await getState();
      if (currentState.stopRequested) return { latest, changes: [], stopped: true };
      await sleep(attempt === 1 ? 600 : 900);
      const afterSleepState = await getState();
      if (afterSleepState.stopRequested) return { latest, changes: [], stopped: true };
      latest = await snapshotCardInventory(state).catch(error => {
        pushBackgroundWarning(`Проверка инвентаря не прошла: ${error?.message || error}`);
        return null;
      });
      if (!latest) continue;
      const changes = diffCardInventory(before, latest);
      if (changes.length) return { latest, changes };
    }
    return { latest, changes: [] };
  }

  // ---- Deck card-pool viewer (что может выпасть из колоды) ----
  const RANK_ORDER = ['rank_s', 'rank_a', 'rank_b', 'rank_c', 'rank_d', 'rank_e', 'rank_f'];
  function deckMediaUrl(cover) {
    const p = cover?.high || cover?.mid || '';
    if (!p) return '';
    if (/^https?:\/\//.test(p)) return p;
    return p.startsWith('/') ? p : `/media/${p}`;
  }
  async function listShopDecks(state) {
    const out = new Map();
    for (let page = 1; page <= 6; page += 1) {
      const payload = await apiGet(`/api/v2/shop/decks/?page=${page}`, state).catch(() => null);
      const items = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.content) ? payload.content : [];
      if (!items.length) break;
      for (const item of items) {
        const deck = item?.deck;
        const deckId = Number(deck?.id || 0);
        if (!deckId || out.has(deckId)) continue;
        out.set(deckId, {
          id: deckId,
          name: String(deck?.name || `Колода #${deckId}`).trim(),
          cost: Number(item?.cost || 0),
          eventPoints: Number(item?.cost_event_points || 0),
          rub: parseFloat(item?.cost_rub || '0') || 0,
          tickets: Number(item?.cost_tickets || 0),
          paidLightnings: Number(item?.paid_lightnings || 0),
          membersOnly: Boolean(item?.is_only_members_allowed),
          eventReq: item?.event_requirements || null,
          amount: item?.amount === null || item?.amount === undefined ? null : Number(item.amount),
          availStart: item?.availability_start_date || null,
          availEnd: item?.availability_end_date || null,
          level: deck?.level?.name || ''
        });
      }
      if (!payload?.next) break;
    }
    return { decks: [...out.values()] };
  }
  async function getDeckPool(deckId, state) {
    const id = Number(deckId || 0);
    if (!id) throw new Error('Не выбрана колода.');
    const payload = await apiGet(`/api/v2/shop/decks/${id}/`, state);
    const d = payload?.content || payload;
    const cards = Array.isArray(d?.cards) ? d.cards : [];
    const rankCounts = {};
    const mapped = cards.map(c => {
      const rank = String(c?.rank || '?');
      rankCounts[rank] = (rankCounts[rank] || 0) + 1;
      return { id: c?.id, rank, score: Number(c?.score || 0), cover: deckMediaUrl(c?.cover) };
    });
    mapped.sort((a, b) => RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank) || b.score - a.score);
    return {
      id,
      name: String(d?.name || `Колода #${id}`).trim(),
      level: d?.level?.name || '',
      guarantors: d?.guarantors || null,
      total: mapped.length,
      rankCounts,
      cards: mapped
    };
  }

  async function refreshPacks() {
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт.');

    const groups = new Map();
    for (let page = 1; page <= 10; page += 1) {
      const payload = await apiGet(`/api/v2/inventory/decks/?is_opened=false&user_id=${encodeURIComponent(userId)}&page=${page}`, state);
      const items = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload) ? payload : [];
      for (const item of items) {
        const deck = item?.deck || item || {};
        const deckId = Number(deck?.id || item?.deck_id || 0);
        const instanceId = Number(item?.id || 0);
        if (!deckId || !instanceId) continue;
        const current = groups.get(deckId) || {
          id: deckId,
          name: String(deck?.name || item?.name || `Пак #${deckId}`).trim() || `Пак #${deckId}`,
          count: 0,
          instanceIds: []
        };
        current.count += 1;
        current.instanceIds.push(instanceId);
        groups.set(deckId, current);
      }
      if (!payload?.next || !items.length) break;
    }

    const packs = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
    return updateState(next => {
      next.packs = packs;
      if (!next.settings.selectedDeckId && packs[0]) next.settings.selectedDeckId = String(packs[0].id);
      pushLog(next, 'success', `Паки обновлены: ${packs.length} типов.`);
      return next;
    });
  }

  async function openSelectedPack(deckIdArg) {
    let state = await getState();
    let packs = Array.isArray(state.packs) ? state.packs : [];
    if (!packs.length) {
      state = await refreshPacks();
      packs = state.packs || [];
    }
    const deckId = Number(deckIdArg || state.settings.selectedDeckId || packs[0]?.id || 0);
    const pack = packs.find(item => Number(item.id) === deckId) || packs[0];
    if (!pack?.instanceIds?.length) throw new Error('Выбранный пак не найден или уже открыт.');
    const deckInstanceId = Number(pack.instanceIds[0]);
    const payload = await api(`/api/v2/inventory/decks/${deckInstanceId}/open/`, { method: 'POST' }, state);
    await scanPayloadSignals(payload, { url: `/api/v2/inventory/decks/${deckInstanceId}/open/`, method: 'POST' });
    const cards = await hydrateOpenedPackCards(normalizeOpenedPackCards(payload), state);
    if (!cards.length) throw new Error('Пак открылся, но список карт не найден в ответе.');
    // The 4th (and any further) pack slot is premium-only on ReManga.
    cards.forEach((card, index) => { card.premium = Boolean(card.premium) || index >= 3; });
    return updateState(next => {
      next.pendingPack = {
        deckInstanceId,
        deckId: pack.id,
        deckName: pack.name,
        cards,
        openedAt: Date.now()
      };
      next.stats.packsOpened += 1;
      pushLog(next, 'success', `Пак открыт: ${pack.name}. Выбери карту.`);
      return next;
    });
  }

  function normalizeOpenedPackCards(payload) {
    const source = Array.isArray(payload)
      ? payload
      : payload?.cards || payload?.items || payload?.result?.cards || payload?.data?.cards || payload?.deck_cards || [];
    const items = Array.isArray(source) ? source : [];
    return items.map(item => {
      const card = item?.card || item || {};
      const title = card?.title || card?.entity || item?.title || item?.entity || {};
      const character = card?.character || item?.character || {};
      const cover = card?.cover || item?.cover || {};
      const id = Number(card?.id || item?.id || item?.card_id || 0);
      return {
        id,
        name: String(character?.name || card?.name || item?.name || `Карта #${id || '?'}`),
        title: String(title?.rus_name || title?.main_name || title?.name || title?.dir || ''),
        rank: String(card?.rank || item?.rank || '').replace(/^rank_/i, '').toUpperCase(),
        premium: Boolean(item?.is_premium || item?.premium || item?.only_premium || item?.requires_subscription || card?.is_premium || card?.premium),
        image: absolutizeMedia(cover?.high || cover?.mid || card?.image || item?.image || '')
      };
    }).filter(card => card.id > 0);
  }

  async function hydrateOpenedPackCards(cards, state) {
    const list = Array.isArray(cards) ? cards : [];
    if (!list.length) return [];
    const details = await Promise.all(list.map(card => (
      apiGet(`/api/inventory/cards/${encodeURIComponent(card.id)}/`, state).catch(() => null)
    )));
    return list.map((card, index) => {
      const detail = details[index];
      if (!detail || typeof detail !== 'object') {
        return {
          ...card,
          label: card.name || `Карта #${card.id || '?'}`,
          subtitle: card.title || '',
          rankLabel: formatRankLabel(card.rank)
        };
      }
      const normalized = normalizeRewardCard(detail);
      const title = detail?.title || detail?.entity || {};
      const character = detail?.character || {};
      const label = pickText(character?.name || detail?.name || normalized.name || card.name || `Карта #${card.id || '?'}`);
      const subtitle = pickText(title?.main_name || title?.rus_name || title?.name || normalized.title || card.title || detail?.description || '');
      const rank = String(detail?.rank || normalized.rank || card.rank || '').replace(/^rank_/i, '').toUpperCase();
      return {
        ...card,
        name: label,
        title: subtitle,
        rank,
        rankLabel: formatRankLabel(rank),
        label,
        subtitle,
        image: absolutizeMedia(pickImage(detail?.cover || detail?.image || normalized.image || card.image || '')) || card.image,
        raw: detail
      };
    });
  }

  function formatRankLabel(rank) {
    return String(rank || '').replace(/^rank_/i, '').toUpperCase() || '?';
  }

  function absolutizeMedia(url) {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    try {
      return new URL(url, REMANGA_PRIMARY).toString();
    } catch (_error) {
      return '';
    }
  }

  async function choosePendingPackCard(cardIdArg) {
    const state = await getState();
    const pending = state.pendingPack;
    const cardId = Number(cardIdArg);
    if (!pending?.deckInstanceId) throw new Error('Нет открытого пака для выбора карты.');
    if (!cardId) throw new Error('Не выбрана карта.');
    await api(`/api/v2/inventory/decks/${pending.deckInstanceId}/choose/`, {
      method: 'POST',
      body: { card_id: cardId }
    }, state);
    return updateState(next => {
      const card = pending.cards.find(item => Number(item.id) === cardId);
      pushLog(next, 'success', `Карта получена: ${card?.name || `#${cardId}`}.`);
      if (card) {
        next.stats.newCardsFound += 1;
        next.stats.lastCardDrop = {
          source: 'pack-choice',
          time: Date.now(),
          chapter: null,
          cards: [{
            id: card.id,
            cardId: card.id,
            name: card.label || card.name || `Карта #${card.id || cardId}`,
            title: card.subtitle || card.title || pending.deckName || '',
            rank: card.rankLabel || card.rank || '',
            image: card.image || '',
            delta: 1,
            source: 'pack-choice'
          }]
        };
      }
      next.pendingPack = null;
      next.packs = [];
      return next;
    });
  }
})();
