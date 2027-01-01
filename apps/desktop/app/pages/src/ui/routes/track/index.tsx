import { Clock3, Pause, Play, RotateCcw, SkipForward, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { lengthOf, minute, remaining, validSettings, type Durations } from '../../../../../src/shared/pomodoro';
import type { Command, TrackerView, HistoryItem } from '../../../../../src/shared/time-tracker';
import { localDay } from '../../../../../src/shared/habits';
import { call } from '../../this-mac';
import { Manual } from './manual';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { HabitDialog } from '../habits/dialog';
import { wordsFor } from '../habits/amounts';
import { useNow, useTracker } from './use-tracker';

type Send = (action: Command) => Promise<boolean>;
const clock = (seconds: number) => {
  const pad = (n:number) => String(n).padStart(2,'0');
  const hours = Math.floor(seconds / 3600);
  return (hours ? pad(hours) + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
};
function words(vi: boolean) {
  return vi ? {
    manual:'Thủ công',focus:'Tập trung', short:'Nghỉ ngắn', long:'Nghỉ dài', cycles:'Số phiên trước khi nghỉ dài',
    timer:'Bấm giờ', start:'Bắt đầu', stop:'Dừng và lưu', cancel:'Hủy phiên', reset:'Đặt lại',
    pause:'Tạm dừng', resume:'Tiếp tục', skip:'Bỏ qua', link:'Ghi vào thói quen Tập trung',
    next:'Tiếp theo', linked:'Đã liên kết với Tập trung', here:'Chỉ trên máy Mac này',
    minutes:'phút', undo:'Hoàn tác', title:'Track', history:'Lịch sử',
    daily:'Tổng trong ngày', habit:'Tập trung', set:'Đã đặt tổng', replace:'Tạo lịch sử mới',
  } : {
    manual:'Manual entry',focus:'Focus', short:'Short break', long:'Long break', cycles:'Focus blocks before a long break',
    timer:'Stopwatch', start:'Start', stop:'Stop and save', cancel:'Discard session', reset:'Reset',
    pause:'Pause', resume:'Resume', skip:'Skip', link:'Log to the Focus habit',
    next:'Up next', linked:'Linked to Focus', here:'Only on this Mac',
    minutes:'min', undo:'Undo', title:'Track', history:'History',
    daily:'Daily total', habit:'Focus habit', set:'Total set', replace:'Start new history',
  };
}
export function Setup({ view, send, busy, close, mode, fromHabit=false }: {
  view:TrackerView; send:Send; busy:boolean; close:()=>void; mode:'start'|'begin'; fromHabit?:boolean;
}) {
  const vi = useI18n().language === 'vi';
  const t = words(vi);
  const [linked,link] = useState(fromHabit);
  const [values,edit] = useState<Record<keyof Durations,string>>(() => {
    const s = view.plan.settings;
    return {focus:String(s.focus),short:String(s.short),long:String(s.long),cycles:String(s.cycles)};
  });
  const [invalid,show] = useState(false);
  const pom = mode === 'begin';
  const config = pom && view.plan.phase === 'focus' && !view.plan.completed;
  const focus = !pom || view.plan.phase === 'focus';
  const title = pom ? 'Pomodoro · ' + t[view.plan.phase] : t.timer;
  return <HabitDialog title={title} close={close} busy={busy} action={t.start}
    description={pom ? (vi ? 'Tự bắt đầu mỗi phiên. Chỉ phiên tập trung hoàn thành mới được lưu.' : 'Start each phase yourself. Only completed focus blocks are saved.') :
      (vi ? 'Dừng sau ít nhất một phút để lưu.' : 'Stop after at least one minute to save.')}
    problem={invalid ? (vi ? 'Nhập số phút từ 1 đến 120 và số phiên từ 1 đến 12.' : 'Enter 1–120 whole minutes and 1–12 blocks.') : undefined}
    submit={(valid) => {
      const settings = Object.fromEntries(Object.entries(values).map(([key,value])=>[key,Number(value)]));
      if (!valid || !validSettings(settings)) { show(true); return; }
      const action:Command = pom ? {type:'begin', settings, linked:focus && linked} : {type:'start',linked};
      void send(action).then((ok) => { if (ok) close(); });
    }}>
    {config && <div className="grid grid-cols-2 gap-3">
      {(['focus','short','long','cycles'] as const).map((key) => <label key={key} className="grid content-end gap-1">
        {t[key]}{key !== 'cycles' && ' ('+t.minutes+')'}
        <Input required type="number" inputMode="numeric" data-first={key==='focus'?'':undefined}
          min={1} max={key==='cycles'?12:120} step={1} value={values[key]}
          onChange={(e)=>edit({...values,[key]:e.target.value})}/>
      </label>)}
    </div>}
    {pom && !config && <p>{lengthOf(view.plan)/minute} {t.minutes}</p>}
    {focus && view.canLink && <label data-focus-frame="" className="flex items-center gap-2 rounded-lg p-2">
      <input type="checkbox" checked={linked} onChange={(e)=>link(e.target.checked)}/>{t.link}
    </label>}
  </HabitDialog>;
}

export function TrackerPanel({view,send,busy,fromHabit=false}:{
  view:TrackerView; send:Send; busy:boolean; fromHabit?:boolean;
}) {
  const vi = useI18n().language === 'vi';
  const t = words(vi);
  const {plan,started} = view;
  const [mode,select] = useState<'begin'|'start'>();
  const [correction,correct] = useState(false);
  const [day,choose] = useState(()=>localDay(new Date()));
  const [minutes,enter] = useState('');
  const [bad,warn] = useState(false);
  const [confirm,ask] = useState<'replace'|'reset'|'cancel'>();
  const ordinary = started !== null;
  const now = useNow(ordinary || !!plan.run?.since);
  const seconds = ordinary ? Math.max(0,Math.floor((now-started)/1000)) : Math.ceil(remaining(plan,now)/1000);
  const phase = ordinary ? t.timer : t[plan.phase];
  const active = ordinary || !!plan.run;
  const paused = plan.run?.since === null;
  const idle = !active && !plan.completed && plan.phase === 'focus';
  const blocked = view.pending || view.unreadable;
  return <section className="grid justify-items-center gap-4 rounded-2xl border bg-card p-5 text-center">
    {view.overlap && <p role="status">{vi?'Phiên bấm giờ trùng nhau. Thời gian trùng chỉ được tính một lần.':'Two timers overlapped. Shared minutes count only once.'}</p>}
    {view.unreadable && <div className="grid gap-2" role="alert">
      {vi?'Không mở được lịch sử. Dữ liệu cũ vẫn còn.':'History could not be opened. The original file is unchanged.'}
      <Button variant="outline" disabled={busy} onClick={()=>ask('replace')}>{t.replace}</Button>
    </div>}
    {view.pending && <div className="grid gap-2" role="status">
      {vi?'Phiên đang chờ lưu (tối đa 120 ngày có phút tập trung). Hãy sửa nhật ký hoặc lưu riêng phiên này.':'This session is waiting to be saved (up to 120 focus days). Adjust the habit log or keep it separately.'}
      <Button disabled={busy} onClick={()=>void send({type:'keep'})}>{vi?'Lưu riêng':'Keep separately'}</Button>
    </div>}
    {(!blocked || ordinary) && <>
      <div className="flex items-center gap-2 font-medium" role="status"><Clock3 aria-hidden="true" className="size-4"/>
        {!active && t.next+' · '}{phase}
        {!ordinary && ' · '+(plan.phase==='long'?plan.settings.cycles:Math.min(plan.settings.cycles,plan.completed+(plan.phase==='focus'?1:0)))+'/'+plan.settings.cycles}
      </div>
      <div className="font-semibold text-5xl tracking-tight tabular-nums" role="timer">{clock(seconds)}</div>
      {!ordinary && <progress className="h-1.5 w-full max-w-xs accent-primary" aria-label={phase} max={lengthOf(plan)} value={lengthOf(plan)-remaining(plan,now)}/>}
      {active && <p className="text-muted-foreground text-sm">{view.linked?t.linked:t.here}</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {ordinary ? <>
          <Button disabled={busy||seconds<60} onClick={()=>void send({type:'stop'})}><Square/>{t.stop}</Button>
          {view.linked && seconds>=60 && <Button variant="outline" disabled={busy} onClick={()=>correct(true)}>{vi?'Sửa và lưu':'Correct and save'}</Button>}
          <Button variant="outline" disabled={busy} onClick={()=>ask('cancel')}>{t.cancel}</Button>
        </> : <>
          {plan.run ? <Button disabled={busy} onClick={()=>void send({type:paused?'resume':'pause'})}>
            {paused?<Play/>:<Pause/>}{paused?t.resume:t.pause}
          </Button> : <>
            <Button disabled={busy} onClick={()=>select('begin')}><Play/>{idle?'Pomodoro':t.start+' · '+phase}</Button>
            {!fromHabit && <Button variant="outline" disabled={busy} onClick={()=>select('start')}>{t.timer}</Button>}
          </>}
          {(plan.run || plan.phase!=='focus') && <Button variant="outline" disabled={busy} onClick={()=>void send({type:'skip'})}><SkipForward/>{t.skip}</Button>}
          {!idle && <Button variant="ghost" disabled={busy} onClick={()=>ask('reset')}><RotateCcw/>{t.reset}</Button>}
        </>}
      </div>
      {ordinary && seconds<60 && <p className="text-muted-foreground text-sm">{vi?'Có thể lưu sau một phút.':'Save after one minute.'}</p>}
    </>}
    {correction && <HabitDialog title={vi?'Sửa thời gian':'Correct time'} close={()=>correct(false)} busy={busy}
      description={vi?'Thay thời gian đang chạy bằng số phút thực tế trong ngày đã chọn.':'Replace this running session with the actual minutes worked on the selected day.'}
      problem={bad?(vi?'Kiểm tra ngày và số phút còn trống trong ngày.':'Check the day and available minutes for that day.'):undefined}
      submit={(valid)=>{
        if (!valid) return warn(true);
        void send({type:'correct',day,minutes:Number(minutes)}).then((ok)=>{if(ok) correct(false);else warn(true);});
      }}>
      <label>{vi?'Ngày':'Day'}<Input type="date" required value={day} onChange={(e)=>choose(e.target.value)} max={localDay(new Date())}/></label>
      <label>{t.minutes}<Input type="number" data-first="" required min={1} max={Math.min(1440,Math.floor(seconds/60))} value={minutes} onChange={(e)=>enter(e.target.value)}/></label>
    </HabitDialog>}
    {mode && <Setup {...{view,send,busy,mode,fromHabit}} close={()=>select(undefined)}/>}
    {confirm && <HabitDialog title={t[confirm]} close={()=>ask(undefined)} action={t[confirm]} busy={busy}
      description={confirm==='replace' ? (vi?'Lịch sử không đọc được sẽ bị thay thế vĩnh viễn. Thói quen không thay đổi.':'This permanently replaces the unreadable tracker history. Habits stay intact.') :
        (vi?'Thời gian chưa lưu sẽ bị xóa.':'Any unsaved time will be discarded.')}
      submit={()=>void send({type:confirm}).then((ok)=>{if(ok) ask(undefined);})}/>}
  </section>;
}

export function TimeTracker() {
  const tracker = useTracker();
  return <TrackerScreen key={tracker.scope} {...tracker}/>;
}
export function TrackerScreen({view,send,busy,failed,read}:ReturnType<typeof useTracker>) {
  const vi = useI18n().language === 'vi';
  const t = words(vi);
  const h = wordsFor(vi?'vi':'en');
  const [editor,open] = useState<{row?:HistoryItem; remove:boolean}>();
  const [onlineError,report] = useState(false);
  const [limit,more] = useState(20);
  return <Page className="mx-auto max-w-3xl space-y-5" steady>
    <header><h1 className="font-semibold text-xl">{t.title}</h1>
      <p className="text-muted-foreground text-sm">{view && (view.local ? h.onlyHere : `${h.account} · ${h.local}`)}</p>
    </header>
    {failed && <div role="alert">{vi?'Không thể cập nhật.':'Could not update.'} <Button variant="outline" onClick={()=>void read()}>{vi?'Thử lại':'Retry'}</Button></div>}
    {!view && !failed && <p role="status">{vi?'Đang mở…':'Opening…'}</p>}
    {view && <>
      {view.signedIn && <Button variant="outline" disabled={busy} onClick={async()=>report(!(await call('apps.onlineTrack')).ok)}>
        {vi?'Mở Track trực tuyến':'Open online Track'}
      </Button>}
      {onlineError && view.signedIn && <p role="alert">{vi?'Không mở được Track trực tuyến.':'Online Track is unavailable.'}</p>}
      <TrackerPanel key={view.revision} {...{view,send,busy}}/>
      {editor && <Manual retry={failed ? read : undefined} row={editor.row} conflict={!!editor.row && !view.history.some((r)=>r.id===editor.row?.id && r.manual?.note===editor.row?.manual?.note && r.manual?.start===editor.row?.manual?.start && r.manual?.end===editor.row?.manual?.end)} remove={editor.remove} close={()=>open(undefined)} {...{busy,send}}/>}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">{t.history}</h2>
        {!view.unreadable && <Button variant="outline" disabled={busy} onClick={()=>open({remove:false})}>{vi?'Thêm phiên':'Add entry'}</Button>}</div>
        <p className="text-muted-foreground text-sm">{vi?'Sau 1.000 phiên riêng, các phiên cũ hơn được cộng theo ngày.':'After 1,000 unlinked sessions, older ones are grouped into daily totals.'}</p>
        {!view.history.length && !view.unreadable && <p>{vi?'Chưa có phiên nào.':'No sessions yet.'}</p>}
        <ul className="divide-y">
          {view.history.slice(0,limit).map((row)=><li className="flex flex-wrap items-center gap-3 py-3" key={row.kind+row.id}>
            <div className="min-w-0 flex-1"><p>{t[row.kind]}</p>
              {row.manual && <p className="wrap-anywhere">{new Date(row.manual.start).toLocaleTimeString(vi?'vi-VN':'en-US')} – {new Date(row.manual.end).toLocaleTimeString(vi?'vi-VN':'en-US')} · {row.manual.note}</p>}
              <time className="text-muted-foreground text-sm" dateTime={row.day}>{new Date(row.day+'T12:00:00').toLocaleDateString(vi?'vi-VN':'en-US')}</time>
            </div>
            <span className="tabular-nums">{row.minutes} {t.minutes}</span>
            {row.manual && <>
            <Button variant="ghost" size="sm" disabled={busy} onClick={()=>open({row,remove:false})}>{vi?'Sửa':'Edit'}</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={()=>open({row,remove:true})}>{vi?'Xóa':'Delete'}</Button>
            </>}
            {row.undo && !row.manual && <Button variant="ghost" size="sm" disabled={busy} aria-label={t.undo+' · '+t[row.kind]+' · '+row.day+' · '+row.minutes+' '+t.minutes}
              onClick={()=>void send({type:'undo',id:row.id,linked:row.linked})}>{t.undo}</Button>}
          </li>)}
        </ul>
        {view.history.length>limit && <Button variant="outline" onClick={()=>more(limit+20)}>{vi?'Xem thêm':'Show more'}</Button>}
      </section>
    </>}
  </Page>;
}
