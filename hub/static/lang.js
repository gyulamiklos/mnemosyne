// Before the first paint: the language chosen on the hub, or else the browser's. The same rule as in
// frontend/src/hub/language.ts, but nothing is kept here.
(function () {
  var chosen = null
  try { chosen = localStorage.getItem('mnemosyne_lang') } catch (e) { /* storage is switched off */ }
  var lang = chosen === 'hu' || chosen === 'en' ? chosen : navigator.language.toLowerCase().indexOf('hu') === 0 ? 'hu' : 'en'
  document.documentElement.lang = document.documentElement.dataset.lang = lang
})()
