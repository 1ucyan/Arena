"use strict";
// Арена: the admin's page (/admin). app.js loads this file only there, so viewers never download it.
// ─── Admin: #admin ─────────────────────────────────────────────────────────────────────────
// Every tournament on the server, current and finished, with the organizer's latest visit and
// the latest result. «Войти в качестве организатора» opens #admin/enter/<id> in a new tab: that
// tab makes its browser an organizer of the tournament and then shows it.
const Admin=(()=>{
  const API='/api/admin';
  const root=()=>$('#secondary');
  const when=ms=>ms?new Date(ms).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace(/\s+/g,'\u00a0').replace(',\u00a0',', '):'—';
  async function route(hash,token){
    if(localMode){root().innerHTML=html`<h1 class="pageTitle">Администрирование</h1><div class="panel empty">${icon('shield')}<h2>Админка работает только с сервером</h2><p>В этой версии Арены турниры хранятся в браузере, и управлять ими можно на странице «Мои турниры».</p></div>`;return;}
    const enter=/^admin\/enter\/([\da-f-]{36})$/i.exec(hash);
    root().innerHTML=html`<p class="loading">${enter?'Открываем турнир…':'Загружаем…'}</p>`;
    try{
      if(enter){
        const {id}=await Store.api(API+'/tournaments/'+enter[1].toLowerCase()+'/organizer','POST');
        if(token!==routeToken)return;
        pendingNotice='Вы вошли в турнир как организатор (через админку)';
        Routes.go('t/'+id,{replace:true});return;
      }
      const session=await Store.api(API+'/session');
      if(token!==routeToken)return;
      if(!session.admin){signInPage(session.configured);return;}
      await load(token);
    }catch(e){
      if(token!==routeToken)return;
      if(e.status===401){signInPage(true);return;}
      root().innerHTML=html`<h1 class="pageTitle">Администрирование</h1><p>${e.message}</p><button class="secondary" data-act="route">Повторить</button>`;
    }
  }
  function signInPage(configured){
    root().innerHTML=html`<div class="adminLogin panel"><span class="adminBadge">${icon('shield')}</span><h1>Вход администратора</h1>${configured
      ?html`<form data-form="adminLogin"><label class="field">Логин<input name="login" required autocomplete="username" autocapitalize="none" spellcheck="false"></label><label class="field">Пароль<input name="password" type="password" required autocomplete="current-password"></label><div class="err" role="alert"></div><div class="actions"><button class="primary">Войти</button></div></form>`
      :html`<p>Админка ещё не настроена. Задайте пароль администратора командой в папке проекта и обновите страницу:</p><pre class="cmd">npx wrangler secret put ADMIN_PASSWORD</pre><p class="small">Логин задан в wrangler.jsonc (ADMIN_LOGIN), по умолчанию — admin.</p>`}</div>`;
    $('[name="login"]',root())?.focus();
  }
  forms.adminLogin=(form,button)=>run(button,async()=>{
    const d=new FormData(form);
    try{await Store.api(API+'/session','POST',{login:String(d.get('login')).trim(),password:String(d.get('password'))});}
    catch(e){$('.err',form).textContent=e.message;form.elements.password.value='';return;}
    data=null;await load(routeToken);
  });
  // The list comes in pages of PAGE rows, the current and the finished tournaments separately;
  // the server searches, filters and sorts (src/admin.js). «Показать ещё» adds the next page.
  const PAGE=50;
  let data=null,loadNo=0,idleDays=90;
  const known=new Map();   // every row loaded, by id: the picked ones are found here
  const query$=(section,offset)=>new URLSearchParams({section,q:query,format:byFormat,state:byState,sort:sort.key,dir:String(sort.dir),offset:String(offset),limit:String(PAGE)});
  const fetchPage=(section,offset)=>Store.api(API+'/tournaments?'+query$(section,offset));
  async function load(token){
    const no=++loadNo,[current,done]=await Promise.all([fetchPage('current',0),fetchPage('done',0)]);
    if(token!==routeToken||no!==loadNo)return;
    idleDays=current.idleDays;
    data={all:current.all,current:part(current),done:part(done)};
    if($('#adminTables'))tables();else render();
  }
  const part=r=>({rows:r.tournaments.map(enrich),found:r.found});
  const reload=()=>run(null,()=>load(routeToken));
  actions.adminMore=button=>run(button,async()=>{
    const section=button.dataset.section,shown=data[section],no=loadNo;
    const r=await fetchPage(section,shown.rows.length);
    if(no!==loadNo)return;
    shown.rows.push(...r.tournaments.map(enrich));shown.found=r.found;tables();
  });
  // Progress and winner were worked out by the organizer's page with the engine and kept in the
  // row; a tournament saved before that has none until its next save.
  function enrich(t){
    const row={...t,progress:t.total?{played:t.played,total:t.total}:null,champion:t.winner,idle:Date.now()-t.activity>idleDays*864e5};
    known.set(row.id,row);
    return row;
  }
  const months=ms=>Math.max(3,Math.floor(ms/(30*864e5)));
  const status=t=>t.archived?'В архиве':t.finished?'Завершён':'Идёт';
  // Sorting: by a column header on a computer, by the list above the cards on a phone. Times
  // start with the latest, texts with А; a missing time always goes last. Kept in this browser.
  const SORTS={
    id:{label:'UID'},name:{label:'Турнир'},format:{label:'Тип'},
    created:{label:'Начало (создание)',time:true},login:{label:'Последний вход организатора',time:true},
    result:{label:'Последнее внесение результата',time:true},status:{label:'Статус'},
    progress:{label:'Прогресс',time:true},activity:{label:'Последняя активность',time:true},
  };
  let sort=(()=>{try{const v=JSON.parse(localStorage.getItem('arena-admin-sort'));if(SORTS[v?.key]&&(v.dir===1||v.dir===-1))return v;}catch{}return {key:'created',dir:-1};})();
  function setSort(key,dir){
    sort={key,dir};try{localStorage.setItem('arena-admin-sort',JSON.stringify(sort));}catch{}
    const bar=$('.adminSortBar');if(bar)bar.outerHTML=sortBar().toString();
    reload();
  }
  const head=key=>{
    const on=sort.key===key,dir=on?(sort.dir>0?'ascending':'descending'):'none';
    return html`<th aria-sort="${dir}"><button class="sortBtn${on?' on':''}" data-act="adminSort" data-key="${key}">${SORTS[key].label}<span class="sortMark" aria-hidden="true">${on?(sort.dir>0?'↑':'↓'):'↕'}</span></button></th>`;
  };
  actions.adminSort=button=>{const key=button.dataset.key;setSort(key,sort.key===key?-sort.dir:SORTS[key].time?-1:1);};
  changes.adminSortKey=select=>{const key=select.value;setSort(key,SORTS[key].time?-1:1);};
  actions.adminSortDir=()=>setSort(sort.key,-sort.dir);
  // Search by name: only the tables are drawn again while typing, so the field keeps its focus;
  // the server is asked once the typing pauses.
  let query='',typing=0;
  // Filters by format and by state; «без активности» is three months without a visit or a change.
  let byFormat='',byState='';
  const STATES={live:'Идут',finished:'Завершены',archived:'В архиве',idle:'Без активности 3+ мес.'};
  changes.adminFormat=select=>{byFormat=select.value;reload();};
  changes.adminState=select=>{byState=select.value;reload();};
  // Picking tournaments for deleting them together.
  const picked=new Set();
  const shown=()=>data?[...data.current.rows,...data.done.rows]:[];
  changes.adminPick=box=>{if(box.checked)picked.add(box.value);else picked.delete(box.value);tables();};
  changes.adminPickAll=box=>{for(const id of box.dataset.ids.split(','))if(box.checked)picked.add(id);else picked.delete(id);tables();};
  actions.adminPickShown=()=>{for(const t of shown())picked.add(t.id);tables();};
  actions.adminPickNone=()=>{picked.clear();tables();};
  function bulkBar(){
    const n=picked.size;
    return n?html`<div class="bulkBar" role="region" aria-label="Выбранные турниры"><span>Выбрано: <b>${n}</b></span><button class="tool" data-act="adminPickNone">Снять выбор</button><button class="primary danger" data-act="adminDeleteMany">${icon('trash')}Удалить<span class="long">выбранные</span></button></div>`:'';
  }
  const pickedRows=()=>[...picked].map(id=>known.get(id)).filter(Boolean);
  actions.adminDeleteMany=()=>{
    const list=pickedRows();if(!list.length)return;
    Dialog.open({label:'Администрирование',title:'Удалить '+plural(list.length,'турнир','турнира','турниров')+'?',body:html`<p>Будут удалены с сервера вместе со всеми результатами. Ссылки на них перестанут открываться. Отменить удаление нельзя.</p>
<ul class="pickedList">${list.slice(0,12).map(t=>html`<li><b>${t.name}</b> <small>${t.sport} · ${E.labels[t.format]??t.format}${t.idle?' · нет активности '+months(Date.now()-t.activity)+' мес.':''}</small></li>`)}${list.length>12?html`<li class="small">и ещё ${list.length-12}</li>`:''}</ul>${errBox}
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary danger" data-act="adminDeleteManyGo">${icon('trash')}Удалить ${plural(list.length,'турнир','турнира','турниров')}</button></div>`});
  };
  actions.adminDeleteManyGo=button=>run(button,async()=>{
    const ids=pickedRows().map(t=>t.id);
    const {deleted}=await Store.api(API+'/tournaments','DELETE',{ids});
    ids.forEach(id=>{Store.forget(id);known.delete(id);});picked.clear();
    Dialog.close();await load(routeToken);notify('Удалено турниров: '+deleted);
  });
  function sortBar(){
    const time=SORTS[sort.key].time,down=sort.dir<0;
    return html`<div class="adminSortBar"><label class="field">Сортировка<select data-change="adminSortKey">${Object.entries(SORTS).map(([k,v])=>html`<option value="${k}"${k===sort.key?raw(' selected'):''}>${v.label}</option>`)}</select></label><button class="tool" data-act="adminSortDir" aria-label="Изменить направление сортировки">${down?'↓':'↑'} ${time?(down?'Сначала новые':'Сначала старые'):(down?'От Я до А':'От А до Я')}</button></div>`;
  }
  // On large screens the code and the winner have columns of their own, just before the buttons;
  // on smaller ones they stay under the tournament's name.
  const winner=t=>html`<span class="winner">${icon('cup')}${t.champion}</span>`;
  // The code may break after its dashes. The UID takes two lines (8-4-4- / 4-12), on large
  // screens three (8-4- / 4-4- / 12): its groups never break.
  const dashBreaks=text=>text.split('-').map((part,i)=>html`${i?raw('-<wbr>'):''}${part}`);
  const uidLines=id=>{const p=id.split('-');return html`<span><span class="u1">${p[0]}-${p[1]}-</span>${p[2]}-</span><wbr><span>${p[3]}-<span class="u4">${p[4]}</span></span>`;};
  const codeChip=t=>html`<button class="codeChip" data-act="adminCopyCode" data-code="${codeLabel(t.organizer_code)}" title="Скопировать код организатора" aria-label="Код организатора ${codeLabel(t.organizer_code)}, скопировать">${icon('key')}<code>${dashBreaks(codeLabel(t.organizer_code))}</code>${icon('copy')}</button>`;
  function table(section,done){
    const {rows:list,found}=data[section];
    if(!list.length)return html`<p class="small adminEmpty">${done?'Завершённых турниров нет.':'Текущих турниров нет.'}</p>`;
    const ids=list.map(t=>t.id),all=ids.every(id=>picked.has(id)),some=ids.some(id=>picked.has(id));
    const more=found-list.length;
    return html`<div class="adminScroll"><table class="adminTable"><thead><tr><th class="sel"><input type="checkbox" data-change="adminPickAll" data-ids="${ids.join(',')}" aria-label="Выбрать все в этой таблице"${all?raw(' checked'):''}${some&&!all?raw(' data-mixed'):''}></th>${['id','name','format','created','login','result'].map(head)}${done?head('status'):''}<th class="wideCol">Код организатора</th><th class="wideCol">Победитель</th><th><span class="vh">Действия</span></th></tr></thead><tbody>${
      list.map(t=>html`<tr${picked.has(t.id)?raw(' class="picked"'):''}><td class="sel"><input type="checkbox" value="${t.id}" data-change="adminPick" aria-label="Выбрать: ${t.name}"${picked.has(t.id)?raw(' checked'):''}></td><td class="uid" data-label="UID"><code>${uidLines(t.id)}</code></td><td class="tname"><a href="${Routes.href('t/'+t.id)}" target="_blank" rel="noopener"><strong>${t.name}</strong></a><small>${[t.sport,plural(t.players,'участник','участника','участников'),t.date&&periodTitle(t.date,t.date_end).toLowerCase()+' '+periodLabel(t.date,t.date_end)].filter(Boolean).join(' · ')}</small>${
   t.progress?html`<span class="progress" title="Сыграно матчей: ${t.progress.played} из ${t.progress.total}"><span class="progressBar"><i style="width:${Math.min(100,Math.round(100*t.progress.played/(t.progress.total||1)))}%"></i></span>${t.progress.played} из ${t.progress.total}</span>`:''}${
   t.champion!=null?winner(t):''}${
   t.idle?html`<span class="idleTag">Нет активности ${months(Date.now()-t.activity)} мес.</span>`:''}${
   t.organizer_code?codeChip(t):''}</td><td class="type" data-label="Тип">${E.labels[t.format]??t.format}</td><td class="time created" data-label="Начало (создание)">${when(t.created_at)}</td><td class="time login" data-label="Последний вход организатора">${when(t.last_login_at)}</td><td class="time result" data-label="Последнее внесение результата">${when(t.last_result_at)}</td>${done?html`<td class="status" data-label="Статус">${status(t)}</td>`:''}<td class="wideCol code">${t.organizer_code?dashBreaks(codeLabel(t.organizer_code)):'—'}</td><td class="wideCol champ">${t.champion!=null?winner(t):'—'}</td>
<td class="acts"><a class="adminLink" href="${Routes.href('admin/enter/'+t.id)}" target="_blank" rel="noopener" title="Войти в качестве организатора">${icon('external')}Войти<span class="enterMore"> в качестве организатора</span></a><button class="adminLink danger" data-act="adminDelete" data-id="${t.id}" title="Удалить турнир">${icon('trash')}Удалить</button></td></tr>`)}</tbody></table></div>${
      more>0?html`<p class="adminMore"><button class="tool" data-act="adminMore" data-section="${section}">Показать ещё ${Math.min(PAGE,more)}</button> <span class="small">показано ${list.length} из ${found}</span></p>`:''}`;
  }
  function tables(){
    const filtered=!!(query.trim()||byFormat||byState),found=data.current.found+data.done.found;
    $('#adminTables').innerHTML=html`${filtered?html`<p class="small adminShown">Найдено: ${found} из ${data.all}${found?html` · <button class="textBtn" data-act="adminPickShown">Выбрать показанные</button>`:''}</p>`:''}${filtered&&!found?html`<p class="small adminEmpty">Под условия поиска и фильтров турниры не подходят.</p>`:''}
<section class="adminSection"><h2 class="listHeading">Текущие турниры <span class="count">${data.current.found}</span></h2>${table('current',false)}</section>
<section class="adminSection"><h2 class="listHeading">Завершённые турниры <span class="count">${data.done.found}</span></h2>${table('done',true)}</section>${bulkBar()}`;
    for(const box of $$('[data-mixed]'))box.indeterminate=true;
  }
  function render(){
    root().innerHTML=html`<div class="topTools"><h1 class="pageTitle">Администрирование</h1><div class="toolRow"><button class="tool" data-act="adminRefresh">${icon('refresh')}Обновить</button><button class="tool" data-act="adminLogout">${icon('logout')}Выйти</button></div></div>
<p class="small">Всего турниров: ${data.all}. Время — по часам этого компьютера.</p>${data.all?html`<div class="adminFilters"><label class="field adminSearch">Поиск по названию<input type="search" id="adminSearch" value="${query}" placeholder="Например, кубок" autocomplete="off" spellcheck="false"></label>
<label class="field adminSelect">Формат<select data-change="adminFormat"><option value="">Все форматы</option>${Object.entries(E.labels).map(([k,v])=>html`<option value="${k}"${k===byFormat?raw(' selected'):''}>${v}</option>`)}</select></label>
<label class="field adminSelect">Состояние<select data-change="adminState"><option value="">Все</option>${Object.entries(STATES).map(([k,v])=>html`<option value="${k}"${k===byState?raw(' selected'):''}>${v}</option>`)}</select></label>${sortBar()}</div>`:''}
<div id="adminTables"></div>`;
    $('#adminSearch')?.addEventListener('input',ev=>{query=ev.target.value;clearTimeout(typing);typing=setTimeout(reload,300);});
    tables();
  }
  actions.adminCopyCode=async button=>{
    const code=button.dataset.code;
    try{await navigator.clipboard.writeText(code);notify('Код организатора '+code+' скопирован');}
    catch{const range=document.createRange();range.selectNodeContents(button.querySelector('code'));getSelection().removeAllRanges();getSelection().addRange(range);notify('Нажмите Ctrl+C, чтобы скопировать код');}
  };
  actions.adminRefresh=button=>run(button,()=>load(routeToken));
  actions.adminLogout=button=>run(button,async()=>{await Store.api(API+'/session','DELETE');data=null;known.clear();picked.clear();signInPage(true);notify('Вы вышли из админки');});
  actions.adminDelete=button=>{
    const t=known.get(button.dataset.id);if(!t)return;
    Dialog.open({label:'Администрирование',title:'Удалить турнир?',body:html`<p>Турнир «${t.name}» (${t.id}) будет удалён с сервера вместе со всеми результатами. Ссылки на него перестанут открываться. Отменить удаление нельзя.</p>${errBox}
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary danger" data-act="adminDeleteGo" data-id="${t.id}">${icon('trash')}Удалить турнир</button></div>`});
  };
  actions.adminDeleteGo=button=>run(button,async()=>{
    const id=button.dataset.id;
    await Store.api(API+'/tournaments/'+id,'DELETE');
    known.delete(id);picked.delete(id);Store.forget(id);Dialog.close();await load(routeToken);notify('Турнир удалён');
  });
  return {route};
})();
