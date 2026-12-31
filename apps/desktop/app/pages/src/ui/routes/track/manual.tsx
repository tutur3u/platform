import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { Command, HistoryItem } from '../../../../../src/shared/time-tracker';
import { minute } from '../../../../../src/shared/pomodoro';
import { useI18n } from '../../i18n';
import { HabitDialog } from '../habits/dialog';

function localInput(at: number) {
  return new Date(at - new Date(at).getTimezoneOffset() * minute).toISOString().slice(0,16);
}
export function Manual({retry,row,conflict,remove,busy,close,send}:{
  retry?:()=>Promise<void>; row?:HistoryItem; conflict:boolean; remove:boolean; busy:boolean; close:()=>void; send:(action:Command)=>Promise<boolean>;
}) {
  const vi = useI18n().language === 'vi';
  const [start,from] = useState(()=>localInput(row?.manual?.start ?? Date.now()-25*minute));
  const [end,to] = useState(()=>localInput(row?.manual?.end ?? Date.now()));
  const [note,write] = useState(row?.manual?.note ?? '');
  const [refused,report] = useState(false);
  const [bad,invalid] = useState(false);
  const title = remove ? (vi?'Xóa phiên':'Delete entry') : row ? (vi?'Sửa phiên':'Edit entry') : (vi?'Thêm phiên':'Add entry');
  return <HabitDialog title={title} action={title} close={close} busy={busy}
    description={remove ? (vi?'Xóa vĩnh viễn phiên này khỏi lịch sử trên máy Mac?':'Permanently remove this entry from history on this Mac?') :
      (vi?'Chỉ lưu trong Track trên máy này. Không thể kiểm tra trùng giờ với tổng theo ngày hoặc nhật ký không có giờ.':'Saved only in Track on this Mac. Daily totals and logs without exact times can’t be checked for overlap.')}
    problem={conflict ? (vi?'Phiên này đã thay đổi. Sao chép ghi chú rồi mở lại.':'This entry changed. Copy your note and reopen it.') : refused ? (vi?'Kiểm tra thời gian trùng với phiên khác rồi thử lại.':'Check for overlapping sessions and try again.') : bad ? (vi?'Chọn từ 1 phút đến 24 giờ, kết thúc không muộn hơn hiện tại.':'Choose 1 minute to 24 hours ending no later than now.') : undefined}
    submit={(valid)=>{
      if (conflict) return;
      report(false);
      const a = new Date(start).getTime();
      const b = new Date(end).getTime();
      if (!remove && (!valid || !Number.isFinite(a) || !Number.isFinite(b) || localInput(a)!==start || localInput(b)!==end || b-a<minute || b-a>1440*minute || b>Date.now())) {
        invalid(true);
        return;
      }
      const action:Command = remove && row ? {type:'undo',linked:false,id:row.id} :
        {type:'manual',id:row?.id ?? null,start:a,end:b,note};
      void send(action).then((ok)=>{ if(ok) close(); else report(true); });
    }}>
    {retry && <div role="alert">{vi?'Không thể cập nhật.':'Could not update.'} <Button type="button" variant="outline" onClick={()=>void retry()}>{vi?'Thử lại':'Retry'}</Button></div>}
    {!remove && <>
      <label>{vi?'Bắt đầu':'Start'}<Input data-first="" type="datetime-local" required value={start} onChange={(e)=>from(e.target.value)}/></label>
      <label>{vi?'Kết thúc':'End'}<Input type="datetime-local" required value={end} onChange={(e)=>to(e.target.value)}/></label>
      <label>{vi?'Ghi chú':'Note'}<Input maxLength={500} value={note} onInput={(e)=>write(e.currentTarget.value)}/></label>
    </>}
  </HabitDialog>;
}
