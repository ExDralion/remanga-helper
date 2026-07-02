(() => {
  const $ = id => document.getElementById(id);

  refresh().catch(showError);
  setInterval(() => refresh().catch(() => {}), 4000);

  $('open').addEventListener('click', async () => {
    const state = await send('rh_get_state');
    await chrome.tabs.create({ url: `${state.siteOrigin || 'https://remanga.org'}/` });
  });

  $('farm').addEventListener('click', () => send('rh_start_card_farm').then(refresh).catch(showError));
  $('stop').addEventListener('click', () => send('rh_stop').then(refresh).catch(showError));

  // ---- Lightning (молнии) ----
  const lInputs = {
    commentsCount: $('l-comments-count'),
    commentText: $('l-comment-text'),
    deleteComments: $('l-delete'),
    commentCooldownMs: $('l-cooldown'),
    dailyChaptersTarget: $('l-daily')
  };
  let saveTimer = null;

  function readLightningForm() {
    return {
      commentsCount: clampNum(lInputs.commentsCount.value, 0, 10, 0),
      commentText: String(lInputs.commentText.value || '').slice(0, 500) || 'ㅤㅤок',
      deleteComments: Boolean(lInputs.deleteComments.checked),
      commentCooldownMin: clampNum(lInputs.commentCooldownMs.value, 1, 10, 3),
      dailyChaptersTarget: clampNum(lInputs.dailyChaptersTarget.value, 0, 200, 200)
    };
  }

  function scheduleLightningSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      send('rh_save_settings', { settings: readLightningForm() })
        .then(() => setLightningLog('Настройки молний сохранены.'))
        .catch(error => setLightningLog(error?.message || String(error)));
    }, 450);
  }

  for (const input of Object.values(lInputs)) {
    input.addEventListener('input', scheduleLightningSave);
    input.addEventListener('change', scheduleLightningSave);
  }

  $('l-run').addEventListener('click', () => runLightning('all'));
  $('l-run-comments').addEventListener('click', () => runLightning('comments'));
  $('l-run-chapters').addEventListener('click', () => runLightning('chapters'));

  async function runLightning(mode) {
    try {
      await send('rh_save_settings', { settings: readLightningForm() });
      await send('rh_run_lightning', { mode });
      setLightningLog(mode === 'comments' ? 'Запущены комментарии...' : mode === 'chapters' ? 'Запущено чтение...' : 'Запущены молнии...');
      refresh().catch(() => {});
    } catch (error) {
      setLightningLog(error?.message || String(error));
    }
  }

  function applyLightning(state) {
    const settings = state.settings || {};
    const lt = state.lightning || {};
    if (!isFocused(lInputs.commentsCount)) lInputs.commentsCount.value = Number(settings.commentsCount ?? 0);
    if (!isFocused(lInputs.commentText)) lInputs.commentText.value = String(settings.commentText ?? 'ㅤㅤок');
    if (!isFocused(lInputs.deleteComments)) lInputs.deleteComments.checked = settings.deleteComments !== false;
    if (!isFocused(lInputs.commentCooldownMs)) lInputs.commentCooldownMs.value = Number(settings.commentCooldownMin ?? 3);
    if (!isFocused(lInputs.dailyChaptersTarget)) lInputs.dailyChaptersTarget.value = Number(settings.dailyChaptersTarget ?? 200);

    const commentsDone = Number(lt.commentsDone || 0);
    const running = state.running;
    const chaptersToday = running && running.type === 'lightning' ? Number(running.done || 0) : 0;
    const est = Math.min(60, commentsDone * 6) + Math.min(60, Math.floor(chaptersToday / 10) * 3);
    $('l-est').textContent = est;
    $('l-comments').textContent = commentsDone;
    $('l-target').textContent = Number(settings.dailyChaptersTarget ?? 200);
    if (running && running.type === 'lightning') setLightningLog(running.current || 'Молнии выполняются...');
  }

  async function refresh() {
    const state = await send('rh_get_state');
    const running = state.running;
    $('status').textContent = running
      ? `${running.type === 'cards' ? 'Фарм' : running.type === 'lightning' ? 'Молнии' : 'Чтение'}: ${running.done || 0}/${running.total || 0}`
      : 'Готово';
    $('chapters').textContent = state.stats?.chaptersRead || 0;
    $('cards').textContent = state.stats?.inventoryCards || 0;
    $('packs').textContent = state.stats?.packsOpened || 0;
    $('log').textContent = (state.logs || []).slice(0, 3).map(item => item.message).join('\n');
    applyLightning(state);
  }

  async function send(action, payload = {}) {
    const response = await chrome.runtime.sendMessage({ action, ...payload });
    if (!response?.ok) throw new Error(response?.error || 'Команда не выполнена.');
    return response.data;
  }

  function clampNum(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function isFocused(el) {
    return document.activeElement === el;
  }

  function setLightningLog(text) {
    $('l-log').textContent = text || '';
  }

  function showError(error) {
    $('log').textContent = error?.message || String(error);
  }
})();
