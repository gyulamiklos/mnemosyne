/** Import before anything is drawn. The desktop app starts in English; here the phone's own
 *  language decides, until the reader does. */
if (!localStorage.getItem('mnemosyne_lang')) {
  const lang = navigator.language.toLowerCase().startsWith('hu') ? 'hu' : 'en'
  localStorage.setItem('mnemosyne_lang', lang)
  localStorage.setItem('mnemosyne_nameOrder', lang)
}

export {}
