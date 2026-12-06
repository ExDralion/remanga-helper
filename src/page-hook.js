(() => {
  if (window.__SAILORM_REMANGA_HELPER_HOOKED__) return;
  window.__SAILORM_REMANGA_HELPER_HOOKED__ = true;

  const interesting = /(card|cards|deck|drop|inventory|character|\/api\/activity\/|\/api\/v2\/activity\/|rewards|reward|\u043a\u0430\u0440\u0442\u043e\u0447|\u043a\u0430\u0440\u0442[\u0430\u0443\u044b]|\u043a\u043e\u043b\u043e\u0434)/i;
  const cardLike = /(card|cards|deck|drop|inventory|character|reward|\u043a\u0430\u0440\u0442\u043e\u0447|\u043a\u0430\u0440\u0442[\u0430\u0443\u044b]|\u043a\u043e\u043b\u043e\u0434|\u0432\u044b\u043f\u0430\u043b\u0430|\u043f\u043e\u043b\u0443\u0447\u0438\u043b\u0438 \u043a\u0430\u0440\u0442\u0443)/i;

  function emit(signal) {
    try {
      window.postMessage({
        source: 'sailorm-remanga-helper',
        signal: {
          ...signal,
          at: Date.now()
        }
      }, '*');
    } catch (_error) {}
  }

  function shouldTrack(url) {
    return interesting.test(String(url || ''));
  }

  function trim(text, limit = 1200) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  }

  function trimBody(body) {
    if (!body) return '';
    if (typeof body === 'string') return trim(body, 600);
    if (body instanceof URLSearchParams) return trim(body.toString(), 600);
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const out = {};
      for (const [key, value] of body.entries()) out[key] = typeof value === 'string' ? value : '[blob]';
      return trim(JSON.stringify(out), 600);
    }
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      return `[blob:${body.type || 'unknown'}:${body.size || 0}]`;
    }
    try {
      return trim(JSON.stringify(body), 600);
    } catch (_error) {
      return trim(String(body), 600);
    }
  }

  async function requestMeta(input, init) {
    const meta = {
      method: String(init?.method || input?.method || 'GET').toUpperCase(),
      requestBody: trimBody(init?.body || '')
    };
    if (!meta.requestBody && typeof Request !== 'undefined' && input instanceof Request) {
      try {
        meta.requestBody = trim(await input.clone().text(), 600);
      } catch (_error) {}
    }
    return meta;
  }

  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = async function hookedFetch(input) {
      const url = typeof input === 'string' ? input : input?.url;
      const metaPromise = requestMeta(input, arguments[1] || {});
      const response = await originalFetch.apply(this, arguments);
      if (shouldTrack(url)) {
        Promise.all([
          metaPromise.catch(() => ({ method: 'GET', requestBody: '' })),
          response.clone().text().catch(() => '')
        ]).then(([meta, text]) => {
          emit({
            kind: 'fetch',
            url: String(url || ''),
            status: response.status,
            text: trim(text),
            important: cardLike.test(`${url} ${text} ${meta.requestBody || ''}`),
            meta
          });
        }).catch(() => {
          emit({ kind: 'fetch', url: String(url || ''), status: response.status, text: '' });
        });
      }
      return response;
    };
  }

  const OriginalXHR = window.XMLHttpRequest;
  if (typeof OriginalXHR === 'function') {
    const originalOpen = OriginalXHR.prototype.open;
    const originalSend = OriginalXHR.prototype.send;
    OriginalXHR.prototype.open = function hookedOpen(method, url) {
      this.__rhUrl = url;
      this.__rhMethod = method;
      return originalOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function hookedSend() {
      this.__rhBody = trimBody(arguments[0] || '');
      this.addEventListener('loadend', () => {
        if (!shouldTrack(this.__rhUrl)) return;
        emit({
          kind: 'xhr',
          url: String(this.__rhUrl || ''),
          status: this.status,
          text: trim(this.responseText || ''),
          important: cardLike.test(`${this.__rhUrl} ${this.responseText || ''} ${this.__rhBody || ''}`),
          meta: {
            method: String(this.__rhMethod || 'GET').toUpperCase(),
            requestBody: this.__rhBody || ''
          }
        });
      });
      return originalSend.apply(this, arguments);
    };
  }
})();
