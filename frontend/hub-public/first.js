// Before the first paint. The policy of the hub allows no script inside the page, so it is a file.
// The hub starts in Alap, light, where nothing was chosen; the names are those of src/look.ts.
(function () {
  var root = document.documentElement, look = localStorage.getItem('mnemosyne_look'), mode = localStorage.getItem('mnemosyne_mode')
  if (look !== 'album' && look !== 'branches') look = 'base'
  if (mode !== 'dark') mode = 'light'
  localStorage.setItem('mnemosyne_look', look)
  localStorage.setItem('mnemosyne_mode', mode)
  root.dataset.look = look
  root.dataset.mode = mode
})()
