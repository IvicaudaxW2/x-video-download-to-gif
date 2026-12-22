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
    const tag=String(language || 'en').replace(/_/g,'-').toLowerCase();
    const primary=tag.split('-')[0];
    const locale=primary==='zh' ? (/^zh-(tw|hk|mo|hant)\b/.test(tag) ? 'zh_TW' : 'zh_CN')
      : tag==='pt-br' ? 'pt_BR'
      : ['ja','ko','es','de','fr','it','id','vi','tr'].includes(primary) ? primary : 'en';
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
