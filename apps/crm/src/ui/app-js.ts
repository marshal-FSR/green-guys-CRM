/** The small bit of JavaScript every page shares: menu sheet, drag and drop (mouse and finger), offline save queue, app install. */
export const APP_JS = `
(function(){
  var more=document.getElementById('moreBtn'),sheet=document.getElementById('moreSheet');
  if(more&&sheet){more.addEventListener('click',function(e){e.preventDefault();sheet.classList.add('open')});sheet.addEventListener('click',function(e){if(e.target===sheet)sheet.classList.remove('open')});}
  if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js').catch(function(){});}

  // Offline queue: forms marked data-offline save on the phone when there's no signal and send when it returns.
  var Q='gg-queue',note=document.getElementById('offlineNote');
  function say(t){if(!note)return;note.textContent=t;note.style.display='block';clearTimeout(say.t);say.t=setTimeout(function(){note.style.display='none'},3500)}
  function queue(){try{return JSON.parse(localStorage.getItem(Q)||'[]')}catch(e){return[]}}
  function flush(){var q=queue();if(!q.length||!navigator.onLine)return;var item=q[0];
    fetch(item.action,{method:'POST',body:new URLSearchParams(item.fields),credentials:'same-origin',headers:{'x-offline-replay':'1'}}).then(function(r){if(r.ok||r.status<500){q.shift();localStorage.setItem(Q,JSON.stringify(q));say(q.length?'Sending saved changes...':'Saved changes sent');flush()}}).catch(function(){});}
  window.addEventListener('online',flush);setTimeout(flush,800);
  document.addEventListener('submit',function(e){var f=e.target;if(!f.hasAttribute('data-offline')||navigator.onLine)return;
    if(f.querySelector('input[type=file]')&&f.querySelector('input[type=file]').files.length){return;}
    e.preventDefault();var fields=[];new FormData(f).forEach(function(v,k){if(typeof v==='string')fields.push([k,v])});
    var q=queue();q.push({action:f.action,fields:fields,at:Date.now()});localStorage.setItem(Q,JSON.stringify(q));say('No signal: saved on this phone, will send when signal returns');});
  var pend=queue().length;if(pend)say(pend+' change(s) waiting for signal');

  // GPS stamp for Start / Finish buttons
  document.querySelectorAll('form[data-gps]').forEach(function(f){f.addEventListener('submit',function(e){
    if(f.dataset.gpsDone||!navigator.geolocation)return;e.preventDefault();var done=function(){f.dataset.gpsDone='1';f.requestSubmit?f.requestSubmit():f.submit()};
    navigator.geolocation.getCurrentPosition(function(p){var a=f.querySelector('[name=lat]'),b=f.querySelector('[name=lng]');if(a)a.value=p.coords.latitude;if(b)b.value=p.coords.longitude;done()},done,{timeout:4000,maximumAge:60000});});});

  // Drag and drop that works with a mouse and a finger (hold to pick up on phones)
  var dragging=false;document.addEventListener('touchmove',function(e){if(dragging)e.preventDefault()},{passive:false});
  function dropTarget(x,y){var el=document.elementFromPoint(x,y);return el&&el.closest('[data-drop]')}
  document.addEventListener('pointerdown',function(e){var it=e.target.closest('[data-drag-id]');if(!it||e.button>0)return;
    var sx=e.clientX,sy=e.clientY,touch=e.pointerType!=='mouse',started=false,timer=null,ghost=null,over=null;
    function start(){started=true;dragging=true;if(navigator.vibrate)navigator.vibrate(15);it.classList.add('dragging');ghost=it.cloneNode(true);ghost.style.cssText='position:fixed;pointer-events:none;z-index:999;width:'+it.offsetWidth+'px;opacity:.9;box-shadow:0 8px 24px rgba(0,0,0,.2)';document.body.appendChild(ghost);move(e)}
    function move(ev){if(!started){if(!touch&&Math.hypot(ev.clientX-sx,ev.clientY-sy)>8)start();else if(touch&&Math.hypot(ev.clientX-sx,ev.clientY-sy)>10){cancel()}return}
      ev.preventDefault();ghost.style.left=(ev.clientX-20)+'px';ghost.style.top=(ev.clientY-14)+'px';var t=dropTarget(ev.clientX,ev.clientY);if(over&&over!==t)over.classList.remove('drop-hint');over=t;if(t)t.classList.add('drop-hint')}
    function cancel(){clearTimeout(timer);dragging=false;document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',pc)}
    function pc(){if(started)return;cancel()}
    function up(ev){cancel();if(!started)return;ghost.remove();it.classList.remove('dragging');if(over)over.classList.remove('drop-hint');var t=dropTarget(ev.clientX,ev.clientY);if(!t)return;
      var kids=[].slice.call(t.querySelectorAll('[data-drag-id]')).filter(function(k){return k!==it});var idx=kids.length;for(var i=0;i<kids.length;i++){var r=kids[i].getBoundingClientRect();if(ev.clientY<r.top+r.height/2){idx=i;break}}
      var body=new URLSearchParams({id:it.dataset.dragId,to:t.dataset.drop,index:String(idx)});
      fetch(t.dataset.dropUrl||t.closest('[data-drop-url]').dataset.dropUrl,{method:'POST',body:body,credentials:'same-origin'}).then(function(){location.reload()});}
    if(touch)timer=setTimeout(start,280);
    document.addEventListener('pointermove',move,{passive:false});document.addEventListener('pointerup',up);document.addEventListener('pointercancel',pc);
  });
  document.addEventListener('click',function(e){var a=e.target.closest('[data-copy]');if(!a)return;e.preventDefault();navigator.clipboard&&navigator.clipboard.writeText(a.dataset.copy).then(function(){say('Link copied')})});
  // Auto-submit selects marked data-auto
  document.addEventListener('change',function(e){if(e.target.matches('[data-auto]'))e.target.form.submit()});
})();
`;

/** Offline helper: pages and files come from the network when there is signal, from the phone's copy when not. */
export const SW_JS = `
var C='gg-v1';
self.addEventListener('install',function(e){self.skipWaiting();e.waitUntil(caches.open(C).then(function(c){return c.addAll(['/static/app.js','/static/inter.woff2','/static/icon.svg'])}))});
self.addEventListener('activate',function(e){e.waitUntil(self.clients.claim())});
self.addEventListener('fetch',function(e){var r=e.request;if(r.method!=='GET')return;var u=new URL(r.url);if(u.origin!==location.origin)return;
  if(u.pathname.startsWith('/static/')){e.respondWith(caches.match(r).then(function(m){return m||fetch(r).then(function(res){var cp=res.clone();caches.open(C).then(function(c){c.put(r,cp)});return res})}));return}
  if(u.pathname.startsWith('/c/')||u.pathname.startsWith('/stripe'))return;
  e.respondWith(fetch(r).then(function(res){if(res.ok&&(res.headers.get('content-type')||'').includes('text/html')){var cp=res.clone();caches.open(C).then(function(c){c.put(r,cp)})}return res}).catch(function(){return caches.match(r).then(function(m){return m||new Response('<meta name=viewport content="width=device-width"><body style="font-family:system-ui;padding:2rem"><h1>No signal</h1><p>This page was not saved on the phone yet. Changes you make on saved pages are kept and sent when signal returns.</p>',{headers:{'content-type':'text/html'}})})}));
});
`;

export const MANIFEST = (name: string, green: string) => JSON.stringify({
  name, short_name: name, start_url: "/", display: "standalone", background_color: "#f4efe6", theme_color: green,
  icons: [{ src: "/static/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
});
