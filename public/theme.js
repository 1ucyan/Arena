"use strict";
// The colour theme, set before the page is drawn so that a dark page never flashes white. There
// are two choices, both kept in this browser: the site's (without one the page follows the system
// setting) and the screens' «Табло текст» and «Табло сетка». A screen opens in the site's theme:
// going from the site to a screen, and switching the site's theme, both copy it to the screens.
// The switch on a screen changes only the screens' theme, until the site's theme is copied again.
const ArenaTheme=(()=>{
  const read=key=>{try{return localStorage.getItem(key);}catch{return null;}};
  const write=(key,v)=>{try{localStorage.setItem(key,v);}catch{}};
  const valid=v=>v==='dark'||v==='light';
  const site=()=>{const t=read('arena-theme');return valid(t)?t:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';};
  const screen=()=>{const t=read('arena-tv-theme');return valid(t)?t:site();};
  const onScreen=()=>/^\/(tv|grid)\//i.test(location.pathname)||/^#(tv|grid)\//i.test(location.hash);
  let shown=null;// null before the first call, then whether a screen is shown
  function apply(isScreen=onScreen()){
    if(isScreen&&shown===false)write('arena-tv-theme',site());
    shown=isScreen;
    document.documentElement.dataset.theme=isScreen?screen():site();
  }
  function toggle(isScreen){
    const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    write(isScreen?'arena-tv-theme':'arena-theme',next);
    if(!isScreen)write('arena-tv-theme',next);
    apply(isScreen);
  }
  apply();
  return {apply,toggle};
})();
