"use strict";
// Арена: pages, the tournament wizard and the organizer's dialogs. The rules of the formats are
// in engine.js, brackets and tables in board.js, the screens in tv.js, helpers in core.js.
// A tournament travels as {id, version, role, archived, doc}: doc is what is stored (engine.js
// describes it), and the page adds state = E.derive(doc) with the matches, tables and winner.

// Each format: the line on its card, the rules shown when the card is opened, and the number of
// matches for n participants.
const formats={
  single:{short:'Выбывание после первого поражения',rules:[
    'Пары первого раунда определяет жеребьёвка. Победитель встречи проходит в следующий раунд, проигравший выбывает.',
    'Если число участников не равно 4, 8, 16, 32…, часть участников по жребию проходит первый раунд без игры.',
    'Проигравшие в полуфиналах играют матч за 3-е место.',
    'Подходит, когда участников много, а времени мало.'],
    matches:n=>n-1+(n>=4?1:0)},
  double:{short:'Второй шанс после первого поражения',rules:[
    'Все начинают в верхней сетке. После первого поражения участник переходит в нижнюю сетку — «подвал» и продолжает борьбу.',
    'Второе поражение завершает турнир для участника.',
    'В финале встречаются победители верхней и нижней сеток.',
    'Если первый финал выиграет участник из нижней сетки, по выбору организатора играется дополнительный финал: у каждого финалиста тогда по одному поражению.'],
    matches:n=>2*n-1},
  round:{short:'Каждый играет с каждым',rules:[
    'Каждый участник встречается с каждым один раз.',
    'За победу, ничью и поражение начисляются очки — их количество настраивается при создании турнира.',
    'Места определяет итоговая таблица, а при равенстве очков — дополнительные критерии в выбранном при настройке турнира порядке.',
    'Самый справедливый формат для небольшого числа участников.'],
    matches:n=>n*(n-1)/2},
  roundFinal:{short:'Каждый с каждым, затем финал между двумя лидерами',rules:[
    'Сначала круговой этап: каждый участник встречается с каждым.',
    'Два участника с наибольшим количеством очков играют финал за первое место.',
    'Остальные места определяются по таблице кругового этапа.'],
    matches:n=>n*(n-1)/2+1},
  groups:{short:'Групповой этап, затем матчи на выбывание',rules:[
    'Жеребьёвка распределяет участников по группам. В каждой группе играют каждый с каждым.',
    'Двое лучших из каждой группы выходят в плей-офф и играют на выбывание.',
    'Места в группе определяют турнирные очки, а при равенстве очков — критерии в выбранном при настройке турнира порядке.',
    'Подходит для больших турниров: игр больше, чем в олимпийской системе, но меньше, чем в круговой.'],
    matches:null},
};
const art=key=>raw(ArenaArt.svg(key));
const links={
  page:()=>location.origin+location.pathname,
  view:id=>links.page()+'#t/'+id,
  tv:id=>links.page()+'#tv/'+id,
  grid:id=>links.page()+'#grid/'+id,
  organizer:(id,key)=>links.page()+'#t/'+id+'/access/'+key,
};
const codeLabel=key=>key.match(/.{1,4}/g).join('-');
const TOURNAMENT_ID=/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

// ─── Storage ───────────────────────────────────────────────────────────────────────────────
// With a server, tournaments live in its database and this browser keeps a short list for
// «Мои турниры» with the role last seen here (never a key). In local mode (file:// or the
// GitHub Pages copy) the list holds the tournaments themselves.
const Store=(()=>{
  const KEY='arena-v2',LEGACY='arena-tournaments-v1',BASE='/api/tournaments';
  // Mirrors the server's request limit in src/tournaments.js.
  const MAX_SIZE=1200000;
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
    if(!localMode&&JSON.stringify({doc}).length>MAX_SIZE)throw Error('Турнир слишком большой для сохранения на сервере. Уменьшите число участников или выберите другой формат.');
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
    create:async doc=>localMode?{id:crypto.randomUUID(),version:1,role:'organizer',archived:false}:api(BASE,'POST',{doc}),
    async load(id){
      if(!localMode)return api(BASE+'/'+id);
      const t=list()[id];if(!t)throw Error('В этом браузере турнир не найден.');
      return local(t);
    },
    // While nothing has changed the server answers {unchanged:true} in a few bytes.
    poll:t=>api(BASE+'/'+t.id+'?seen='+t.version+'.'+t.role),
    save:async(t,doc)=>localMode?nextLocal(t):api(BASE+'/'+t.id,'PUT',{doc,version:t.version}),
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
  try{
    const info=await Store.save(active,doc);
    active=withState({...active,version:info.version,doc});Store.remember(active);
  }catch(e){if(e.status===403||e.status===409)reload().catch(()=>{});throw e;}
}
async function reload(){active=withState(await Store.load(active.id));Store.remember(active);render();}
/** Saves a changed document and shows it. */
async function commit(doc,message=''){await save(doc);Dialog.close();render();if(message)notify(message);}

// ─── Help and the home page ────────────────────────────────────────────────────────────────
actions.help=()=>Dialog.open({label:'Арена',title:'Справка организатора',body:html`<ol class="helpList">
<li>На главной странице выберите формат турнира, прочитайте его правила и нажмите «Создать турнир».</li>
<li>Заполните сведения о соревновании. Для турнира с «подвалом» решите, нужен ли дополнительный финал, если первый финал выиграет участник из нижней сетки.</li>
<li>Введите участников вручную или загрузите TXT со списком по строкам либо CSV с разделителем «;» или «,».</li>
<li>Если включён учёт посева, сеяные — первые участники списка, 1-й номер — сильнейший. Номер посева можно назначить другому участнику в списке справа от имени. Жеребьёвка разведёт сеяных, номера посева видит только организатор. Подробнее — по ссылке «Учёт посева» в настройках турнира.</li>
<li>Расставьте по порядку критерии, которые решают места при равенстве очков, и проведите жеребьёвку. Нажмите на встречу, чтобы назначить площадку и судью, начать матч и вести счёт, а после игры сохранить результат. Сетка и таблица обновляются автоматически.</li>
${localMode?html`<li>Турниры хранятся только в этом браузере. Открывайте сайт ${location.protocol==='file:'?'из той же папки':'по тому же адресу'} в том же браузере. Очистка данных браузера удаляет турниры, поэтому время от времени сохраняйте копию на странице «Мои турниры».</li>
<li>Кнопки «Табло текст» и «Табло сетка» показывают турнир во весь экран, например на втором мониторе или проекторе. Текстовое табло показывает текущие матчи, последние результаты и таблицу, табло-сетка — турнирную сетку. Табло в отдельном окне обновляется само. «Экспорт» открывает протокол для печати и выгрузку в Excel.</li>`
:html`<li>Регистрация не нужна. После жеребьёвки Арена покажет ссылку и код организатора. Только организатор может менять настройки, проводить жеребьёвку, назначать судей и площадки, вносить и исправлять результаты, завершать и архивировать турнир. Код всегда можно посмотреть снова: раскройте «Управление турниром» и нажмите «Доступ организатора». На другом устройстве нажмите «Вход организатора» вверху страницы и введите код или откройте ссылку организатора.</li>
<li>Для зрителей нажмите «Ссылки». По публичной ссылке видны таблица, сетка, расписание и результаты, но изменить ничего нельзя. «Табло текст» и «Табло сетка» открывают полноэкранный режим для телевизора или проектора, «Экспорт» — протокол для печати и выгрузку в Excel. Страница и табло показывают новый счёт сразу после сохранения.</li>`}</ol>`});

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

// ─── Home: the formats ─────────────────────────────────────────────────────────────────────
$('#cards').innerHTML=html`${Object.keys(formats).map(k=>html`<button class="format" data-act="formatInfo" data-format="${k}">${art(k)}<span class="copy"><strong>${E.labels[k]}</strong><small>${formats[k].short}</small></span><span class="arrow" aria-hidden="true">→</span></button>`)}`;
$('#loginNav').hidden=localMode;
const matchCount=(k,n)=>{const f=formats[k].matches;return f?plural(f(n),'матч','матча','матчей'):'';};
actions.formatInfo=button=>{
  const k=button.dataset.format,examples=formats[k].matches?[8,16].map(n=>html`<li><b>${n}</b> участников — ${k==='double'?'до '+matchCount(k,n):matchCount(k,n)}</li>`):'';
  Dialog.open({label:'Формат турнира',title:E.labels[k],variant:'formatDialog',body:html`<div class="formatArt">${art(k)}</div><p class="formatShort">${formats[k].short}</p>
<ul class="rules">${formats[k].rules.map(r=>html`<li>${r}</li>`)}</ul>${examples?html`<p class="small">Сколько матчей:</p><ul class="examples">${examples}</ul>`:''}
<div class="actions"><button class="primary" data-act="create" data-format="${k}">${icon('plus')}Создать турнир</button></div>`});
};

// ─── The wizard: details → participants → places and the draw ─────────────────────────────
// The format is chosen on the home page. A wizard closed half-way keeps what was typed;
// «Создать турнир» goes on from the first step, in the format just chosen.
actions.create=button=>{
  const format=button.dataset.format;
  if(!format){Dialog.close();location.hash='home';return;}
  if(!draft)draft={meta:{},players:[]};
  draft.format=format;
  stepDetails();
};
let collect=null;   // keeps the open step's fields in the draft before «Назад»
actions.back=button=>{collect?.();[,stepDetails,stepPlayers][button.dataset.to]();};
const backButton=to=>html`<button type="button" class="secondary" data-act="back" data-to="${to}">Назад</button>`;
const sports=html`<datalist id="sports">${['Футбол','Баскетбол','Волейбол','Теннис','Настольный теннис','Бадминтон','Хоккей','Единоборства'].map(s=>html`<option>${s}</option>`)}</datalist>`;

function detailFields(m,withCount,format){
  const points=m.points??E.defaultPoints;
  return html`${field('Вид спорта','sport','text',m.sport,{attrs:'list="sports" placeholder="Например, волейбол" maxlength="100"'})}${sports}
${field('Название турнира','name','text',m.name,{attrs:'placeholder="Название соревнования" maxlength="150"'})}
<fieldset class="period"><legend>Период проведения (необязательно)</legend><div class="periodRow"><input name="date" type="date" value="${m.date??''}" aria-label="Дата начала" data-change="dateStart"><span aria-hidden="true">—</span><input name="dateEnd" type="date" value="${m.dateEnd||m.date||''}" aria-label="Дата окончания"${m.date?html` min="${m.date}"`:''}></div></fieldset>
${withCount?html`<div class="columns likePeriod">${stepField('Количество участников','count',m.count,`min="2" max="${E.maxPlayers[format]}" placeholder="От 2"`)}<span class="periodDash" aria-hidden="true">—</span>${seedSelect(m.seeds,Infinity,'',format)}</div>`:''}
${field('Главный судья (необязательно)','referee','text',m.referee,{attrs:'placeholder="Имя и фамилия" maxlength="150"',required:false})}
<fieldset class="group"><legend>Начисление очков</legend><div class="columns three">${[['Победа','win'],['Ничья','draw'],['Поражение','loss']].map(([text,key])=>stepField(text,key,points[key],'min="0" max="10"'))}</div></fieldset>`;
}
// A whole-number field with arrows on the right (the keyboard arrows do the same in the field).
const stepField=(text,name,value,attrs)=>html`<label class="field">${text}<span class="stepper"><input name="${name}" type="number" value="${value??''}" required step="1" ${raw(attrs)}><span class="stepBtns"><button type="button" tabindex="-1" data-act="step" data-dir="1" aria-label="Увеличить">${icon('up')}</button><button type="button" tabindex="-1" data-act="step" data-dir="-1" aria-label="Уменьшить">${icon('down')}</button></span></span></label>`;
actions.step=button=>{
  const input=button.closest('.stepper').querySelector('input');
  if(Number(button.dataset.dir)>0)input.stepUp();else input.stepDown();
  input.dispatchEvent(new Event('input',{bubbles:true}));
};
// Seeding: none, or 2, 4 or 8 participants (at most half of them). The title opens the help on
// seeding for the format of the tournament.
const seedSelect=(value=0,n=Infinity,attrs='',format)=>html`<div class="field"><span class="fieldTitle"><button type="button" class="linkBtn" data-act="seedHelp" data-format="${format}" aria-haspopup="dialog">Учёт посева${icon('help')}</button></span><select name="seeds" aria-label="Учёт посева"${raw(attrs)}><option value="0">Без посева</option>${
  E.SEEDS.filter(k=>2*k<=n).map(k=>html`<option value="${k}"${k===value?raw(' selected'):''}>${plural(k,'сеяный','сеяных','сеяных')}</option>`)}</select></div>`;
const knockSeeding=html`<li>1-й и 2-й номера попадают в разные половины сетки и могут встретиться только в финале.</li>
<li>3-й и 4-й номера попадают в две другие четверти сетки: с 1-м и 2-м номерами они встретятся не раньше полуфинала.</li>
<li>5–8-й номера попадают в разные восьмые части сетки и встретятся с сильнейшими не раньше четвертьфинала.</li>
<li>Если участников не степень двойки (6, 12, 20…), часть участников проходит первый круг без игры. Проход без игры первыми получают сеяные, начиная с 1-го номера.</li>`;
const roundSeeding='Каждый играет с каждым, поэтому посев не меняет соперников. Он определяет порядок встреч: 1-й и 2-й номера встречаются в последнем туре. Если у участников равны очки и все критерии, выше сеяный с меньшим номером.';
const seedHelpByFormat={
  single:['Олимпийская система',html`<ul class="helpList dots">${knockSeeding}</ul>`,'в сетке'],
  double:['Система с «подвалом»',html`<ul class="helpList dots">${knockSeeding}<li>Посев действует на верхнюю сетку. В нижнюю сетку («подвал») участники попадают по ходу турнира после поражения, и пары там составляются в порядке окончания матчей, без учёта посева.</li></ul>`,'в верхней сетке'],
  groups:['Групповая + плей-офф',html`<p>Сеяные распределяются по группам «змейкой»: 1-й номер — в группу A, 2-й — в B и так далее до последней группы, затем обратно. Например, при четырёх группах и восьми сеяных: A — 1 и 8, B — 2 и 7, C — 3 и 6, D — 4 и 5. Так сильнейшие оказываются в разных группах, а силы групп выравниваются.</p>
<p>В плей-офф участники выходят по местам в группах: посев на сетку плей-офф не влияет.</p>`,'в группах'],
  round:['Круговая система',html`<p>${roundSeeding}</p>`,'в расписании'],
  roundFinal:['Круговая с финалом',html`<p>${roundSeeding}</p><p>В финале встречаются два лучших участника кругового турнира, посев на эту пару не влияет.</p>`,'в расписании'],
};
actions.seedHelp=button=>{
  const format=button.dataset.format in seedHelpByFormat?button.dataset.format:'single',[title,body,where]=seedHelpByFormat[format];
  Help.open('Учёт посева',html`<p>Посев разводит сильнейших участников, чтобы они не встретились друг с другом в начале турнира. Сеяными можно назначить 2, 4 или 8 участников, но не больше половины всех участников.</p>
<h3 class="dialogSub">Кто сеяный</h3>
<p>Сеяных выбирает организатор при вводе участников. Сначала сеяные — первые участники списка по порядку: 1-й номер посева — сильнейший, 2-й — следующий по силе и так далее. Чтобы назначить посев другому участнику, выберите номер в списке справа от его имени. Участник, у которого был этот номер, получит прежний номер выбранного, а если выбранный не был сеяным, останется без посева. Номера посева видит только организатор.</p>
<h3 class="dialogSub">${title}</h3>
${body}
<h3 class="dialogSub">Остальные участники</h3>
<p>Места ${where}, оставшиеся после сеяных, распределяются жеребьёвкой случайным образом. Число сеяных можно изменить при новой жеребьёвке, пока не сыгран первый матч.</p>`);
};
changes.dateStart=input=>{
  const end=input.form.elements.dateEnd;end.min=input.value;
  if(input.value&&(!end.value||end.value<input.value))end.value=input.value;
};
const drawSwitch=(on,locked)=>html`<label class="switch"><input type="checkbox" name="allowDraw" role="switch"${on?raw(' checked'):''}${locked?raw(' disabled'):''}><span class="switchTrack" aria-hidden="true"></span><span>Возможность ничьей</span></label>`;
function readDetails(form){
  const d=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,String(v).trim()]));
  if(!d.sport||!d.name)throw Error('Заполните все поля.');
  const points={win:Number(d.win),draw:Number(d.draw),loss:Number(d.loss)};
  if(!Object.values(points).every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=10))throw Error('Введите целое число очков от 0 до 10 за каждый результат.');
  if(new Set(Object.values(points)).size<3)throw Error('Очки за победу, ничью и поражение должны различаться.');
  if(!d.date!==!d.dateEnd)throw Error('Укажите обе даты — начала и окончания турнира — или оставьте обе пустыми.');
  if(d.dateEnd<d.date)throw Error('Дата окончания не может быть раньше даты начала.');
  return {sport:d.sport,name:d.name,date:d.date,dateEnd:d.dateEnd,referee:d.referee,points,allowDraw:form.elements.allowDraw.checked};
}
/** Names must be filled in and differ, or the tables could not tell the participants apart. */
function checkNames(names){
  if(names.some(n=>!n))throw Error('Заполните имя каждого участника.');
  const seen=new Set();
  for(const n of names){
    const key=n.toLocaleLowerCase('ru').replace(/\s+/g,' ');
    if(seen.has(key))throw Error('Имя «'+n+'» встречается дважды. Добавьте уточнение, например город или номер.');
    seen.add(key);
  }
}

const STEPS=3;
const formatChip=k=>html`<p class="formatChip"><span>Формат</span><b>${E.labels[k]}</b></p>`;
function stepDetails(){
  collect=null;
  const double=draft.format==='double';
  Dialog.open({step:[1,STEPS],title:'Новый турнир',body:html`${formatChip(draft.format)}<form data-form="details">${detailFields(draft.meta,true,draft.format)}${drawSwitch(draft.meta.allowDraw,false)}${double?finalResetChoice(draft.meta.finalReset===true):''}${errBox}<div class="actions"><button class="primary">Перейти к вводу участников</button></div></form>`});
  const form=$('[data-form="details"]');
  collect=()=>{if(double)draft.meta.finalReset=readFinalReset(form);};
}
forms.details=form=>{
  try{
    const d=readDetails(form),count=Number(form.elements.count.value),seeds=Number(form.elements.seeds.value);
    const max=E.maxPlayers[draft.format];
    if(!Number.isSafeInteger(count)||count<2||count>max)throw Error(count>max&&max<512?'В формате «'+E.labels[draft.format]+'» может быть до '+max+' участников.':'Укажите целое число участников от 2 до '+max+'.');
    if(2*seeds>count)throw Error('Сеяных может быть не больше половины участников: для '+plural(seeds,'сеяного','сеяных','сеяных')+' нужно от '+2*seeds+' участников.');
    draft.meta={...draft.meta,...d,count,seeds};collect?.();stepPlayers();
  }catch(e){Dialog.error(e.message);}
};

// For double elimination: the question about the extra final.
// on: true only when the extra final is chosen; a new tournament starts with «Нет».
const finalResetChoice=on=>html`<fieldset class="group finalReset"><legend>Дополнительный финал</legend>
<p class="fieldQuestion">Проводить дополнительный финал, если первый финал выиграл участник из нижней сетки?</p><div class="choices">${
  [[false,'Нет, первый финал решающий'],[true,'Да, провести дополнительный финал']]
  .map(([value,title])=>html`<label><input type="radio" name="finalReset" value="${value}"${(on===true)===value?raw(' checked'):''}><span><b>${title}</b></span></label>`)}</div></fieldset>`;
const readFinalReset=form=>new FormData(form).get('finalReset')==='true';

// seedAt: the rows of seeds 1, 2… With seeds each row gets a list to give or change its seed number.
const rosterInputs=(names,count,seedAt=[])=>html`<div class="roster">${Array.from({length:count},(_,i)=>{const seed=seedAt.indexOf(i)+1;
  return html`<div class="rosterRow${seed?' seeded':''}"><label><span>${String(i+1).padStart(2,'0')}</span><input required maxlength="150" aria-label="Участник ${i+1}" placeholder="Участник ${i+1}" value="${names[i]??''}"></label>${
    seedAt.length?html`<select class="seedPick" data-change="seedPick" data-row="${i}" aria-label="Посев участника ${i+1}"><option value="0">—</option>${seedAt.map((_,j)=>html`<option value="${j+1}"${j+1===seed?raw(' selected'):''}>Посев ${j+1}</option>`)}</select>`:''}</div>`;})}</div>`;
const rosterValues=form=>$$('.roster input',form).map(input=>input.value.trim());
// The rows of the seeds in the draft: the first rows of the list until the organizer picks others.
function seedRows(){
  const k=draft.meta.seeds||0,at=draft.seedAt;
  if(!at||at.length!==k||at.some(r=>r!==null&&r>=draft.meta.count))draft.seedAt=Array.from({length:k},(_,i)=>i);
  return draft.seedAt;
}
// A seed number given to a row leaves the row that had it; that row takes the number the first one had.
changes.seedPick=select=>{
  const at=draft.seedAt,row=Number(select.dataset.row),seed=Number(select.value),had=at.indexOf(row);
  if(had>=0)at[had]=null;
  if(seed){const other=at[seed-1];at[seed-1]=row;if(had>=0&&other!==null&&other!==row)at[had]=other;}
  for(const pick of $$('.seedPick',select.form)){
    const n=at.indexOf(Number(pick.dataset.row))+1;pick.value=n;pick.closest('.rosterRow').classList.toggle('seeded',n>0);
  }
};
// The engine takes the seeds as the first participants, in the order of their numbers.
function seededPlayers(){
  const at=draft.seedAt??[],seeded=new Set(at);
  return [...at.map(r=>draft.players[r]),...draft.players.filter((_,i)=>!seeded.has(i))];
}
function stepPlayers(status=''){
  Dialog.open({step:[2,STEPS],title:'Участники турнира',body:html`<p class="small">Введите имена спортсменов или названия команд.</p>
<label class="secondary filepick">${icon('upload')}Загрузить список участников<input type="file" data-change="importPlayers" aria-label="Загрузить список участников" accept=".txt,.csv,text/plain,text/csv"></label>
<p class="small">TXT — одно имя в строке. CSV — через «;» или «,»</p><div role="status" class="importStatus">${status}</div>
${draft.meta.seeds?html`<p class="small note">Учёт посева: ${plural(draft.meta.seeds,'сеяный','сеяных','сеяных')}, 1-й номер — сильнейший. Сначала это первые участники списка. Чтобы назначить посев другому участнику, выберите номер справа от его имени. Номера посева видите только вы.</p>`:''}
<form data-form="players">${rosterInputs(draft.players,draft.meta.count,seedRows())}${errBox}<div class="actions">${backButton(1)}<button class="primary">Завершить ввод</button></div></form>`});
  const form=$('[data-form="players"]');
  collect=()=>{draft.players=rosterValues(form);};
}
changes.importPlayers=async input=>{
  const file=input.files[0];if(!file)return;
  try{
    if(!/\.(csv|txt)$/i.test(file.name))throw Error('Выберите файл TXT или CSV.');
    const names=ArenaImport.parse(ArenaImport.decode(await file.arrayBuffer()),/\.csv$/i.test(file.name));
    if(!input.isConnected)return;
    if(!names.length)throw Error('Список участников пуст.');
    if(names.some(n=>n.length>150))throw Error('Имя участника должно содержать до 150 символов.');
    const max=E.maxPlayers[draft.format];
    if(names.length>max)throw Error('В списке '+names.length+' имён, а в формате «'+E.labels[draft.format]+'» может быть до '+max+' участников.');
    const n=draft.meta.count;collect();
    names.forEach((v,i)=>{draft.players[i]=v;});
    draft.meta.count=Math.max(n,names.length);
    stepPlayers('Загружено имён: '+names.length+' из файла '+file.name+(names.length<n?'. Проверьте оставшиеся строки.':''));
  }catch(e){Dialog.error(e.message);input.value='';}
};
forms.players=form=>{
  collect();
  try{
    draft.players=draft.players.slice(0,draft.meta.count);checkNames(draft.players);
    const free=seedRows().indexOf(null);
    if(free>=0)throw Error('Назначьте посев '+(free+1)+': выберите этот номер справа от имени участника.');
    stepPriority();
  }catch(e){Dialog.error(e.message);}
};

// Order of the criteria that place participants level on points. Rows are dragged with a mouse,
// or by the handle with a finger so that the list still scrolls; the arrows do the same from the keyboard.
const priorityIntro=html`<p class="small">Места в таблице определяют набранные очки. При равенстве очков критерии применяются по порядку сверху вниз. Перетащите строку, чтобы изменить порядок.</p>`;
const priorityOutro=html`<p class="small">Если равны все критерии, выше тот, кто раньше в жеребьёвке.</p>`;
function priorityList(order){
  return html`<ol class="priority" id="priority">${order.map(key=>{const [name,hint]=E.tiebreakLabels[key];
    return html`<li data-key="${key}"><span class="grip" aria-hidden="true">${icon('grip')}</span><span class="prioNo"></span><span class="prioText"><b>${name}</b><small>${hint}</small></span><span class="prioMove"><button type="button" data-move="-1" aria-label="Поднять выше: ${name}">${icon('up')}</button><button type="button" data-move="1" aria-label="Опустить ниже: ${name}">${icon('down')}</button></span></li>`;})}</ol>`;
}
const priorityOrder=()=>$$('#priority li').map(li=>li.dataset.key);
function prioritySort(list){
  const rows=()=>[...list.children];
  const renumber=()=>rows().forEach((li,i,all)=>{li.querySelector('.prioNo').textContent=i+1;li.querySelector('[data-move="-1"]').disabled=i===0;li.querySelector('[data-move="1"]').disabled=i===all.length-1;});
  renumber();
  list.addEventListener('click',ev=>{
    const button=ev.target.closest('[data-move]');if(!button)return;
    const li=button.closest('li');
    if(button.dataset.move==='-1')li.previousElementSibling?.before(li);else li.nextElementSibling?.after(li);
    renumber();(button.disabled?li.querySelector('[data-move]:not(:disabled)'):button).focus();
  });
  list.addEventListener('pointerdown',ev=>{
    const li=ev.target.closest('li');
    if(!li||ev.target.closest('button')||ev.button>0||(ev.pointerType!=='mouse'&&!ev.target.closest('.grip')))return;
    ev.preventDefault();li.setPointerCapture(ev.pointerId);
    let start=ev.clientY,shift=0;
    const top=()=>li.getBoundingClientRect().top-shift;
    li.classList.add('dragging');
    const move=e=>{
      shift=e.clientY-start;li.style.transform='translateY('+shift+'px)';
      const next=rows().filter(x=>x!==li).find(x=>{const r=x.getBoundingClientRect();return e.clientY<r.top+r.height/2;})??null;
      if(next===li.nextElementSibling||(!next&&li===list.lastElementChild))return;
      // The row moves in the list; the offset is corrected so it stays under the pointer.
      const before=top();list.insertBefore(li,next);start+=top()-before;
      shift=e.clientY-start;li.style.transform='translateY('+shift+'px)';renumber();
    };
    const end=()=>{li.removeEventListener('pointermove',move);li.removeEventListener('pointerup',end);li.removeEventListener('pointercancel',end);
      li.classList.remove('dragging');li.style.transform='';renumber();};
    li.addEventListener('pointermove',move);li.addEventListener('pointerup',end);li.addEventListener('pointercancel',end);
  });
}
function drawNote(format,seeds){
  if(!seeds)return 'После нажатия «Провести жеребьёвку» участники будут распределены случайным образом.';
  return E.knockFormat(format)?'Жеребьёвка разведёт сеяных по сетке: 1-й и 2-й номера могут встретиться только в финале, проход без игры первыми получают сеяные. Остальные участники распределяются случайным образом.'
    :format==='groups'?'Жеребьёвка распределит сеяных по разным группам «змейкой», остальных — случайным образом.'
    :'Сеяные 1-й и 2-й номера встретятся в последнем туре, а при равенстве всех критериев выше сеяный с меньшим номером. Остальные участники распределяются случайным образом.';
}
function stepPriority(){
  Dialog.open({step:[3,STEPS],title:'Определение мест',body:html`<form data-form="tiebreak">${priorityIntro}${E.knockFormat(draft.format)?html`<p class="small note">В этом формате места определяет сетка. Критерии влияют только на порядок строк в таблице статистики участников.</p>`:''}
${priorityList(draft.meta.tiebreak??E.defaultTiebreak)}${priorityOutro}<p class="small">Порядок можно изменить позже в настройках турнира. ${drawNote(draft.format,draft.meta.seeds)}</p>${errBox}
<div class="actions">${backButton(2)}<button class="primary">Провести жеребьёвку</button></div></form>`});
  prioritySort($('#priority'));
  collect=()=>{draft.meta.tiebreak=priorityOrder();};
}
forms.tiebreak=(form,button)=>{collect();run(button,async()=>{
  const doc=E.create(draft.meta,seededPlayers(),draft.format);
  Store.checkSize(doc);
  const {key,...info}=await Store.create(doc);
  if(key)freshKey={id:info.id,key};
  active=withState({...info,doc});Store.remember(active);draft=null;
  Dialog.close();tab='table';location.hash='t/'+info.id;
});};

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
async function route(){
  const token=++routeToken;let hash=location.hash.slice(1);
  // An organizer link carries its key after «#», so the key never reaches the server or its logs.
  // It leaves the address bar at once and is exchanged for an HTTP-only session cookie below.
  const access=/^t\/([\da-f-]{36})\/access\/([\w-]{1,100})$/i.exec(hash);
  if(access){hash='t/'+access[1];history.replaceState(null,'',location.pathname+location.search+'#'+hash);}
  Live.stop();TV.stop();
  if(!freshKey)Dialog.close();
  $('#notice').hidden=true;
  const home=!hash||hash==='home',match=/^(t|tv|grid|protocol)\/([\da-f-]{36})$/i.exec(hash);
  const adminPage=/^admin(\/|$)/.test(hash);
  view=match?{t:'board',tv:'tv',grid:'grid',protocol:'protocol'}[match[1].toLowerCase()]:'board';
  const body=document.body,screen=view==='tv'||view==='grid';
  body.classList.remove('tournament');body.classList.toggle('home',home);body.classList.toggle('tv',screen);body.classList.toggle('adminPage',adminPage);body.classList.toggle('protocolPage',view==='protocol');
  ArenaTheme.apply(screen);showTheme();
  $('#home').hidden=!home;$('#secondary').hidden=home;
  $('#myNav').toggleAttribute('aria-current',hash==='mine');
  window.scrollTo(0,0);
  if(home){active=null;return;}
  if(adminPage){active=null;Admin.route(hash,token);return;}
  if(!match){active=null;mine();return;}
  const id=match[2].toLowerCase(),root=$('#secondary');
  root.innerHTML=html`<p class="${screen?'tvLoading':'loading'}">Загружаем турнир…</p>`;
  let accessError='';
  if(access&&!localMode){try{await Store.signIn(id,access[2]);}catch(e){accessError=e.message;}}
  try{
    const t=await Store.load(id);if(token!==routeToken)return;
    active=withState(t);Store.remember(active);tab='table';render();Live.start(id);
    if(accessError)notify(accessError);else if(access)notify('Вы вошли как организатор. Код убран из адресной строки.');
    else if(pendingNotice)notify(pendingNotice);
    pendingNotice='';
    if(freshKey?.id===id&&view==='board'){const key=freshKey.key;freshKey=null;createdDialog(key);}
  }catch(e){
    if(token!==routeToken)return;
    document.body.classList.remove('tv');
    root.innerHTML=html`<div class="panel empty">${icon('cup')}<h2>Не удалось открыть турнир</h2><p>${e.status===404?'Турнира нет на сервере: возможно, он удалён. Проверьте ссылку.':e.message}</p><div class="toolRow">${e.status===404?'':html`<button class="secondary" data-act="route">Повторить</button>`}<a class="primary" href="#home">На главную</a></div></div>`;
  }
}
actions.route=()=>route();
window.addEventListener('hashchange',route);
function render(){
  const root=$('#secondary');
  if(view==='tv')TV.numbers(root,active);else if(view==='grid')TV.grid(root,active);else if(view==='protocol')protocolPage();else dashboard();
}

// ─── «Мои турниры» ─────────────────────────────────────────────────────────────────────────
function summary(r){
  if(!r.doc)return r;
  const {doc}=r;let done=!!doc.finished;
  if(!done)try{done=E.derive(doc).champion!==null;}catch{}
  return {...r,name:doc.name,sport:doc.sport,date:doc.date,dateEnd:doc.dateEnd,format:doc.format,done};
}
function mine(){
  // Last opened first.
  const rows=Object.values(Store.list()).sort((x,y)=>(y.seen??0)-(x.seen??0)).map(summary);
  const item=r=>html`<div class="item"><a href="#t/${r.id}"><strong>${r.name}</strong><span class="facts"><span>${r.sport}</span>${r.date?html`<span>${periodLabel(r.date,r.dateEnd)}</span>`:''}<span>${E.labels[r.format]}</span>${
      !localMode&&r.role==='organizer'?html`<span class="mineRole">${icon('key')}Вы организатор</span>`:''}</span></a><span class="badge${r.done||r.archived?'':' live'}">${r.archived?'В архиве':r.done?'Завершён':'Идёт турнир'}</span><button class="square" data-act="forget" data-id="${r.id}" aria-label="${(localMode?'Удалить турнир ':'Убрать из списка ')+r.name}" title="${localMode?'Удалить турнир':'Убрать из списка'}">${icon('x')}</button></div>`;
  const list=items=>html`<div class="list">${items.map(item)}</div>`;
  const current=rows.filter(r=>!r.archived),archived=rows.filter(r=>r.archived);
  const legacy=localMode?Store.legacy():null,legacyCount=legacy?Object.keys(legacy).length:0;
  const legacyNote=legacyCount?html`<div class="stateNote legacy">${icon('archive')}<div><strong>Турниры прежней версии Арены: ${legacyCount}</strong><span>Новая версия хранит турниры иначе и открыть их не может. Сохраните их файлом, если они нужны, или удалите.</span><div class="toolRow">${tool('legacySave','download','Сохранить файлом')}${tool('legacyDrop','x','Удалить')}</div></div></div>`:'';
  const backup=localMode?html`<section class="settingBlock backup"><h2 class="listHeading">${icon('download')}Резервная копия</h2><p class="small">Турниры хранятся только в этом браузере. Сохраните копию в файл, чтобы перенести турниры на другой компьютер или не потерять их при очистке браузера.</p><div class="toolRow"><button class="tool" data-act="exportAll"${rows.length?'':raw(' disabled')}>${icon('download')}Сохранить копию</button><label class="tool filepick">${icon('upload')}Загрузить копию<input type="file" accept=".json,application/json" data-change="importAll" aria-label="Загрузить копию турниров"></label></div></section>`:'';
  $('#secondary').innerHTML=html`<div class="topTools"><h1 class="pageTitle">Мои турниры</h1><a class="primary" href="#home">${icon('plus')}Создать турнир</a></div>${legacyNote}${
    rows.length?html`${current.length?list(current):html`<p class="small">Активных турниров нет.</p>`}${archived.length?html`<h2 class="listHeading">${icon('archive')}Архив</h2>${list(archived)}`:''}`
    :html`<div class="panel empty">${icon('cup')}<h2>Здесь появятся ваши турниры</h2><p>Выберите формат на главной странице и создайте первый турнир, чтобы провести жеребьёвку и записать результаты матчей.</p></div>`}${backup}`;
}
actions.forget=button=>{
  const r=Store.list()[button.dataset.id];if(!r)return;
  const {name}=summary(r);
  Dialog.open({label:'Мои турниры',title:localMode?'Удалить турнир?':'Убрать из списка?',body:html`<p>${localMode
    ?html`Турнир «${name}» будет удалён из этого браузера вместе со всеми результатами. Отменить удаление нельзя.`
    :html`Турнир «${name}» исчезнет только из списка на этом устройстве. Он останется на сервере и откроется снова по своей ссылке.${r.role==='organizer'?' Права организатора на этом устройстве сохранятся.':''}`}</p>
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary danger" data-act="forgetGo" data-id="${r.id}">${localMode?'Удалить турнир':'Убрать из списка'}</button></div>`});
};
actions.forgetGo=button=>{Store.forget(button.dataset.id);Dialog.close();mine();notify(localMode?'Турнир удалён':'Турнир убран из списка');};
actions.closeDialog=()=>Dialog.close();
const saveJSON=(data,name)=>download(new Blob([JSON.stringify(data,null,1)],{type:'application/json'}),name+' '+new Date().toLocaleDateString('ru-RU')+'.json');
actions.exportAll=()=>saveJSON({arena:E.VERSION,saved:new Date().toISOString(),tournaments:Store.list()},'Арена — турниры');
actions.legacySave=()=>saveJSON({arena:1,saved:new Date().toISOString(),tournaments:Store.legacy()},'Арена — турниры прежней версии');
actions.legacyDrop=()=>Dialog.open({label:'Мои турниры',title:'Удалить турниры прежней версии?',body:html`<p>Они будут удалены из этого браузера. Если они могут понадобиться, сначала сохраните их файлом.</p><div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary danger" data-act="legacyDropGo">Удалить</button></div>`});
actions.legacyDropGo=()=>{Store.dropLegacy();Dialog.close();mine();notify('Турниры прежней версии удалены');};
function looksLikeTournament(t){
  const d=t?.doc;
  if(!TOURNAMENT_ID.test(t?.id)||!Number.isSafeInteger(t.version)||d?.v!==E.VERSION||typeof d.name!=='string'||!Object.hasOwn(E.labels,d.format)||
    !Array.isArray(d.players)||!Array.isArray(d.seed)||!d.results||typeof d.results!=='object'||!Array.isArray(d.tiebreak)||!d.tiebreak.every(k=>Object.hasOwn(E.tiebreakLabels,k)))return false;
  try{E.derive(d);return true;}catch{return false;}
}
changes.importAll=async input=>{
  const file=input.files[0];input.value='';if(!file)return;
  try{
    const data=JSON.parse(await file.text());
    if(data?.arena===1)throw Error('Это копия прежней версии Арены, новая версия её не открывает.');
    const found=Object.values(data?.tournaments??{}).filter(looksLikeTournament);
    if(!found.length)throw Error('В файле нет турниров Арены.');
    const entries=Store.list();let added=0,kept=0;
    // A tournament already here is replaced only by a newer version of itself.
    for(const t of found){if(entries[t.id]&&entries[t.id].version>=t.version){kept++;continue;}entries[t.id]={id:t.id,version:t.version,archived:!!t.archived,doc:t.doc,seen:t.seen??Date.now()};added++;}
    try{Store.write(entries);}catch{throw Error('Браузер не смог сохранить турниры. Проверьте место для локального хранения.');}
    mine();notify('Загружено турниров: '+added+(kept?', уже были здесь: '+kept:''));
  }catch(e){notify(e instanceof SyntaxError?'Файл повреждён или это не копия Арены.':e.message);}
};

// ─── The tournament page ───────────────────────────────────────────────────────────────────
const tool=(act,ic,text)=>html`<button class="tool" data-act="${act}">${icon(ic)}${text}</button>`;
// The organizer's tools, folded into one line until opened; viewers see none of it.
let manageOpen=false;
document.addEventListener('toggle',ev=>{if(ev.target.id==='manage')manageOpen=ev.target.open;},true);
function roleBar(s){
  if(!isOrganizer())return '';
  const tools=active.archived?tool('unarchive','archive','Вернуть из архива')
    :s.finished?html`${tool('reopen','flag','Возобновить турнир')}${tool('archive','archive','Перенести в архив')}`
    :html`${tool('settings','sliders','Настройки')}${tool('finish','flag','Завершить турнир')}`;
  return html`<details class="roleBar organizer" id="manage"${manageOpen?raw(' open'):''}><summary><span class="roleTag">${icon('key')}Управление турниром</span><span class="chevron">${icon('down')}</span></summary><div class="toolRow">${tools}${localMode?'':tool('access','key','Доступ организатора')}</div></details>`;
}
const stateNote=(ic,title,text)=>html`<div class="stateNote">${icon(ic)}<div><strong>${title}</strong><span>${text}</span></div></div>`;
const TABS={table:'Турнирная таблица',matches:'Расписание',roster:'Участники'};
// The page keeps its usual width and grows, up to the window, when the bracket or a table of
// meetings is wider, so that it shows whole without scrolling sideways.
function fitPage(){
  const root=$('#secondary');
  root.style.removeProperty('--fit');
  if(!document.body.classList.contains('tournament'))return;
  const need=Math.max(0,...$$('.bracket,.tablescroll',root).map(el=>el.scrollWidth-el.clientWidth));
  if(need>0)root.style.setProperty('--fit',Math.ceil(root.offsetWidth+need+4)+'px');
}
let fitFrame=0,shownTab='';
const SCROLLERS='.bracket,.tablescroll';
window.addEventListener('resize',()=>{cancelAnimationFrame(fitFrame);fitFrame=requestAnimationFrame(fitPage);});
function dashboard(){
  // A copy for the page, so only this page (and only the organizer) shows the seed numbers.
  const s={...active.state,showSeeds:isOrganizer()},editable=canEdit();
  const played=s.matches.reduce((n,m)=>n+Number(!!m.score)+(m.draws?.length??0),0);
  document.body.classList.add('tournament');
  // A new score re-draws the page; a bracket or table scrolled sideways stays where the reader left it.
  const again=shownTab===active.id+'/'+tab;shownTab=active.id+'/'+tab;
  const scrolled=again?$$(SCROLLERS,$('#secondary')).map(el=>[el.scrollLeft,el.scrollTop]):[];
  const status=active.archived?stateNote('archive','Турнир в архиве','Результаты закрыты для изменений.'+(isOrganizer()?' Верните турнир из архива, чтобы продолжить.':''))
    :s.finished?stateNote('flag','Турнир завершён','Организатор закрыл результаты для изменений.'):'';
  const champion=s.champion===null?'':html`<button class="resultBanner" data-act="podium"><span class="resultText"><span>Победитель турнира</span><strong class="hy">${s.players[s.champion]}</strong></span><span class="resultSide">${icon('cup')}<b>Пьедестал</b></span></button>`;
  $('#secondary').innerHTML=html`<section class="scoreHeader"><div class="scoreTop"><span class="eventType"><span>${s.sport}</span><span>${E.labels[s.format]}</span></span></div>
<h1>${s.name}</h1><dl class="eventFacts">${s.date?html`<div><dt>${periodTitle(s.date,s.dateEnd)}</dt><dd>${periodLabel(s.date,s.dateEnd)}</dd></div>`:''}${s.referee?html`<div><dt>Главный судья</dt><dd>${s.referee}</dd></div>`:''}<div><dt>Участники</dt><dd>${s.players.length}</dd></div><div><dt>Сыграно матчей</dt><dd>${played}</dd></div></dl>
<div class="headTools"><a class="shareBtn" href="#tv/${active.id}">${icon('tv')}Табло текст</a><a class="shareBtn" href="#grid/${active.id}">${icon('grid')}Табло сетка</a>${localMode?'':html`<button class="shareBtn" data-act="share">${icon('qr')}Ссылки</button>`}<a class="shareBtn" href="#protocol/${active.id}">${icon('download')}Экспорт</a></div></section>
${roleBar(s)}${status}${champion}
<div class="tabs">${Object.entries(TABS).map(([k,text])=>html`<button aria-pressed="${tab===k}" data-act="tab" data-tab="${k}">${text}</button>`)}</div><div id="tabBody"></div>`;
  const body=$('#tabBody');
  $('#secondary').style.removeProperty('--fit');
  if(tab==='table'){Board.render(body,s,editable,fitPage);fitPage();}
  else if(tab==='roster')body.innerHTML=html`${editable?html`<div class="tabTools">${tool('rename','edit','Изменить имена')}</div>`:''}<div class="panel"><ol class="rosterList">${s.players.map((_,id)=>html`<li>${Board.who(s,id)}</li>`)}</ol></div>`;
  else{
    const byLabel=new Map();
    for(const m of s.matches)(byLabel.get(m.label)??byLabel.set(m.label,[]).get(m.label)).push(m);
    body.innerHTML=html`${[...byLabel].map(([label,ms])=>html`<section class="panel"><h3>${label}</h3>${ms.map(m=>matchRow(s,m,editable))}</section>`)}`;
  }
  Hyphen.run($('#secondary'));
  $$(SCROLLERS,body).forEach((el,i)=>{if(scrolled[i])[el.scrollLeft,el.scrollTop]=scrolled[i];});
}
actions.tab=button=>{tab=button.dataset.tab;dashboard();};
// ─── Protocol: the printable record of the tournament, and its Excel and CSV files ──────────
const MATCH_COLUMNS=['№','Участник 1','Счёт','Участник 2','Результат','Площадка','Судья'];
function protocolData(s){
  const name=id=>s.players[id];
  const played=s.matches.reduce((n,m)=>n+Number(!!m.score)+(m.draws?.length??0),0);
  const status=active.archived?'В архиве':s.finished?'Завершён':s.champion!==null?'Победитель определён':'Идёт';
  const facts=[['Вид спорта',s.sport],['Формат',E.labels[s.format]],...(s.date?[[periodTitle(s.date,s.dateEnd),periodLabel(s.date,s.dateEnd)]]:[]),['Главный судья',s.referee||'—'],
    ['Участников',s.players.length],['Сыграно матчей',played],['Очки: победа / ничья / поражение',s.points.win+' / '+s.points.draw+' / '+s.points.loss],['Статус',status]];
  // Places: everyone in the formats with tables, the podium in the knock-out ones.
  const map=E.places(s),places=[];
  if(map)[...map].sort((a,b)=>a[1]-b[1]).forEach(([id,place])=>places.push([place,name(id)]));
  else E.podium(s).forEach((ids,i)=>ids.forEach(id=>places.push([i+1,name(id)])));
  const tables=(s.format==='groups'?Object.keys(s.groups):[null]).map(g=>{const st=Board.standings(s,g);return {title:st.title,rows:st.rows.map(r=>Board.cells(s,r))};});
  const stages=new Map();
  for(const m of s.matches)(stages.get(m.label)??stages.set(m.label,[]).get(m.label)).push(m);
  const result=m=>m.score?(m.winner===null?'Ничья':'Победа: '+name(m.winner)+(m.score[0]===m.score[1]?' (тай-брейк)':'')):Board.isLive(m)?'Идёт':'Не сыгран';
  const matches=[...stages].map(([label,ms])=>({label,rows:ms.map((m,i)=>[i+1,name(m.a),m.score?m.score.join(' : '):Board.isLive(m)?m.live.join(' : '):'—',name(m.b),
    result(m)+(m.draws?.length?'; переигровка после '+m.draws.map(d=>d.join(' : ')).join(', '):''),m.court||'',m.referee||''])}));
  return {facts,places,tables,matches};
}
// num: the columns of numbers and scores, centred.
const protocolTable=(head,rows,num=[0])=>{
  const cls=i=>num.includes(i)?raw(' class="num"'):'';
  return html`<table class="protocolTable"><thead><tr>${head.map((h,i)=>html`<th${cls(i)}>${h}</th>`)}</tr></thead><tbody>${rows.map(r=>html`<tr>${r.map((v,i)=>html`<td${cls(i)}>${v}</td>`)}</tr>`)}</tbody></table>`;
};
function protocolPage(){
  const s=active.state,d=protocolData(s),blank='\u00a0'.repeat(28);
  $('#secondary').innerHTML=html`<div class="protocolTools"><a class="tool" href="#t/${active.id}">← К турниру</a><span class="toolRow"><button class="primary" data-act="protocolPrint">${icon('print')}Печать</button><button class="tool" data-act="protocolXlsx">${icon('download')}Excel</button><button class="tool" data-act="protocolCsv">${icon('download')}CSV</button></span></div>
<article class="protocol"><p class="protocolKicker">Протокол соревнования</p><h1>${s.name}</h1>
<dl class="protocolFacts">${d.facts.map(([k,v])=>html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
<section><h2>Итоговые места</h2>${d.places.length?protocolTable(['Место','Участник'],d.places):html`<p class="small">Победитель ещё не определён.</p>`}</section>
${d.tables.map(tb=>html`<section><h2>${tb.title}</h2>${protocolTable(Board.columns,tb.rows,[0,2,3,4,5,6,7])}</section>`)}
<section><h2>Матчи</h2>${d.matches.length?d.matches.map(st=>html`<h3>${st.label}</h3>${protocolTable(MATCH_COLUMNS,st.rows,[0,2])}`):html`<p class="small">Матчей пока нет.</p>`}</section>
<footer class="signatures"><p><span>Главный судья</span><i></i><span>/ ${s.referee||blank} /</span></p><p><span>Главный секретарь</span><i></i><span>/ ${blank} /</span></p>
<p class="small">Протокол сформирован ${new Date().toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}.</p></footer></article>`;
}
function protocolSheets(){
  const s=active.state,d=protocolData(s),table=rows=>rows.map(r=>({...r,border:true}));
  const summary={name:'Протокол',widths:[34,40],center:[0],rows:[{cells:[s.name],style:'title'},{cells:['Протокол соревнования']},{cells:[]},
    ...d.facts.map(([k,v])=>({cells:[k,v]})),{cells:[]},{cells:['Итоговые места'],style:'bold'},
    ...(d.places.length?table([{cells:['Место','Участник'],style:'head'},...d.places.map(r=>({cells:r}))]):[{cells:['Победитель ещё не определён']}])]};
  const tables=d.tables.map(tb=>({name:tb.title,widths:[8,34,8,9,8,11,9,8],center:[0,2,3,4,5,6,7],rows:table([{cells:Board.columns,style:'head'},...tb.rows.map(r=>({cells:r}))])}));
  const matches={name:'Матчи',widths:[26,5,30,9,30,36,11,24],center:[1,3],rows:table([{cells:['Этап',...MATCH_COLUMNS],style:'head'},...d.matches.flatMap(st=>st.rows.map(r=>({cells:[st.label,...r]})))])};
  return [summary,...tables,matches];
}
actions.protocolPrint=()=>window.print();
actions.protocolXlsx=()=>download(ArenaExport.xlsx(protocolSheets()),active.doc.name+' — протокол.xlsx');
actions.protocolCsv=()=>download(ArenaExport.csv(protocolSheets()),active.doc.name+' — протокол.csv');
function matchStatus(s,m){
  if(m.score)return m.winner===null?'Ничья':m.score[0]===m.score[1]?'Тай-брейк: '+s.players[m.winner]:'Завершён';
  return Board.isLive(m)?html`<span class="liveTag">Идёт</span>`:m.draws?.length?'Переигровка':'Ожидается';
}
function matchRow(s,m,editable){
  const live=Board.isLive(m),shown=m.score??(live?m.live:null),status=matchStatus(s,m);
  const meta=[editable&&status,m.court&&'Площадка '+m.court,m.referee&&'Судья: '+m.referee].filter(Boolean);
  const side=editable?html`<button data-act="match" data-key="${m.key}">${m.score?'Исправить':live?'Обновить счёт':'Ввести счёт'}</button>`:html`<small class="small">${status}</small>`;
  return html`<div class="match${live?' isLive':''}"><span class="hy">${Board.who(s,m.a)}</span><span class="score">${shown?shown.join(' : '):'—'}</span><span class="hy">${Board.who(s,m.b)}</span>${side}${meta.length?html`<small class="matchMeta">${meta.map((part,i)=>html`${i?' · ':''}${part}`)}</small>`:''}</div>`;
}

// ─── Podium ────────────────────────────────────────────────────────────────────────────────
function showPodium(s){
  const places=E.podium(s);if(!places.length)return;
  Dialog.open({label:'Турнир завершён',title:'Пьедестал почёта',variant:'awards',body:html`<p class="awardsEvent">${s.name}</p><ol class="medalList">${
    places.map((ids,i)=>html`<li class="medalRow medal${i+1}"><span class="medalNumber" aria-hidden="true">${i+1}</span><div><small class="vh">${i+1} место: </small><strong>${ids.map((id,k)=>html`${k?raw('<br>'):''}${s.players[id]}`)}</strong></div></li>`)}</ol><button class="primary awardsDone" data-act="podiumDone">К турнирной таблице</button>`});
}
actions.podium=()=>showPodium(active.state);
actions.podiumDone=()=>{Dialog.close();tab='table';dashboard();};

// ─── The match card: court and referee, start the match and keep its score, then the result ─
function readScore(value){
  if(typeof value!=='string'||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error('Введите целое число от 0.');
  return Number(value);
}
const scoreField=(player,name,value)=>html`<div class="scoreField"><label for="score-${name}">${player}</label><div class="scoreCounter"><button type="button" data-act="scoreStep" data-step="-1" aria-label="Уменьшить счёт: ${player}">−</button><input required id="score-${name}" name="${name}" type="text" value="${value??0}" inputmode="numeric" pattern="[0-9]+" placeholder="0" title="Целое число от 0" autocomplete="off"><button type="button" data-act="scoreStep" data-step="1" aria-label="Увеличить счёт: ${player}">+</button></div></div>`;
actions.match=button=>{
  if(!canEdit())return;
  const s=active.state,m=s.matches.find(x=>x.key===button.dataset.key);if(!m)return;
  const live=Board.isLive(m),shown=m.score??m.live;
  const referees=[...new Set([s.referee,...s.matches.map(x=>x.referee)].filter(Boolean))];
  // A participant plays one match at a time: while one of them is playing elsewhere, this match cannot start.
  const busy=!m.score&&!live?E.busy(s,m):null;
  // The result button comes first in the form, so Enter saves the result.
  const main=m.score?html`<button class="primary" name="action" value="final">Исправить результат</button>`
    :html`<button class="primary" name="action" value="final">${live?'Завершить матч':'Сохранить результат'}</button>${busy?'':html`<button class="secondary" name="action" value="live">${live?'Обновить счёт':'Начать матч'}</button>`}`;
  Dialog.open({label:m.label,title:'Матч',body:html`<p class="matchState">Статус: <b>${m.score?'Завершён':live?html`<span class="liveTag">Идёт</span>`:'Не начат'}</b></p>${
    busy?html`<p class="small note">Начать матч нельзя: «${s.players[busy.player]}» сейчас играет другой матч (${busy.match.label}${busy.match.court?', площадка '+busy.match.court:''}).</p>`:''}${
    m.draws?.length?html`<p class="small">Предыдущие ничьи: ${m.draws.map(d=>d.join(' : ')).join(', ')}. Введите счёт переигровки.</p>`:''}
<form data-form="score" data-key="${m.key}"><div class="columns">${field('Площадка','court','text',m.court,{attrs:'maxlength="30" placeholder="Например, 1" autocomplete="off"',required:false})}${field('Судья матча','referee','text',m.referee,{attrs:'maxlength="150" list="referees" placeholder="Имя и фамилия" autocomplete="off"',required:false})}</div>
<datalist id="referees">${referees.map(r=>html`<option value="${r}">`)}</datalist>
<div class="columns">${scoreField(s.players[m.a],'a',shown?.[0])}${scoreField(s.players[m.b],'b',shown?.[1])}</div>
<label class="field" id="tie" hidden>Исход при равном счёте<select name="tie"><option value="">Ничья и переигровка</option><option value="${m.a}">Победа в тай-брейке: ${s.players[m.a]}</option><option value="${m.b}">Победа в тай-брейке: ${s.players[m.b]}</option></select></label>${errBox}
<div class="actions matchActions">${main}</div>${m.score?'':html`<div class="minorActions"><button class="textBtn" name="action" value="plan" formnovalidate>Сохранить только площадку и судью</button>${live?html`<button class="textBtn" name="action" value="stop" formnovalidate>Матч не начался</button>`:''}</div>`}</form>`});
  const form=$('[data-form="score"]'),{a,b,tie}=form.elements;
  // With draws allowed, a level score in a match that needs a winner is a replay or a tie-break.
  const sync=()=>{$('#tie').hidden=!(s.allowDraw&&m.phase!=='league'&&a.value!==''&&b.value!==''&&Number(a.value)===Number(b.value));};
  for(const input of [a,b])input.addEventListener('input',()=>{
    const message=input.value&&(!/^\d+$/.test(input.value)||!Number.isSafeInteger(Number(input.value)))?'Введите целое число от 0.':'';
    input.setCustomValidity(message);Dialog.error(message);sync();
  });
  sync();if(m.winner!==null&&m.score?.[0]===m.score?.[1])tie.value=String(m.winner);
};
actions.scoreStep=button=>{
  const input=button.parentElement.querySelector('input'),value=Number(input.value);
  input.value=String(Math.min(Number.MAX_SAFE_INTEGER,Math.max(0,(Number.isSafeInteger(value)&&value>=0?value:0)+Number(button.dataset.step))));
  input.dispatchEvent(new Event('input',{bubbles:true}));
};
forms.score=(form,submitter)=>run(submitter??$('.primary',form),async()=>{
  const key=form.dataset.key,action=submitter?.value||'final',d=new FormData(form),text=name=>String(d.get(name)??'').trim();
  const before=active.state,wasLive=Board.isLive(before.matches.find(x=>x.key===key));
  const live=action==='live'?[readScore(d.get('a')),readScore(d.get('b'))]:action==='stop'?null:undefined;
  let next=E.setMatch(active.doc,key,{court:text('court'),referee:text('referee'),live});
  if(action==='final')next=E.setResult(next,key,readScore(d.get('a')),readScore(d.get('b')),d.get('tie')?Number(d.get('tie')):null);
  await save(next);Dialog.close();render();
  if(action!=='final'){notify(action==='live'?(wasLive?'Счёт обновлён':'Матч начался'):action==='stop'?'Матч возвращён в ожидание':'Площадка и судья сохранены');return;}
  const after=active.state;
  if(after.champion!==null&&JSON.stringify(E.podium(before))!==JSON.stringify(E.podium(after)))showPodium(after);
  else notify(after.matches.find(x=>x.key===key)?.score?'Результат сохранён':'Ничья сохранена. Откройте эту пару для переигровки.');
});

// ─── Organizer: settings, names, a new draw, finishing and the archive ─────────────────────
actions.settings=()=>{
  const s=active.state,locked=E.started(active.doc);
  Dialog.open({label:'Управление турниром',title:'Настройки',body:html`${formatChip(s.format)}<form data-form="settings">${detailFields(s,false)}${drawSwitch(s.allowDraw,locked)}${locked?html`<p class="small">Ничью можно включить или выключить только до первого матча.</p>`:''}
<fieldset class="group"><legend>Определение мест</legend>${priorityIntro}${priorityList(s.tiebreak)}${priorityOutro}</fieldset>${s.format==='double'?finalResetChoice(active.doc.finalReset!==false):''}${errBox}
<div class="actions"><button class="primary">Сохранить настройки</button></div></form>
<section class="settingBlock"><h3>Участники</h3><p class="small">Исправьте опечатки в именах. Пары и результаты не изменятся.</p><button class="secondary" data-act="rename">${icon('edit')}Изменить имена</button></section>
<section class="settingBlock"><h3>Жеребьёвка</h3><p class="small">${locked?'Провести жеребьёвку заново можно только до первого матча.':'Участники будут заново распределены, можно изменить учёт посева. Формат турнира останется прежним: другой формат выбирается на главной странице при создании турнира.'}</p><button class="secondary" data-act="redraw"${locked?raw(' disabled'):''}>${icon('shuffle')}Провести жеребьёвку заново</button></section>`});
  prioritySort($('#priority'));
};
// New points, places or the extra final can reorder a finished stage; the engine refuses a change
// that would take away a meeting already played.
forms.settings=(form,button)=>run(button,async()=>{
  const changes={...readDetails(form),tiebreak:priorityOrder()};
  if(active.doc.format==='double')changes.finalReset=readFinalReset(form);
  await commit(E.configure(active.doc,changes),'Настройки сохранены');
});
actions.rename=()=>{
  const s=active.state;
  Dialog.open({label:'Управление турниром',title:'Имена участников',body:html`<form data-form="names">${rosterInputs(s.players,s.players.length)}${errBox}<div class="actions"><button class="primary">Сохранить имена</button></div></form>`});
};
forms.names=(form,button)=>run(button,async()=>{
  const names=rosterValues(form);checkNames(names);
  await commit(E.rename(active.doc,names),'Имена сохранены');
});
actions.redraw=()=>Dialog.open({label:'Управление турниром',title:'Новая жеребьёвка',body:html`<p>Участники будут заново распределены в формате «${E.labels[active.doc.format]}». Назначенные площадки и судьи матчей сбросятся.</p>
${seedSelect(active.doc.seeds??0,active.doc.players.length,' id="redrawSeeds"',active.doc.format)}<p class="small">Сеяные — первые участники списка на вкладке «Участники», по порядку номеров.</p>${errBox}
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary" data-act="redrawGo">${icon('shuffle')}Провести жеребьёвку</button></div>`});
actions.redrawGo=button=>run(button,async()=>{
  tab='table';await commit(E.redraw(active.doc,active.doc.format,active.doc.finalReset,Number($('#redrawSeeds').value)),'Жеребьёвка проведена заново');
});
actions.finish=()=>Dialog.open({label:'Управление турниром',title:'Завершить турнир',body:html`<p>${active.state.champion===null?'Победитель ещё не определён, несыгранные матчи останутся без результата.':'Все матчи сыграны.'} После завершения результаты нельзя изменить, пока вы не возобновите турнир. Завершённый турнир можно перенести в архив.</p>${errBox}
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary" data-act="finishGo">${icon('flag')}Завершить турнир</button></div>`});
actions.finishGo=button=>run(button,()=>commit(E.finish(active.doc,true),'Турнир завершён'));
actions.reopen=button=>run(button,()=>commit(E.finish(active.doc,false),'Турнир возобновлён'));
async function setArchived(flag){
  let info;
  try{info=await Store.archive(active,flag);}catch(e){if(e.status===403||e.status===409)reload().catch(()=>{});throw e;}
  active={...active,version:info.version,archived:flag};Store.remember(active);render();
}
actions.archive=button=>run(button,()=>setArchived(true),'Турнир перенесён в архив');
actions.unarchive=button=>run(button,()=>setArchived(false),'Турнир возвращён из архива');

// ─── Access: the organizer code, the public link and QR code, signing in and out ───────────
const keyBlock=key=>html`<div class="keyBlock"><p class="secretNote">${icon('key')}<span><b>Только для организатора.</b> Ссылка и код дают полное управление турниром. Не публикуйте их; посмотреть их снова можно в «Доступе организатора».</span></p>${
  copyField('Код организатора',codeLabel(key),'orgCode')}${copyField('Ссылка организатора',links.organizer(active.id,key),'orgLink')}</div>`;
const qrCode=(cls='')=>html`<div class="qrBox ${cls}">${raw(ArenaQR.svg(links.view(active.id),'QR-код публичной ссылки турнира'))}</div>`;
function createdDialog(key){
  Dialog.open({label:'Турнир создан',title:'Сохраните код организатора',variant:'secret',body:html`${keyBlock(key)}<p class="small">На этом устройстве вы уже вошли как организатор. На другом устройстве нажмите «Вход организатора» вверху страницы и введите код или откройте ссылку организатора.</p>
<h3 class="dialogSub">Для зрителей</h3><div class="shareRow">${qrCode()}${copyField('Публичная ссылка: только просмотр',links.view(active.id),'viewLink',{share:true})}</div><div class="actions"><button class="primary" data-act="closeDialog">Готово</button></div>`});
}
actions.share=()=>Dialog.open({label:'Для зрителей',title:'Ссылки',variant:'shareDialog',body:html`<div class="qrPack">${qrCode('big')}<button class="secondary" data-act="qrPng">${icon('download')}Скачать QR-код</button></div>
${copyField('Публичная ссылка',links.view(active.id),'viewLink',{share:true})}${copyField('Табло текст',links.tv(active.id),'tvLink',{share:true})}${copyField('Табло сетка',links.grid(active.id),'gridLink',{share:true})}${errBox}`});
actions.qrPng=button=>run(button,async()=>download(await ArenaQR.png(links.view(active.id)),'QR — '+active.doc.name+'.png'));
function accessDialog(key){
  Dialog.open({label:'Организатор',title:'Доступ организатора',variant:'secret',body:html`${keyBlock(key)}${errBox}
<div class="settingBlock"><h3>Новый код</h3><p class="small">Если код мог попасть к посторонним, выпустите новый. Прежние код и ссылка перестанут действовать, а другие устройства потеряют права организатора. Это устройство останется организатором.</p><button class="secondary" data-act="rotate">${icon('key')}Выпустить новый код</button></div>
<div class="settingBlock"><button class="textBtn" data-act="logout">${icon('logout')}Выйти из режима организатора на этом устройстве</button><p class="small">Вернуться можно по коду или ссылке организатора. Убедитесь, что они сохранены.</p></div>`});
}
actions.access=button=>run(button,async()=>{const {key}=await Store.showKey(active);accessDialog(key);});
actions.rotate=button=>run(button,async()=>{const {key}=await Store.newKey(active);accessDialog(key);notify('Выпущен новый код. Прежний больше не действует.');});
actions.logout=button=>run(button,async()=>{await Store.signOut(active.id);Dialog.close();await reload();notify('Вы вышли из режима организатора');});
// «Вход организатора»: in the header of every page and on a tournament seen as a viewer. The code
// alone finds its tournament, which then opens with organizer rights.
actions.login=()=>{
  if(localMode)return;
  Dialog.open({label:'Организатор',title:'Вход организатора',body:html`<form data-form="login"><p>Введите код организатора — 12 знаков, которые Арена показала при создании турнира. Можно вставить и ссылку организатора.</p><label class="field">Код или ссылка<input name="key" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX"></label>${errBox}<div class="actions"><button class="primary">${icon('key')}Войти</button></div></form>`});
};
forms.login=(form,button)=>run(button,async()=>{
  const value=form.elements.key.value.trim(),link=/#t\/([\da-f-]{36})\/access\/([\w-]+)/i.exec(value);
  const {id}=await Store.signIn(link?.[1]??null,link?.[2]??value);
  form.reset();Dialog.close();
  if(active?.id===id&&location.hash.slice(1)==='t/'+id){await reload();notify('Вы вошли как организатор');}
  else{pendingNotice='Вы вошли как организатор';location.hash='t/'+id;}
});

// ─── Admin: #admin ─────────────────────────────────────────────────────────────────────────
// Every tournament on the server, current and finished, with the organizer's latest visit and
// the latest result. «Войти в качестве организатора» opens #admin/enter/<id> in a new tab: that
// tab makes its browser an organizer of the tournament and then shows it.
const Admin=(()=>{
  const API='/api/admin';
  let rows=null;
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
        location.replace('#t/'+id);return;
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
    await load(routeToken);
  });
  async function load(token){
    const r=await Store.api(API+'/tournaments');
    if(token!==routeToken)return;
    rows=r.tournaments.map(enrich);
    const ids=new Set(rows.map(t=>t.id));for(const id of picked)if(!ids.has(id))picked.delete(id);
    render();
  }
  // Progress and winner from the document, worked out by the engine; then the document is let go.
  // The number of matches is what the format will need (double elimination: without an extra
  // final that has not come up), never less than the matches already known.
  const IDLE=90*864e5;
  function expected(s){
    const n=s.players.length;
    if(s.format==='single')return n-1+(n>=4?1:0);
    if(s.format==='double')return 2*n-2+(s.matches.some(m=>m.phase==='final'&&m.round===2)?1:0);
    if(s.format==='round')return n*(n-1)/2;
    if(s.format==='roundFinal')return n*(n-1)/2+1;
    const sizes=Object.values(s.groups).map(g=>g.length),p=2*sizes.length;
    return sizes.reduce((sum,k)=>sum+k*(k-1)/2,0)+p-1+(p>=4?1:0);
  }
  function enrich({doc,...t}){
    let progress=null,champion=null;
    try{
      const s=E.derive(JSON.parse(doc)),played=s.matches.filter(m=>m.score).length;
      progress={played,total:Math.max(expected(s),s.matches.length,played)};
      if(s.champion!=null)champion=s.players[s.champion];
    }catch{}
    const activity=Math.max(t.created_at??0,t.updated_at??0,t.last_login_at??0,t.last_result_at??0);
    return {...t,progress,champion,activity,idle:Date.now()-activity>IDLE};
  }
  const months=ms=>Math.max(3,Math.floor(ms/(30*864e5)));
  const status=t=>t.archived?'В архиве':t.finished?'Завершён':'Идёт';
  // Sorting: by a column header on a computer, by the list above the cards on a phone. Times
  // start with the latest, texts with А; a missing time always goes last. Kept in this browser.
  const SORTS={
    id:{label:'UID',value:t=>t.id},
    name:{label:'Турнир',value:t=>t.name},
    format:{label:'Тип',value:t=>E.labels[t.format]??t.format},
    created:{label:'Начало (создание)',value:t=>t.created_at,time:true},
    login:{label:'Последний вход организатора',value:t=>t.last_login_at,time:true},
    result:{label:'Последнее внесение результата',value:t=>t.last_result_at,time:true},
    status:{label:'Статус',value:t=>status(t)},
    progress:{label:'Прогресс',value:t=>t.progress?t.progress.played/(t.progress.total||1):null,time:true},
    activity:{label:'Последняя активность',value:t=>t.activity,time:true},
  };
  let sort=(()=>{try{const v=JSON.parse(localStorage.getItem('arena-admin-sort'));if(SORTS[v?.key]&&(v.dir===1||v.dir===-1))return v;}catch{}return {key:'created',dir:-1};})();
  function setSort(key,dir){
    sort={key,dir};try{localStorage.setItem('arena-admin-sort',JSON.stringify(sort));}catch{}
    const bar=$('.adminSortBar');if(bar)bar.outerHTML=sortBar().toString();
    tables();
  }
  function sorted(list){
    const {value,time}=SORTS[sort.key],dir=sort.dir;
    return [...list].sort((a,b)=>{
      const x=value(a),y=value(b);
      if(x==null||y==null)return x==null&&y==null?b.created_at-a.created_at:x==null?1:-1;
      const c=time?x-y:String(x).localeCompare(String(y),'ru',{numeric:true,sensitivity:'base'});
      return c*dir||b.created_at-a.created_at;
    });
  }
  const head=key=>{
    const on=sort.key===key,dir=on?(sort.dir>0?'ascending':'descending'):'none';
    return html`<th aria-sort="${dir}"><button class="sortBtn${on?' on':''}" data-act="adminSort" data-key="${key}">${SORTS[key].label}<span class="sortMark" aria-hidden="true">${on?(sort.dir>0?'↑':'↓'):'↕'}</span></button></th>`;
  };
  actions.adminSort=button=>{const key=button.dataset.key;setSort(key,sort.key===key?-sort.dir:SORTS[key].time?-1:1);};
  changes.adminSortKey=select=>{const key=select.value;setSort(key,SORTS[key].time?-1:1);};
  actions.adminSortDir=()=>setSort(sort.key,-sort.dir);
  // Search by name: only the tables are drawn again while typing, so the field keeps its focus.
  let query='';
  const fold=text=>String(text??'').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ').trim();
  // Filters by format and by state; «без активности» is three months without a visit or a change.
  let byFormat='',byState='';
  const STATES={live:['Идут',t=>!t.finished&&!t.archived],finished:['Завершены',t=>t.finished&&!t.archived],archived:['В архиве',t=>t.archived],idle:['Без активности 3+ мес.',t=>t.idle]};
  const found=list=>{
    const q=fold(query);
    return list.filter(t=>(!q||fold(t.name).includes(q))&&(!byFormat||t.format===byFormat)&&(!byState||STATES[byState][1](t)));
  };
  changes.adminFormat=select=>{byFormat=select.value;tables();};
  changes.adminState=select=>{byState=select.value;tables();};
  // Picking tournaments for deleting them together.
  const picked=new Set();
  changes.adminPick=box=>{if(box.checked)picked.add(box.value);else picked.delete(box.value);tables();};
  changes.adminPickAll=box=>{for(const id of box.dataset.ids.split(','))if(box.checked)picked.add(id);else picked.delete(id);tables();};
  actions.adminPickShown=()=>{for(const t of found(rows))picked.add(t.id);tables();};
  actions.adminPickNone=()=>{picked.clear();tables();};
  function bulkBar(){
    const n=picked.size;
    return n?html`<div class="bulkBar" role="region" aria-label="Выбранные турниры"><span>Выбрано: <b>${n}</b></span><button class="tool" data-act="adminPickNone">Снять выбор</button><button class="primary danger" data-act="adminDeleteMany">${icon('trash')}Удалить<span class="long">выбранные</span></button></div>`:'';
  }
  actions.adminDeleteMany=()=>{
    const list=rows.filter(t=>picked.has(t.id));if(!list.length)return;
    Dialog.open({label:'Администрирование',title:'Удалить '+plural(list.length,'турнир','турнира','турниров')+'?',body:html`<p>Будут удалены с сервера вместе со всеми результатами. Ссылки на них перестанут открываться. Отменить удаление нельзя.</p>
<ul class="pickedList">${list.slice(0,12).map(t=>html`<li><b>${t.name}</b> <small>${t.sport} · ${E.labels[t.format]??t.format}${t.idle?' · нет активности '+months(Date.now()-t.activity)+' мес.':''}</small></li>`)}${list.length>12?html`<li class="small">и ещё ${list.length-12}</li>`:''}</ul>${errBox}
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary danger" data-act="adminDeleteManyGo">${icon('trash')}Удалить ${plural(list.length,'турнир','турнира','турниров')}</button></div>`});
  };
  actions.adminDeleteManyGo=button=>run(button,async()=>{
    const ids=rows.filter(t=>picked.has(t.id)).map(t=>t.id);
    const {deleted}=await Store.api(API+'/tournaments','DELETE',{ids});
    const gone=new Set(ids);rows=rows.filter(t=>!gone.has(t.id));ids.forEach(id=>Store.forget(id));picked.clear();
    Dialog.close();render();notify('Удалено турниров: '+deleted);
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
  function table(list,done){
    if(!list.length)return html`<p class="small adminEmpty">${done?'Завершённых турниров нет.':'Текущих турниров нет.'}</p>`;
    const ids=list.map(t=>t.id),all=ids.every(id=>picked.has(id)),some=ids.some(id=>picked.has(id));
    return html`<div class="adminScroll"><table class="adminTable"><thead><tr><th class="sel"><input type="checkbox" data-change="adminPickAll" data-ids="${ids.join(',')}" aria-label="Выбрать все в этой таблице"${all?raw(' checked'):''}${some&&!all?raw(' data-mixed'):''}></th>${['id','name','format','created','login','result'].map(head)}${done?head('status'):''}<th class="wideCol">Код организатора</th><th class="wideCol">Победитель</th><th><span class="vh">Действия</span></th></tr></thead><tbody>${
      sorted(list).map(t=>html`<tr${picked.has(t.id)?raw(' class="picked"'):''}><td class="sel"><input type="checkbox" value="${t.id}" data-change="adminPick" aria-label="Выбрать: ${t.name}"${picked.has(t.id)?raw(' checked'):''}></td><td class="uid" data-label="UID"><code>${uidLines(t.id)}</code></td><td class="tname"><a href="#t/${t.id}" target="_blank" rel="noopener"><strong>${t.name}</strong></a><small>${[t.sport,plural(t.players,'участник','участника','участников'),t.date&&periodTitle(t.date,t.date_end).toLowerCase()+' '+periodLabel(t.date,t.date_end)].filter(Boolean).join(' · ')}</small>${
   t.progress?html`<span class="progress" title="Сыграно матчей: ${t.progress.played} из ${t.progress.total}"><span class="progressBar"><i style="width:${Math.min(100,Math.round(100*t.progress.played/(t.progress.total||1)))}%"></i></span>${t.progress.played} из ${t.progress.total}</span>`:''}${
   t.champion!=null?winner(t):''}${
   t.idle?html`<span class="idleTag">Нет активности ${months(Date.now()-t.activity)} мес.</span>`:''}${
   t.organizer_code?codeChip(t):''}</td><td class="type" data-label="Тип">${E.labels[t.format]??t.format}</td><td class="time created" data-label="Начало (создание)">${when(t.created_at)}</td><td class="time login" data-label="Последний вход организатора">${when(t.last_login_at)}</td><td class="time result" data-label="Последнее внесение результата">${when(t.last_result_at)}</td>${done?html`<td class="status" data-label="Статус">${status(t)}</td>`:''}<td class="wideCol code">${t.organizer_code?dashBreaks(codeLabel(t.organizer_code)):'—'}</td><td class="wideCol champ">${t.champion!=null?winner(t):'—'}</td>
<td class="acts"><a class="adminLink" href="#admin/enter/${t.id}" target="_blank" rel="noopener" title="Войти в качестве организатора">${icon('external')}Войти<span class="enterMore"> в качестве организатора</span></a><button class="adminLink danger" data-act="adminDelete" data-id="${t.id}" title="Удалить турнир">${icon('trash')}Удалить</button></td></tr>`)}</tbody></table></div>`;
  }
  function tables(){
    const list=found(rows),current=list.filter(t=>!t.finished&&!t.archived),done=list.filter(t=>t.finished||t.archived);
    const filtered=!!(fold(query)||byFormat||byState);
    $('#adminTables').innerHTML=html`${filtered?html`<p class="small adminShown">Показано: ${list.length} из ${rows.length}${list.length?html` · <button class="textBtn" data-act="adminPickShown">Выбрать показанные</button>`:''}</p>`:''}${filtered&&!list.length?html`<p class="small adminEmpty">Под условия поиска и фильтров турниры не подходят.</p>`:''}
<section class="adminSection"><h2 class="listHeading">Текущие турниры <span class="count">${current.length}</span></h2>${table(current,false)}</section>
<section class="adminSection"><h2 class="listHeading">Завершённые турниры <span class="count">${done.length}</span></h2>${table(done,true)}</section>${bulkBar()}`;
    for(const box of $$('[data-mixed]'))box.indeterminate=true;
  }
  function render(){
    root().innerHTML=html`<div class="topTools"><h1 class="pageTitle">Администрирование</h1><div class="toolRow"><button class="tool" data-act="adminRefresh">${icon('refresh')}Обновить</button><button class="tool" data-act="adminLogout">${icon('logout')}Выйти</button></div></div>
<p class="small">Всего турниров: ${rows.length}. Время — по часам этого компьютера.</p>${rows.length?html`<div class="adminFilters"><label class="field adminSearch">Поиск по названию<input type="search" id="adminSearch" value="${query}" placeholder="Например, кубок" autocomplete="off" spellcheck="false"></label>
<label class="field adminSelect">Формат<select data-change="adminFormat"><option value="">Все форматы</option>${Object.entries(E.labels).map(([k,v])=>html`<option value="${k}"${k===byFormat?raw(' selected'):''}>${v}</option>`)}</select></label>
<label class="field adminSelect">Состояние<select data-change="adminState"><option value="">Все</option>${Object.entries(STATES).map(([k,[v]])=>html`<option value="${k}"${k===byState?raw(' selected'):''}>${v}</option>`)}</select></label>${sortBar()}</div>`:''}
<div id="adminTables"></div>`;
    $('#adminSearch')?.addEventListener('input',ev=>{query=ev.target.value;tables();});
    tables();
  }
  actions.adminCopyCode=async button=>{
    const code=button.dataset.code;
    try{await navigator.clipboard.writeText(code);notify('Код организатора '+code+' скопирован');}
    catch{const range=document.createRange();range.selectNodeContents(button.querySelector('code'));getSelection().removeAllRanges();getSelection().addRange(range);notify('Нажмите Ctrl+C, чтобы скопировать код');}
  };
  actions.adminRefresh=button=>run(button,()=>load(routeToken));
  actions.adminLogout=button=>run(button,async()=>{await Store.api(API+'/session','DELETE');rows=null;signInPage(true);notify('Вы вышли из админки');});
  actions.adminDelete=button=>{
    const t=rows?.find(x=>x.id===button.dataset.id);if(!t)return;
    Dialog.open({label:'Администрирование',title:'Удалить турнир?',body:html`<p>Турнир «${t.name}» (${t.id}) будет удалён с сервера вместе со всеми результатами. Ссылки на него перестанут открываться. Отменить удаление нельзя.</p>${errBox}
<div class="actions"><button class="secondary" data-act="closeDialog">Отмена</button><button class="primary danger" data-act="adminDeleteGo" data-id="${t.id}">${icon('trash')}Удалить турнир</button></div>`});
  };
  actions.adminDeleteGo=button=>run(button,async()=>{
    const id=button.dataset.id;
    await Store.api(API+'/tournaments/'+id,'DELETE');
    rows=rows.filter(t=>t.id!==id);Store.forget(id);Dialog.close();render();notify('Турнир удалён');
  });
  return {route};
})();

// ─── Start ─────────────────────────────────────────────────────────────────────────────────
route();
