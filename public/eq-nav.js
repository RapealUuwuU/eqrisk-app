/*
 * 台灣地震預測：真的假的？——四個平台共用的導覽列（正本在 eq-showcase/public/eq-nav.js）。
 * 規格：eq-showcase/docs/DESIGN.md「共用導覽列」。改這個檔要同步複製到 APP 與 i-can-predict-quakes。
 *
 * 用法：在 <body> 開頭放
 *   <script src="/eq-nav.js" data-current="home|verify|predict|app"></script>
 *
 * 連結在執行時決定：在 localhost 上（離線包）用各平台的埠，其他情況用線上網址，
 * 所以同一份檔案線上、離線都能用，不需要建置變數。沒有相依套件，不送出任何資料。
 */
(function () {
  'use strict';
  var VERSION = '1';
  var ITEMS = [
    { id: 'home', label: '真的假的？', online: 'https://eq-showcase.i-can-predict-quakes.workers.dev/', port: 4175, path: '/' },
    { id: 'verify', label: '彙整驗證', online: 'https://eq-showcase.i-can-predict-quakes.workers.dev/verify/', port: 4175, path: '/verify/' },
    { id: 'predict', label: '我也會地震預測', online: 'https://i-can-predict-quakes.i-can-predict-quakes.workers.dev/', port: 4174, path: '/' },
    { id: 'app', label: '風險 APP', online: 'https://eqrisk-app.pages.dev/', port: 4173, path: '/' },
  ];
  var CSS =
    '.eqnav{all:initial;display:block;background:#1D2B3A;color:#fff;' +
    'font:400 0.9375rem/1.2 "PingFang TC","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;' +
    '-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
    '.eqnav ul{all:unset;display:flex;gap:2px;max-width:72rem;margin:0 auto;padding:0 8px;' +
    'overflow-x:auto;white-space:nowrap;scrollbar-width:none}' +
    '.eqnav ul::-webkit-scrollbar{display:none}' +
    '.eqnav li{all:unset;display:block;flex:none}' +
    '.eqnav a{all:unset;box-sizing:border-box;display:flex;align-items:center;min-height:44px;' +
    'padding:0 12px;color:#fff;cursor:pointer;border-top:3px solid transparent;border-bottom:3px solid transparent}' +
    '.eqnav a:hover{text-decoration:underline;text-underline-offset:4px}' +
    '.eqnav a[aria-current="page"]{border-bottom-color:#FF7B72;font-weight:700}' +
    '.eqnav a:focus-visible{outline:2px solid #fff;outline-offset:-6px}' +
    '@media print{.eqnav{display:none}}';

  var script = document.currentScript;
  var current = script ? script.getAttribute('data-current') : null;
  var host = location.hostname; // IPv6 comes back bracketed, e.g. "[::1]"
  var offline = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

  function hrefOf(item) {
    return offline ? location.protocol + '//' + host + ':' + item.port + item.path : item.online;
  }

  function mount() {
    if (document.querySelector('nav.eqnav')) return; // never twice
    if (!document.getElementById('eqnav-style')) {
      var style = document.createElement('style');
      style.id = 'eqnav-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    var nav = document.createElement('nav');
    nav.className = 'eqnav';
    nav.setAttribute('aria-label', '成果展的四個平台');
    nav.setAttribute('data-eqnav-version', VERSION);
    var ul = document.createElement('ul');
    for (var i = 0; i < ITEMS.length; i++) {
      var item = ITEMS[i];
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = hrefOf(item);
      a.textContent = item.label;
      if (item.id === current) a.setAttribute('aria-current', 'page');
      li.appendChild(a);
      ul.appendChild(li);
    }
    nav.appendChild(ul);
    document.body.insertBefore(nav, document.body.firstChild);
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
