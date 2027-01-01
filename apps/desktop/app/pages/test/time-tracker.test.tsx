import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { initial } from '../../src/shared/pomodoro';
import type { TrackerView } from '../../src/shared/time-tracker';
import { I18nProvider } from '../src/ui/i18n';
import { TrackerPanel } from '../src/ui/routes/track';

const base: TrackerView = {
  revision:'read', signedIn:false, local:true, plan:initial(), started:null, linked:false, canLink:true,
  unreadable:false, pending:false, overlap:false, history:[],
};
function draw(view:TrackerView, language:string) {
  const saved = ['navigator','document'].map((name)=>[name,Object.getOwnPropertyDescriptor(globalThis,name)] as const);
  try {
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{language}});
    Object.assign(globalThis,{document:{ documentElement:{lang:''} }});
    return renderToStaticMarkup(<I18nProvider><TrackerPanel view={view} send={async()=>{throw new Error('Unexpected write');}} busy={false}/></I18nProvider>);
  } finally {
    for (const [name,descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis,name,descriptor);
      else Reflect.deleteProperty(globalThis,name);
    }
  }
}
for (const language of ['en','vi']) {
  const vi = language==='vi';
  test('Track is idle until explicitly started in '+language,()=>{
    const idle = draw(base,language);
    expect(idle).toContain('25:00');
    expect(idle).toContain('Pomodoro');
    expect(idle).toContain(vi?'Bấm giờ':'Stopwatch');
    const paused = draw({...base,plan:{...initial(),run:{since:null,id:'sample',linked:false,used:60000,starts:[1234],ends:[61234]}}},language);
    expect(paused).toContain('24:00');
    expect(paused).toContain(vi?'Tiếp tục':'Resume');
    expect(paused).toContain(vi?'Bỏ qua':'Skip');
    expect(paused).not.toContain(vi?'Bấm giờ':'Stopwatch');
  });
  test('unreadable history and pending credit offer explicit recovery in '+language,()=>{
    const bad = draw({...base,unreadable:true},language);
    expect(bad).toContain(vi?'Tạo lịch sử mới':'Start new history');
    expect(bad).not.toContain('Pomodoro');
    const pending = draw({...base,pending:true},language);
    expect(pending).toContain(vi?'Lưu riêng':'Keep separately');
    expect(pending).not.toContain('Pomodoro');
  });
}
