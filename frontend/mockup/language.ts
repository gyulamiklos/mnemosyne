/** Import before anything is drawn: the family is Hungarian, and so is the mock-up until somebody changes it. */
if (!localStorage.getItem('mnemosyne_lang')) {
  localStorage.setItem('mnemosyne_lang', 'hu')
  localStorage.setItem('mnemosyne_nameOrder', 'hu')
}

export {}
