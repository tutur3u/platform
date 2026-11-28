/**
 * Applies the stored `theme` preference before first paint, matching
 * `toggleWorldsTheme`, and falls back to the system colour scheme.
 */
export const WORLDS_THEME_INIT_SCRIPT = `(function(){try{var s=null;try{s=localStorage.getItem('theme')}catch(e){}var d=s==='dark'||(s!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.classList.toggle('light',!d);r.style.colorScheme=d?'dark':'light'}catch(e){}})()`;
