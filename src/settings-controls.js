/* One setting event -> one partial write; unrelated controls stay independent. */
(() => {
  const equal = (left, right) => typeof left === 'boolean' || typeof right === 'boolean'
    ? left === right : String(left ?? '') === String(right ?? '');
  function create({ getSettings, save, onChange = () => {}, onSaved = () => {}, onError = () => {} }) {
    const bound = new WeakSet(), timers = new Map(), intents = new Map();
    let revision = 0, writes = Promise.resolve();
    function commit(name, value) {
      const current = getSettings();
      if (!current || equal(current[name], value)) return writes;
      const patch = { [name]: value };
      if (name === 'normaAutoBg') patch.normaAutoBgConfigured = true;
      const before = Object.fromEntries(Object.keys(patch).map(key => [key, current[key]]));
      const intent = { revision: ++revision, patch, pending: true, failed: false };
      intents.set(name, intent); Object.assign(current, patch);
      try { onChange(name, value); } catch (error) { onError(error); }
      const job = writes.catch(() => {}).then(() => save(patch)).then(result => {
        intent.pending = false; intent.revision = ++revision;
        // An older enable must not start work after the user already disabled it.
        if (intents.get(name) === intent) {
          try { Promise.resolve(onSaved(name, value, result)).catch(onError); } catch (error) { onError(error); }
        }
        return result;
      }).catch(error => {
        intent.pending = false; intent.failed = true;
        if (intents.get(name) === intent) {
          const latest = getSettings();
          for (const key of Object.keys(patch)) if (latest && equal(latest[key], patch[key])) latest[key] = before[key];
        }
        onError(error);
      });
      writes = job;
      return job;
    }
    function cancel(name) { const timer = timers.get(name); if (timer) clearTimeout(timer.id); timers.delete(name); }
    function bind(root) {
      for (const control of root.querySelectorAll('[data-setting]')) {
        if (bound.has(control)) continue; bound.add(control);
        const name = control.dataset.setting;
        const value = () => control.type === 'checkbox' ? control.checked : control.value;
        const apply = () => { if (control.disabled) return; cancel(name); return commit(name, value()); };
        if (control.tagName === 'BUTTON') {
          control.addEventListener('click', () => { if (!control.disabled) commit(name, control.dataset.value); });
        } else if (control.type === 'checkbox' || control.tagName === 'SELECT' || control.type === 'radio') {
          control.addEventListener('change', apply);
        } else {
          control.addEventListener('input', () => {
            if (control.disabled) return;
            cancel(name); const snapshot = value();
            const id = setTimeout(() => { timers.delete(name); commit(name, snapshot); }, control.tagName === 'TEXTAREA' ? 450 : 80);
            timers.set(name, { id, value: snapshot });
          });
          control.addEventListener('change', apply);
        }
      }
    }
    function overlay(settings, requestRevision = revision) {
      if (!settings) return;
      for (const intent of intents.values()) {
        if (!intent.failed && (intent.pending || intent.revision > requestRevision)) Object.assign(settings, intent.patch);
      }
    }
    return { bind, commit, overlay, get revision() { return revision; },
      async flush() {
        for (const [name, timer] of [...timers]) { clearTimeout(timer.id); timers.delete(name); commit(name, timer.value); }
        await writes;
      }
    };
  }
  globalThis.ReMangaSettingControls = { create };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaSettingControls;
})();
