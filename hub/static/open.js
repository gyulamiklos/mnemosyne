// Under "Referrer-Policy: no-referrer" a browser sends "Origin: null" with a form, but the
// real origin with fetch. The server also accepts the plain form when the browser says it is
// same-origin (Sec-Fetch-Site); this covers older phones that do not say so.
document.getElementById('open').addEventListener('submit', function (event) {
  event.preventDefault();
  fetch(location.href, { method: 'POST', credentials: 'same-origin' }).then(function (response) {
    if (response.ok) location.replace(response.url);
    else location.reload();
  }, function () { location.reload(); });
});
