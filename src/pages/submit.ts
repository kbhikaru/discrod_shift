import { dateLabel, monthLabel } from '../flow/dates.js';
import { datesInMonth, weekdayOf } from '../scheduler/time.js';
import type { StoreSettings, TimeRange } from '../scheduler/types.js';
import { html, jsonScript, page } from './html.js';

export interface DayInfo {
  date: string;
  label: string;
  wd: number;
  hours: TimeRange | null;
}

export function monthDays(month: string, store: StoreSettings): DayInfo[] {
  const closed = new Set(store.closedDates);
  return datesInMonth(month).map((date) => ({
    date,
    label: dateLabel(date),
    wd: weekdayOf(date),
    hours: closed.has(date) ? null : store.businessHours[weekdayOf(date)],
  }));
}

/** スタッフの希望入力ページ */
export function submitPage(p: {
  staffName: string;
  month: string;
  days: DayInfo[];
  entries: Record<string, TimeRange>;
  submitted: boolean;
  editable: boolean;
}): Response {
  const body = html`
<div class="card">
  <div><b>${p.staffName}</b> さんの <b>${monthLabel(p.month)}</b> の希望</div>
  <div class="muted">入れる日は「終日」か「時間指定」を選んでください。何も選ばない日は「×（入れない）」になります。</div>
  ${p.submitted ? html`<div class="muted">✅ 提出済みです。締切までは何度でも修正できます。</div>` : ''}
  ${p.editable ? '' : html`<div class="badge ng">受付は終了しました（閲覧のみ）</div>`}
</div>
<div class="card">
  <div class="row" style="margin-bottom:6px">
    <span class="muted">まとめて:</span>
    <button type="button" onclick="bulk('all')">全部 終日</button>
    <button type="button" onclick="bulk('weekday')">平日だけ 終日</button>
    <button type="button" onclick="bulk('weekend')">土日だけ 終日</button>
    <button type="button" onclick="bulk('none')">全部 ×</button>
  </div>
  <div id="days"></div>
</div>
<div class="sticky"><button class="primary" id="save" onclick="save()" ${p.editable ? '' : 'disabled'}>この内容で提出する</button> <span id="msg" class="muted"></span></div>
<script>
const DAYS=${jsonScript(p.days)};const E=${jsonScript(p.entries)};const EDITABLE=${jsonScript(p.editable)};
function modeOf(d){const e=E[d.date];if(!e)return'none';return(e.start===d.hours.start&&e.end===d.hours.end)?'full':'time'}
function render(){document.getElementById('days').innerHTML=DAYS.map(d=>{
  const cls=d.wd===0?'sun':d.wd===6?'sat':'';
  if(!d.hours)return '<div class="day"><span class="d '+cls+'">'+d.label+'</span><span class="muted">休業日</span></div>';
  const m=modeOf(d),e=E[d.date]||d.hours;
  const b=(k,l)=>'<button type="button" class="'+(m===k?'on':'')+'" onclick="setMode(\\''+d.date+'\\',\\''+k+'\\')" '+(EDITABLE?'':'disabled')+'>'+l+'</button>';
  let t='';if(m==='time')t='<select onchange="setTime(\\''+d.date+'\\',\\'start\\',this.value)">'+timeOptions(d.hours.start,d.hours.end-60,e.start)+'</select>〜<select onchange="setTime(\\''+d.date+'\\',\\'end\\',this.value)">'+timeOptions(d.hours.start+60,d.hours.end,e.end)+'</select>';
  return '<div class="day"><span class="d '+cls+'">'+d.label+'</span><span class="seg">'+b('none','×')+b('full','終日')+b('time','時間指定')+'</span>'+t+'</div>'}).join('')}
function setMode(date,k){const d=DAYS.find(x=>x.date===date);if(k==='none')delete E[date];else if(k==='full')E[date]={...d.hours};else E[date]=E[date]&&modeOf(d)==='time'?E[date]:{start:d.hours.start,end:d.hours.start+360>d.hours.end?d.hours.end:d.hours.start+360};render()}
function setTime(date,k,v){E[date][k]=Number(v);render()}
function bulk(kind){for(const d of DAYS){if(!d.hours)continue;const we=d.wd===0||d.wd===6;
  if(kind==='none')delete E[d.date];else if(kind==='all'||(kind==='weekday'&&!we)||(kind==='weekend'&&we))E[d.date]={...d.hours}}render()}
async function save(){for(const[k,v]of Object.entries(E)){if(v.end<=v.start){alert(k+' の時間を確認してください');return}}
  document.getElementById('save').disabled=true;
  try{await api('/api/submit',{month:${jsonScript(p.month)},entries:E});document.getElementById('msg').textContent='✅ 提出しました（'+Object.keys(E).length+'日）。締切までは修正できます。'}
  finally{document.getElementById('save').disabled=false}}
render();
</script>`;
  return page('シフト希望の入力', body);
}
