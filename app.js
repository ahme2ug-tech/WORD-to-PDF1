(function () {
  'use strict';
  var MAX = 10 * 1024 * 1024;
  var $ = function (id) { return document.getElementById(id); };
  var drop = $('drop'), input = $('file'), statusEl = $('status'), convertBtn = $('convert'),
      dl = $('download'), bar = $('bar'), fill = bar.firstElementChild;
  var file = null, ticker = null;

  function say(msg, isErr) { statusEl.textContent = msg; statusEl.className = isErr ? 'err' : ''; }
  function progress(p) { bar.hidden = p === null; fill.style.width = (p || 0) + '%'; }
  function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null; } }

  function pick(f) {
    stopTicker(); progress(null); dl.hidden = true; file = null; convertBtn.disabled = true;
    if (!f) return;
    if (!/\.(doc|docx)$/i.test(f.name)) { say('That is not a Word file. Choose a .doc or .docx file.', true); return; }
    if (f.size > MAX) { say('File is larger than 10 MB. Choose a smaller file.', true); return; }
    file = f;
    $('dropTitle').textContent = f.name;
    say((f.size / 1024).toFixed(0) + ' KB ready to convert.');
    convertBtn.disabled = false;
  }

  input.addEventListener('change', function () { pick(input.files[0]); });
  ['dragenter', 'dragover'].forEach(function (e) {
    drop.addEventListener(e, function (ev) { ev.preventDefault(); drop.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (e) {
    drop.addEventListener(e, function (ev) { ev.preventDefault(); drop.classList.remove('over'); });
  });
  drop.addEventListener('drop', function (ev) { pick(ev.dataTransfer.files[0]); });

  function fail(msg) { stopTicker(); progress(null); say(msg, true); convertBtn.disabled = false; }

  convertBtn.addEventListener('click', function () {
    if (!file) return;
    convertBtn.disabled = true; dl.hidden = true;
    say('Uploading…'); progress(2);

    var fd = new FormData();
    fd.append('file', file);
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/convert');
    xhr.responseType = 'json';

    // Upload fills the bar to 50%, then it creeps toward 95% while LibreOffice converts.
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) progress(Math.round((e.loaded / e.total) * 50));
    };
    xhr.upload.onload = function () {
      say('Converting…');
      var p = 50;
      ticker = setInterval(function () { p = Math.min(95, p + (95 - p) * 0.08); progress(p); }, 400);
    };
    xhr.onerror = function () { fail('Network error. Check your connection and try again.'); };
    xhr.ontimeout = function () { fail('The request timed out. Try again.'); };
    xhr.timeout = 120000;
    xhr.onload = function () {
      var r = xhr.response;
      if (xhr.status === 200 && r && r.id) {
        stopTicker(); progress(100);
        say('Done. Your PDF is ready and will be deleted in ' + r.expiresInMinutes + ' minutes.');
        dl.href = '/api/download/' + encodeURIComponent(r.id);
        dl.setAttribute('download', r.name);
        dl.hidden = false; convertBtn.disabled = false;
      } else {
        fail((r && r.error) || 'Conversion failed. Try again.');
      }
    };
    xhr.send(fd);
  });

  // Light / dark toggle
  var root = document.documentElement, tb = $('theme');
  function isDark() {
    var t = root.getAttribute('data-theme');
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function label() { tb.textContent = isDark() ? 'Light' : 'Dark'; }
  tb.addEventListener('click', function () { root.setAttribute('data-theme', isDark() ? 'light' : 'dark'); label(); });
  label();
})();
