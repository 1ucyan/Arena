"use strict";
// Арена: the page itself: storage, the open tournament, live updates and the routes. The rules of
// the formats are in engine.js, brackets and tables in board.js, the screens in tv.js, helpers in
// core.js; the pages are in wizard.js (home and a new tournament), tournament.js, protocol.js,
// access.js, and admin.js, which is loaded only on the admin's page.
// A tournament travels as {id, version, role, archived, doc}: doc is what is stored (engine.js
// describes it), and the page adds state = E.derive(doc) with the matches, tables and winner.

// Addresses to share: the public page, the screens and the organizer's link. The organizer code
// goes after «#», so it never reaches the server or its logs.
const links={
  view:id=>Routes.url('t/'+id),
  tv:id=>Routes.url('tv/'+id),
  grid:id=>Routes.url('grid/'+id),
  organizer:(id,key)=>Routes.url('t/'+id)+'#access/'+key,
};
const codeLabel=key=>key.match(/.{1,4}/g).join('-');
const TOURNAMENT_ID=ArenaShared.TOURNAMENT_ID;

// ─── Storage ───────────────────────────────────────────────────────────────────────────────
// With a server, tournaments live in its database and this browser keeps a short list for
// «Мои турниры» with the role last seen here (never a key). In local mode (file:// or the
// GitHub Pages copy) the list holds the tournaments themselves.
const Store=(()=>{
  const KEY='arena-v2',LEGACY='arena-tournaments-v1',BASE='/api/tournaments';
  // The server's request limit (shared.js).
  const MAX_SIZE=ArenaShared.MAX_BODY;
  const list=()=>{try{return JSON.parse(localStorage.getItem(KEY)||'{}');}catch{return {};}};
  const write=entries=>localStorage.setItem(KEY,JSON.stringify(entries));
  // The tournaments of the first version cannot be opened any more. A server no longer has them;
  // in local mode they stay in the browser until the organizer saves or removes them.
  const legacy=()=>{try{return JSON.parse(localStorage.getItem(LEGACY)||'null');}catch{return null;}};
  if(!localMode)localStorage.removeItem(LEGACY);
  async function api(path,method='GET',body){
    let r;
    try{r=await fetch(path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body&&JSON.stringify(body),cache:'no-store',credentials:'same-origin'});}
    catch{throw Error('Нет связи с сервером. Проверьте подключение и повторите.');}
    if(!r.ok){
      let message;try{message=(await r.json()).error;}catch{}
      const e=Error(message||'Не удалось сохранить или загрузить турнир ('+r.status+').');e.status=r.status;throw e;
    }
    return r.json();
  }
  function remember(t){
    const entries=list(),seen=Date.now(),{doc,state}=t;
    entries[t.id]=localMode?{id:t.id,version:t.version,archived:!!t.archived,doc,seen}
      :{id:t.id,name:doc.name,sport:doc.sport,date:doc.date,dateEnd:doc.dateEnd,format:doc.format,done:state.champion!==null||doc.finished,role:t.role,archived:!!t.archived,seen};
    try{write(entries);}
    catch{
      if(localMode)throw Error('Браузер не смог сохранить турнир. Проверьте место и разрешение на локальное хранение.');
      notify('Турнир сохранён на сервере. Скопируйте его ссылку.');
    }
  }
  function forget(id){const entries=list();delete entries[id];write(entries);}
  function checkSize(doc){
    if(!localMode&&JSON.stringify({doc}).length>MAX_SIZE)throw Error(ArenaShared.TOO_LARGE);
  }
  const local=t=>({role:'organizer',archived:false,...t});
  // Local mode has no server to refuse a stale version, so the browser's copy does: a change made
  // in a tab that missed another tab's save would otherwise overwrite it (save() then reloads).
  function nextLocal(t){
    const stored=list()[t.id];
    if(stored&&stored.version!==t.version){const e=Error('Турнир изменён в другой вкладке. Показана последняя версия — повторите действие.');e.status=409;throw e;}
    return {version:t.version+1};
  }
  return {
    KEY,list,write,remember,forget,checkSize,local,legacy,
    dropLegacy:()=>localStorage.removeItem(LEGACY),
    // The organizer code arrives in the answer to create; this browser never stores it.
    // Every save carries the progress worked out by the engine: the admin's list shows it.
    create:async doc=>localMode?{id:crypto.randomUUID(),version:1,role:'organizer',archived:false}:api(BASE,'POST',{doc,progress:E.progress(E.derive(doc))}),
    async load(id){
      if(!localMode)return api(BASE+'/'+id);
      const t=list()[id];if(!t)throw Error('В этом браузере турнир не найден.');
      return local(t);
    },
    // While nothing has changed the server answers {unchanged:true} in a few bytes.
    poll:t=>api(BASE+'/'+t.id+'?seen='+t.version+'.'+t.role),
    save:async(t,doc,state)=>localMode?nextLocal(t):api(BASE+'/'+t.id,'PUT',{doc,version:t.version,progress:E.progress(state)}),
    archive:async(t,archived)=>localMode?nextLocal(t):api(BASE+'/'+t.id,'PATCH',{archived,version:t.version}),
    showKey:t=>api(BASE+'/'+t.id+'/access'),
    newKey:t=>api(BASE+'/'+t.id+'/access','POST'),
    // The code alone finds its tournament; an organizer link also names it.
    signIn:(id,key)=>api('/api/session','POST',id?{id,key}:{key}),
    signOut:id=>api('/api/session','DELETE',{id}),
    api,
    liveURL:id=>(location.protocol==='https:'?'wss://':'ws://')+location.host+BASE+'/'+id+'/live',
  };
})();

// ─── Page state ────────────────────────────────────────────────────────────────────────────
let active=null;        // the open tournament with its state
let view='board';       // board | tv | grid
let tab='table';
let draft=null;         // the wizard's choices until the draw
let freshKey=null;      // the organizer code of a tournament created just now, until it is shown
let routeToken=0;
let pendingNotice='';   // a message to show once the next page has opened

const withState=t=>({...t,state:E.derive(t.doc)});
// The server decides who may change a tournament; these only choose which controls to show.
const isOrganizer=()=>localMode||active?.role==='organizer';
const canEdit=()=>isOrganizer()&&!active.archived&&!active.doc.finished;

async function save(doc){
  Store.checkSize(doc);
  const state=E.derive(doc);
  try{
    const info=await Store.save(active,doc,state);
    active={...active,version:info.version,doc,state};Store.remember(active);
  }catch(e){if(e.status===403||e.status===409)reload().catch(()=>{});throw e;}
}
async function reload(){active=withState(await Store.load(active.id));Store.remember(active);render();}
/** Saves a changed document and shows it. */
async function commit(doc,message=''){await save(doc);Dialog.close();render();if(message)notify(message);}

// ─── Theme ─────────────────────────────────────────────────────────────────────────────────
// theme.js has already set the theme. The switch in the header changes the site's theme (screens
// follow it), the switch at the bottom of a screen (Табло) the screens' own one.
function showTheme(){
  const dark=document.documentElement.dataset.theme==='dark';
  for(const sw of $$('#themeSwitch,.tvThemeSwitch'))sw.setAttribute('aria-checked',String(dark));
  $('meta[name="theme-color"]').content=dark?'#0b1220':'#f8fafc';
}
actions.theme=()=>{ArenaTheme.toggle(false);showTheme();};
actions.tvTheme=()=>{ArenaTheme.toggle(true);showTheme();};
showTheme();

// ─── Live updates ──────────────────────────────────────────────────────────────────────────
// The server tells an open page about a new version through a WebSocket, and the page fetches
// the tournament then. Polling stays as the safety net: rarely while the socket is up, every
// 10 s (page) or 4 s (screen) when it is not. Local tabs hear each other through storage events.
const Live=(()=>{
  let socket=null,id=null,failures=0,retry=0,timer=0,lastPoll=0,polling=false,stale=false;
  function open(){
    const ws=new WebSocket(Store.liveURL(id));socket=ws;let opened=false;
    ws.onopen=()=>{opened=true;failures=0;};
    ws.onmessage=ev=>{
      if(ev.data==='pong')return;
      let version;try{({version}=JSON.parse(ev.data));}catch{return;}
      if(active?.id===id&&version!==active.version)poll();
    };
    ws.onclose=()=>{
      if(socket!==ws)return;
      socket=null;
      // A server without live updates refuses every time; the page then only polls.
      if(!opened&&++failures>=4)return;
      timer=setTimeout(open,Math.min(60000,1000*2**Math.min(retry++,6)));
    };
  }
  function start(tid){
    stop();
    if(localMode)return;
    id=tid;failures=0;retry=0;lastPoll=Date.now();
    if('WebSocket' in window)open();
  }
  function stop(){id=null;clearTimeout(timer);const ws=socket;socket=null;ws?.close();}
  async function poll(){
    if(!active||polling||document.hidden||localMode)return;
    if(view==='board'&&Dialog.isOpen){stale=true;return;}
    polling=true;stale=false;lastPoll=Date.now();const token=routeToken;
    try{
      const r=await Store.poll(active);if(token!==routeToken)return;
      TV.status(true);
      if(!r.unchanged){active=withState(r);Store.remember(active);render();}
    }catch(e){
      if(token!==routeToken)return;
      // The tournament has been deleted (admin): the page says so instead of showing it stale.
      if(e.status===404){route();return;}
      TV.status(false);
    }
    finally{polling=false;}
  }
  setInterval(()=>{
    if(!id)return;
    const page=view==='board'||view==='protocol',up=socket?.readyState===1,period=up?(page?60000:30000):(page?10000:4000);
    if(Date.now()-lastPoll>=period)poll();
  },2000);
  // Proxies close a silent socket; a ping keeps it open.
  setInterval(()=>{if(socket?.readyState===1)socket.send('ping');},45000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&id)poll();});
  $('#modal').addEventListener('close',()=>{if(stale)setTimeout(poll);});
  return {start,stop};
})();
window.addEventListener('storage',ev=>{
  if(!localMode||ev.key!==Store.KEY||!active||(view==='board'&&Dialog.isOpen))return;
  const t=Store.list()[active.id];
  if(t&&t.version!==active.version){active=withState(Store.local(t));render();}
});

// ─── Routing ───────────────────────────────────────────────────────────────────────────────
// Routes (core.js) reads the address: /t/<id> with a server, #t/<id> in local mode.
async function route(){
  const token=++routeToken;let path=Routes.current(),key=null;
  if(!localMode){
    // An organizer link carries its code after «#» (/t/<id>#access/<code>), so the code never
    // reaches the server or its logs. It leaves the address bar at once and is exchanged for an
    // HTTP-only session cookie below. Addresses of the earlier kind (#t/<id>, #t/<id>/access/<code>,
    // #mine…) move to their paths, so old links and QR codes keep working.
    const hash=location.hash.slice(1),old=/^t\/([\da-f-]{36})\/access\/([\w-]{1,100})$/i.exec(hash),access=/^access\/([\w-]{1,100})$/i.exec(hash);
    if(old){path='t/'+old[1].toLowerCase();key=old[2];}
    else if(access&&/^t\//.test(path))key=access[1];
    else if(Routes.valid(hash))path=hash;
    if(location.hash||location.pathname!==Routes.href(path))history.replaceState(null,'',Routes.href(path)+location.search);
  }
  Live.stop();TV.stop();
  if(!freshKey)Dialog.close();
  $('#notice').hidden=true;
  const home=path==='home',match=/^(t|tv|grid|protocol)\/([\da-f-]{36})$/i.exec(path);
  const adminPage=/^admin(\/|$)/.test(path);
  view=match?{t:'board',tv:'tv',grid:'grid',protocol:'protocol'}[match[1].toLowerCase()]:'board';
  const body=document.body,screen=view==='tv'||view==='grid';
  body.classList.remove('tournament');body.classList.toggle('home',home);body.classList.toggle('tv',screen);body.classList.toggle('adminPage',adminPage);body.classList.toggle('protocolPage',view==='protocol');
  ArenaTheme.apply(screen);showTheme();
  $('#home').hidden=!home;$('#secondary').hidden=home;
  $('#myNav').toggleAttribute('aria-current',path==='mine');
  window.scrollTo(0,0);
  if(home){active=null;return;}
  if(adminPage){
    active=null;$('#secondary').innerHTML=html`<p class="loading">Загружаем…</p>`;
    try{await loadScript('admin.js');}catch(e){if(token===routeToken)$('#secondary').innerHTML=html`<p>${e.message}</p>`;return;}
    if(token===routeToken)Admin.route(path,token);
    return;
  }
  if(!match){active=null;mine();return;}
  const id=match[2].toLowerCase(),root=$('#secondary');
  root.innerHTML=html`<p class="${screen?'tvLoading':'loading'}">Загружаем турнир…</p>`;
  let accessError='';
  if(key){try{await Store.signIn(id,key);}catch(e){accessError=e.message;}}
  try{
    const t=await Store.load(id);if(token!==routeToken)return;
    active=withState(t);Store.remember(active);tab='table';render();Live.start(id);
    if(accessError)notify(accessError);else if(key)notify('Вы вошли как организатор. Код убран из адресной строки.');
    else if(pendingNotice)notify(pendingNotice);
    pendingNotice='';
    if(freshKey?.id===id&&view==='board'){const code=freshKey.key;freshKey=null;createdDialog(code);}
  }catch(e){
    if(token!==routeToken)return;
    document.body.classList.remove('tv');
    root.innerHTML=html`<div class="panel empty">${icon('cup')}<h2>Не удалось открыть турнир</h2><p>${e.status===404?'Турнира нет на сервере: возможно, он удалён. Проверьте ссылку.':e.message}</p><div class="toolRow">${e.status===404?'':html`<button class="secondary" data-act="route">Повторить</button>`}<a class="primary" href="${Routes.href('home')}">На главную</a></div></div>`;
  }
}
actions.route=()=>route();
Routes.listen(route);
function render(){
  const root=$('#secondary');
  if(view==='tv')TV.numbers(root,active);else if(view==='grid')TV.grid(root,active);else if(view==='protocol')protocolPage();else dashboard();
}

// ─── Start ─────────────────────────────────────────────────────────────────────────────────
$('.brand').href=Routes.href('home');$('#myNav').href=Routes.href('mine');
route();
