"use strict";
// Files for download, made in the page without libraries: an Excel workbook (.xlsx: a few XML
// parts in an uncompressed ZIP) and CSV that Excel opens in Russian locales (UTF-8 BOM, «;»).
// A sheet is {name, widths:[…], rows:[row]}; a row is {cells:[…], style:'head'|'title'|''};
// a cell is a string or a number (an empty cell: '' or null).
const ArenaExport=(()=>{
  const enc=new TextEncoder();

  // ─── ZIP (stored, no compression) ───────────────────────────────────────────────────────
  const CRC=new Uint32Array(256).map((_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c;});
  const crc32=bytes=>{let c=0xffffffff;for(const b of bytes)c=CRC[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
  function zip(files){
    const parts=[],central=[];let offset=0;
    const now=new Date(),time=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),date=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
    for(const [name,text] of files){
      const data=enc.encode(text),path=enc.encode(name),crc=crc32(data);
      const local=new DataView(new ArrayBuffer(30));
      [[0,0x04034b50,4],[4,20,2],[6,0x0800,2],[8,0,2],[10,time,2],[12,date,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,path.length,2],[28,0,2]]
        .forEach(([at,v,size])=>size===4?local.setUint32(at,v,true):local.setUint16(at,v,true));
      const dir=new DataView(new ArrayBuffer(46));
      [[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x0800,2],[10,0,2],[12,time,2],[14,date,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,path.length,2],[30,0,2],[32,0,2],[34,0,2],[36,0,2],[38,0,4],[42,offset,4]]
        .forEach(([at,v,size])=>size===4?dir.setUint32(at,v,true):dir.setUint16(at,v,true));
      parts.push(local,path,data);central.push(dir,path);
      offset+=30+path.length+data.length;
    }
    const size=central.reduce((n,p)=>n+p.byteLength,0),end=new DataView(new ArrayBuffer(22));
    [[0,0x06054b50,4],[8,files.length,2],[10,files.length,2],[12,size,4],[16,offset,4]]
      .forEach(([at,v,bytes])=>bytes===4?end.setUint32(at,v,true):end.setUint16(at,v,true));
    return new Blob([...parts,...central,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  // ─── XLSX ───────────────────────────────────────────────────────────────────────────────
  const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  // Characters XML 1.0 does not allow are dropped.
  const xml=v=>String(v).replace(/[^\t\n\r -퟿-�\u{10000}-\u{10ffff}]/gu,'').replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'})[c]);
  const column=i=>{let s='';for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
  // Styles (cellXfs): 0 plain, 1 heading row, 2 title, 3 bold; rows of a table (row.border) have
// thin borders: 4 cell, 5 heading, 6 centred cell, 7 centred heading (columns in sheet.center).
const STYLE={'':0,head:1,title:2,bold:3};
  function sheetXml(sheet){
    const cols=(sheet.widths??[]).map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('');
    const center=new Set(sheet.center??[]);
    const rows=sheet.rows.map((row,r)=>{
      const base=STYLE[row.style??'']??0;
      const cells=row.cells.map((v,c)=>{
        const ref=column(c)+(r+1),s=row.border?(base===STYLE.head?5:4)+(center.has(c)?2:0):base;
        if(v==null||v==='')return s?`<c r="${ref}" s="${s}"/>`:'';
        if(typeof v==='number'&&Number.isFinite(v))return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
        return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
      }).join('');
      return `<row r="${r+1}">${cells}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}">${cols?`<cols>${cols}</cols>`:''}<sheetData>${rows}</sheetData></worksheet>`;
  }
  // Sheet names: up to 31 characters, without []:*?/\ and unique.
  function sheetNames(sheets){
    const used=new Set();
    return sheets.map((s,i)=>{
      let name=String(s.name||'Лист '+(i+1)).replace(/[[\]:*?/\\]/g,' ').trim().slice(0,31)||'Лист '+(i+1);
      for(let k=2;used.has(name.toLowerCase());k++)name=name.slice(0,27)+' ('+k+')';
      used.add(name.toLowerCase());return name;
    });
  }
  function xlsx(sheets){
    const names=sheetNames(sheets);
    const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F7"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF8A94A6"/></left><right style="thin"><color rgb="FF8A94A6"/></right><top style="thin"><color rgb="FF8A94A6"/></top><bottom style="thin"><color rgb="FF8A94A6"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    return zip([
      ['[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${
        sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${
        names.map((n,i)=>`<sheet name="${xml(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
        sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml',styles],
      ...sheets.map((s,i)=>[`xl/worksheets/sheet${i+1}.xml`,sheetXml(s)]),
    ]);
  }

  // ─── CSV: the sheets one after another, a blank line between them ─────────────────────────
  // A text that starts like a formula gets an apostrophe, so Excel does not run it.
  const field=v=>{
    if(v==null)return '';
    let t=String(v);
    if(typeof v==='string'&&/^[=+\-@\t\r]/.test(t))t="'"+t;
    return /[;"\r\n]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;
  };
  const csv=sheets=>new Blob(['﻿'+sheets.map(s=>s.rows.map(r=>r.cells.map(field).join(';')).join('\r\n')).join('\r\n\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'});

  return {xlsx,csv,crc32};
})();
