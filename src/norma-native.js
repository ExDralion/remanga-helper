/* Native reader/comment flow; API percentage scale verified live 2026-11-03. */
(() => {
  const unwrap = value => value?.content ?? value;
  const escapeText = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function commentBody(text, chapterId) {
    const value = String(text || '').trim();
    if (!Number.isSafeInteger(Number(chapterId)) || Number(chapterId) <= 0) throw Error('Не определена глава комментария.');
    if (value.replace(/\s/g, '').length < 4 || value.length > 600) throw Error('Комментарий должен содержать от 4 до 600 символов.');
    return { text: `<p dir="ltr"><span style="white-space: pre-wrap;">${escapeText(value)}</span></p>`, chapter: Number(chapterId), page: -1 };
  }
  function create({ get, post, sleep, assertAccount, now=Date.now }) {
    async function read({ chapterId, titleId, device, accountId, checkpointIntervalMs=1600, completionDelayMs=3200 }, state) {
      if (![chapterId, titleId, accountId].every(id => Number.isSafeInteger(Number(id)) && Number(id) > 0)) throw Error('Не подтверждены глава, произведение или аккаунт.');
      await assertAccount(accountId, state);
      const path = `/api/v2/titles/${Number(titleId)}/my-progress/`;
      async function checkpoint(progress) {
        await post(path, { chapter_id: Number(chapterId), progress, device }, state);
        // Intermediate GETs do not advance reading. Verify the initial owner,
        // the last position before the view and the completed chapter instead
        // of downloading the same position after every movement checkpoint.
        if (progress !== 2 && progress < 93) return;
        const saved = unwrap(await get(path, state));
        if (Number(saved?.chapter_id ?? saved?.chapter?.id) !== Number(chapterId)
          || !Number.isFinite(Number(saved?.progress)) || Number(saved?.progress) < progress
          || (saved?.device && saved.device !== device)) {
          throw Error('Позиция чтения не подтверждена или изменена другим читателем.');
        }
      }
      // In the captured native session the last saved checkpoint was 93.34:
      // the view fired on crossing 95%, before the debounced 100% write.
      // Keep that final checkpoint below 95% too; saving completion first is
      // not equivalent to the reader's actual request order.
      let nextCheckpointAt=now();
      for (const progress of [2, 25, 50, 75, 93]) {
        // Count request latency inside the native checkpoint interval instead
        // of adding a full pause after each POST + verification GET.
        if (progress !== 2 && !await sleep(Math.max(1,nextCheckpointAt-now()))) throw Error('Чтение остановлено пользователем.');
        nextCheckpointAt=now()+([0,800,1600,3200].includes(checkpointIntervalMs)?checkpointIntervalMs:1600);
        await checkpoint(progress);
      }
      const receipt = await post('/api/activity/views/', { chapter: Number(chapterId) }, state);
      if (!await sleep(Math.max(1,[0,800,1600,3200].includes(completionDelayMs)?completionDelayMs:3200))) throw Error('Чтение остановлено пользователем.');
      await checkpoint(100);
      return receipt;
    }
    async function comment(text, { chapterId, accountId }, state) {
      const body = commentBody(text, chapterId);
      await assertAccount(accountId, state);
      return post('/api/v2/activity/comments/', body, state);
    }
    return { read, comment };
  }
  globalThis.ReMangaNormaNative = { create, commentBody };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaNormaNative;
})();
