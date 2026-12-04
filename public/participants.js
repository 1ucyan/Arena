"use strict";
// Participants from a file: TXT with one name per line, or CSV as spreadsheets save it
// («;», comma or tab, quotes, a «sep=» line, a header row). Numbering such as «1.», «2)» or a
// «№» column is dropped; «Фамилия» and «Имя» columns are joined into one name.
const ArenaImport=(()=>{
  /** Text of a file: UTF-16 by its mark, otherwise UTF-8, and Windows-1251 when it is not UTF-8. */
  function decode(buffer){
    const bytes=new Uint8Array(buffer);
    if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le').decode(bytes);
    if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be').decode(bytes);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch{return new TextDecoder('windows-1251').decode(bytes);}
  }
  const clean=v=>v.replace(/\s+/g,' ').trim();
  const numbering=/^(?:№\s*)?\d{1,4}\s*[.)]\s+/;
  function rows(text,separator){
    const out=[];let row=[],value='',quoted=false;
    const endValue=()=>{row.push(clean(value));value='';};
    const endRow=()=>{endValue();if(row.some(Boolean))out.push(row);row=[];};
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
      else if(!quoted&&c===separator)endValue();
      else if(!quoted&&(c==='\n'||c==='\r')){endRow();if(c==='\r'&&text[i+1]==='\n')i++;}
      else value+=c;
    }
    if(quoted)throw Error('Проверьте парные кавычки в CSV.');
    endRow();
    return out;
  }
  const header={
    name:/^(фио|ф\.?\s?и\.?\s?о\.?|фамилия,? имя(,? отчество)?|участники?|имя участника|спортсмены?|игроки?|команд[аы]?|название( команды)?|name|participants?|players?|teams?)$/i,
    surname:/^(фамилия|surname|last name)$/i,
    given:/^(имя|name|first name)$/i,
    number:/^(№|№ п\/п|номер|no\.?|n|id|#)$/i,
  };
  function fromCsv(text){
    const directive=/^sep=(.)\r?\n/i.exec(text);
    if(directive)text=text.slice(directive[0].length);
    const first=(text.split(/[\r\n]/)[0]||'').replace(/"(?:[^"]|"")*"/g,'');
    const sep=directive?.[1]||(first.includes(';')?';':first.includes('\t')?'\t':first.includes(',')?',':';');
    const table=rows(text,sep);
    if(!table.length)throw Error('В CSV нет имён участников.');
    const head=table[0],find=re=>head.findIndex(v=>re.test(v));
    if(table.length>1){
      const surname=find(header.surname),given=find(header.given);
      if(surname>=0&&given>=0&&surname!==given)return table.slice(1).map(r=>clean((r[surname]??'')+' '+(r[given]??'')));
      const name=find(header.name);
      if(name>=0)return table.slice(1).map(r=>r[name]??'');
    }
    if(header.number.test(head[0]))table.shift();
    // A column of numbers next to a column of names.
    if(table.length&&table.every(r=>r.length===2&&/^\d+[.)]?$/.test(r[0])))return table.map(r=>r[1]);
    return table.flat();
  }
  /** Names from the text of a file, in their order. */
  function parse(source,isCsv){
    const text=source.replace(/^﻿/,'').trim();
    if(!text)throw Error('Файл пуст. Добавьте имена участников.');
    const names=isCsv?fromCsv(text):text.split(/\r\n|\r|\n/);
    return names.map(n=>clean(n).replace(numbering,'')).filter(Boolean);
  }
  return {decode,parse};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ArenaImport;
