"use strict";
// Арена: organizer access: the code, the organizer link, the public links with the QR code,
// signing in and out.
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
  // A pasted organizer link: /t/<id>#access/<code>, or #t/<id>/access/<code> of earlier versions.
  const value=form.elements.key.value.trim(),link=/\/t\/([\da-f-]{36})#access\/([\w-]+)/i.exec(value)??/#t\/([\da-f-]{36})\/access\/([\w-]+)/i.exec(value);
  const {id}=await Store.signIn(link?.[1]??null,link?.[2]??value);
  form.reset();Dialog.close();
  if(active?.id===id&&Routes.current()==='t/'+id){await reload();notify('Вы вошли как организатор');}
  else{pendingNotice='Вы вошли как организатор';Routes.go('t/'+id);}
});
