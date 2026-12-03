(() => {
  const api = chrome.i18n;
  let messages = {};
  const catalogs = new Map();
  globalThis.lpText = (key, ...values) => {
    if (api) return api.getMessage(key, values.map(String)) || key;
    return messages[key]?.message.replace(/\$(\d)/g,(_,index)=>String(values[index-1] ?? '')) || key;
  };
  // Chromium exposes only the runtime extension API to offscreen documents.
  globalThis.lpSetLocale = async language => {
    if (api) return;
    const locale = /^zh-(TW|HK|MO|Hant)/i.test(language) ? 'zh_TW' : /^zh/i.test(language) ? 'zh_CN' : 'en';
    if (!catalogs.has(locale)) catalogs.set(locale,fetch(`_locales/${locale}/messages.json`).then(response=>response.json()));
    messages = await catalogs.get(locale);
  };

if (typeof document !== 'undefined' && location.protocol === 'chrome-extension:') {
  document.addEventListener('DOMContentLoaded', () => {
    document.documentElement.lang = api?.getUILanguage() || navigator.language;
    for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = lpText(node.dataset.i18n);
    for (const node of document.querySelectorAll('[data-i18n-label]')) node.setAttribute('aria-label', lpText(node.dataset.i18nLabel));
    for (const node of document.querySelectorAll('[data-i18n-title]')) node.title = lpText(node.dataset.i18nTitle);
  });
}
})();
