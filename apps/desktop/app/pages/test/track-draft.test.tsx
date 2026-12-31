import { expect, mock, test } from 'bun:test';
import { parseHTML, Event } from 'linkedom';
import type { ReactNode } from 'react';
import { initial } from '../../src/shared/pomodoro';
import type { TrackerView } from '../../src/shared/time-tracker';

test('a manual draft survives a new phase and is cleared on account change',async()=>{
  // The dialog shell is replaced only in an isolated process. The page, manual
  // fields and native refresh listeners are the ones shipped with Track.
  if (!process.env.TRACK_DRAFT_TEST) {
    const run = Bun.spawn([process.execPath,'test',import.meta.path],{
      env:{...process.env,TRACK_DRAFT_TEST:'1'},stdout:'pipe',stderr:'pipe',
    });
    const [status,out,err] = await Promise.all([run.exited,new Response(run.stdout).text(),new Response(run.stderr).text()]);
    expect(status===0?'':out+err).toBe('');
    expect(err).toContain('1 pass');
    return;
  }
  const {window,document}=parseHTML('<html><body><div id="root"></div></body></html>');
  const view:TrackerView={revision:'before',plan:initial(),started:null,linked:false,canLink:true,history:[],signedIn:true,local:false,overlap:false,pending:false,unreadable:false};
  let unavailable=false;
  let saved='';
  let clear=()=>{};
  let change=()=>{};
  Object.assign(window,{tuturuuu:{
    onClear(fn:()=>void){clear=fn;return ()=>{};},
    onChange(fn:()=>void){change=fn;return ()=>{};},
    call:async(name:string,input?:{action:{note:string}})=>{if(name==='timer.change'){saved=input!.action.note;return {ok:true,value:structuredClone(view)};}expect(name).toBe('timer.read');if(unavailable) return {ok:false,why:'failed'};return {ok:true,value:structuredClone(view)};},
  }});
  for (const [key,value] of Object.entries({window,document,Event,navigator:{language:'en',userAgent:''},HTMLElement:window.HTMLElement,HTMLInputElement:window.HTMLInputElement}))
    Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
  mock.module('../src/ui/routes/habits/dialog',()=>({
    HabitDialog:({children,submit,busy}:{children:ReactNode;submit:(valid:boolean)=>void;busy:boolean})=><section role="dialog">{children}<button disabled={busy} onClick={()=>submit(true)}>Save draft</button></section>,
  }));
  const { createRoot }=await import('react-dom/client');
  const { flushSync }=await import('react-dom');
  const { TimeTracker }=await import('../src/ui/routes/track');
  const { I18nProvider }=await import('../src/ui/i18n');
  const root=createRoot(document.getElementById('root') as never);
  const settle=()=>new Promise((resolve)=>setTimeout(resolve,80));
  flushSync(()=>root.render(<I18nProvider><TimeTracker/></I18nProvider>));
  await settle();
  const add=[...document.querySelectorAll('button')].find((button)=>button.textContent==='Add entry');
  expect(add).toBeDefined();
  flushSync(()=>add!.click());
  await settle();
  const field=()=>document.querySelector<HTMLInputElement>('[role=dialog] input:not([type=datetime-local])');
  const input=field()!;
  expect(input).toBeTruthy();
  input.value='Private note';
  flushSync(()=>input.dispatchEvent(new globalThis.Event('input',{bubbles:true})));
  unavailable=true;
  change();
  await settle();
  expect(field()?.value).toBe('Private note');
  expect(document.body.textContent).toContain('Retry');
  unavailable=false;
  view.revision='after';
  view.plan={...initial(),completed:1,phase:'short'};
  const retry=document.querySelector<HTMLButtonElement>('[role="dialog"] button');
  expect(retry?.textContent).toBe('Retry');
  flushSync(()=>retry!.click());
  await settle();
  expect(document.body.textContent).toContain('Short break');
  expect(field()?.value).toBe('Private note');
  const save=document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
  expect(save.textContent).toBe('Save draft');
  flushSync(()=>save.click());
  await settle();
  expect(saved).toBe('Private note');
  expect(field()).toBeNull();
  flushSync(()=>add!.click());
  await settle();
  expect(field()).toBeTruthy();
  clear();
  expect(document.body.textContent).toContain('Your account');
  view.local=true;
  view.revision='guest';
  change();
  await settle();
  expect(document.body.textContent).toContain('Only on this Mac');
  expect(field()).toBeNull();
  root.unmount();
},15000);
