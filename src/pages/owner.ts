import type { ClosureRow, PendingMember, PeriodStatus, ShiftRow, StaffRow } from '../db.js';
import { dateLabel, monthLabel } from '../flow/dates.js';
import { formatMinutes } from '../scheduler/time.js';
import type { AppSettings } from '../settings.js';
import { html, jsonScript, ownerNav, page } from './html.js';
import type { DayInfo } from './submit.js';

const STATUS_LABEL: Record<PeriodStatus, string> = { collecting: '受付中', drafted: '案あり（未確定）', published: '確定済み' };

// ---------------- ホーム ----------------

export function homePage(p: {
  token: string;
  open: { month: string; status: PeriodStatus } | null;
  submitted: string[];
  unsubmitted: string[];
  pendingCount: number;
  nextMonth: string;
}): Response {
  const m = p.open?.month;
  const body = html`
${p.pendingCount ? html`<div class="card">🔔 スタッフ登録待ちが <b>${p.pendingCount}</b> 人います → <a href="/owner/staff?t=${p.token}">スタッフ</a></div>` : ''}
<div class="card">
  <h2>いまの募集</h2>
  ${p.open
    ? html`<div><b>${monthLabel(p.open.month)}</b> <span class="badge">${STATUS_LABEL[p.open.status]}</span></div>
      <div class="muted">✅ 提出済み: ${p.submitted.join('、') || 'なし'}<br>⏳ 未提出: ${p.unsubmitted.join('、') || 'なし'}</div>
      <div class="row" style="margin-top:8px">
        <a class="btn" href="/owner/away?month=${m}&t=${p.token}">店主の不在日を入力</a>
        ${p.open.status === 'collecting'
          ? html`<button onclick="if(confirm('締切を待たずに、今の希望でシフト案を作りますか？'))api('/api/owner/generate',{month:'${m}'}).then(()=>location.href='/owner/review?month=${m}&t='+T)">今すぐシフト案を作る</button>
                 <button onclick="if(confirm('未提出の人に DM でリマインドしますか？'))api('/api/owner/remind',{month:'${m}'}).then(r=>alert('リマインドしました: '+(r.reminded.join('、')||'なし')))">未提出者にリマインド</button>`
          : html`<a class="btn primary" href="/owner/review?month=${m}&t=${p.token}">シフト案を確認する</a>`}
      </div>`
    : html`<div class="muted">受付中の募集はありません。ルール設定の「募集開始日」に自動で始まります。</div>`}
</div>
<div class="card">
  <h2>手動で募集を始める</h2>
  <div class="muted">自動の開始日を待たずに募集したいとき（初回など）に使います。チャンネルに案内が投稿されます。</div>
  <div class="row" style="margin-top:6px"><input type="month" id="openMonth" value="${p.nextMonth}">
  <button onclick="const mm=document.getElementById('openMonth').value;if(confirm(mm+' の募集を始めて、チャンネルに投稿しますか？'))api('/api/owner/open',{month:mm}).then(()=>location.reload())">募集を始める</button></div>
</div>`;
  return page('シフト管理', body, ownerNav(p.token, '/owner', m));
}

// ---------------- 不在日 ----------------

export function awayPage(p: { token: string; month: string; days: DayInfo[]; away: string[] }): Response {
  const body = html`
<div class="card"><b>${monthLabel(p.month)}</b> の店主が店にいない日（休憩を回せない日）を選んでください。
<div class="muted">この日は1人あたりの勤務を短く（初期値 6時間まで）して引き継ぎにします。穴ができても「店主が入る」は選べません。</div></div>
<div class="card"><div class="grid" id="days"></div></div>
<div class="sticky"><button class="primary" onclick="save()">保存する</button> <span id="msg" class="muted"></span></div>
<script>
const DAYS=${jsonScript(p.days)};const AWAY=new Set(${jsonScript(p.away)});
function render(){document.getElementById('days').innerHTML=DAYS.filter(d=>d.hours).map(d=>'<label class="row" style="color:inherit"><input type="checkbox" '+(AWAY.has(d.date)?'checked':'')+' onchange="this.checked?AWAY.add(\\''+d.date+'\\'):AWAY.delete(\\''+d.date+'\\')"> '+d.label+'</label>').join('')}
async function save(){await api('/api/owner/away',{month:${jsonScript(p.month)},dates:[...AWAY]});document.getElementById('msg').textContent='✅ 保存しました（シフト案に反映するには「作り直す」を押してください）'}
render();
</script>`;
  return page('店主の不在日', body, ownerNav(p.token, '/owner/away', p.month));
}

// ---------------- スタッフ ----------------

export interface SquareMemberOption {
  id: string;
  name: string;
}

function squareMemberField(name: string, members: SquareMemberOption[], value: string | null | undefined, emptyLabel: string) {
  if (!members.length) return html`<input name="${name}" value="${value ?? ''}" placeholder="Square 未設定">`;
  const known = members.some((m) => m.id === value);
  return html`<select name="${name}"><option value="">${emptyLabel}</option>
    ${members.map((m) => html`<option value="${m.id}" ${m.id === value ? 'selected' : ''}>${m.name}</option>`)}
    ${value && !known ? html`<option value="${value}" selected>${value}（Square に見つかりません）</option>` : ''}</select>`;
}

export function staffPage(p: { token: string; staff: StaffRow[]; pending: PendingMember[]; squareMembers: SquareMemberOption[] }): Response {
  const form = (s: Partial<StaffRow>, idx: string) => html`
<form class="staff-form" data-id="${s.id ?? ''}" onsubmit="event.preventDefault();saveStaff(this)">
  <div class="grid">
    <div><label>名前</label><input name="name" required value="${s.name ?? ''}"></div>
    <div><label>役割</label><select name="role"><option value="main" ${s.role === 'main' ? 'selected' : ''}>メイン</option><option value="sub" ${s.role !== 'main' ? 'selected' : ''}>サブ</option></select></div>
    <div><label>優先順位（小さいほど優先）</label><input name="priority" type="number" min="1" value="${s.priority ?? 1}"></div>
    <div><label>在籍</label><select name="active"><option value="1" ${s.active !== false ? 'selected' : ''}>在籍</option><option value="0" ${s.active === false ? 'selected' : ''}>退職・休止</option></select></div>
    <div><label>週の上限時間（任意）</label><input name="weeklyMaxHours" type="number" step="0.5" value="${s.weeklyMaxHours ?? ''}"></div>
    <div><label>週の目標下限（任意）</label><input name="weeklyMinHours" type="number" step="0.5" value="${s.weeklyMinHours ?? ''}"></div>
    <div><label>週の最大出勤日数（任意）</label><input name="maxDaysPerWeek" type="number" value="${s.maxDaysPerWeek ?? ''}"></div>
    <div><label>連勤の上限（任意）</label><input name="maxConsecutiveDays" type="number" value="${s.maxConsecutiveDays ?? ''}"></div>
    <div><label>時給（円）</label><input name="hourlyWage" type="number" value="${s.hourlyWage ?? ''}"></div>
    <div><label>Discord ユーザーID</label><input name="discordUserId" value="${s.discordUserId ?? ''}" id="dc-${idx}"></div>
    <div><label>Square のチームメンバー</label>${squareMemberField('squareTeamMemberId', p.squareMembers, s.squareTeamMemberId, '（未連携）')}</div>
  </div>
  <div style="margin-top:8px"><button class="primary">保存</button></div>
</form>`;

  const body = html`
${p.pending.length
  ? html`<div class="card"><h2>🔔 登録待ち</h2><div class="muted">Discord で「シフト提出」を押した、まだ登録されていない人です。</div>
    ${p.pending.map((m, i) => html`<details style="margin-top:8px"><summary><b>${m.displayName}</b> を登録する</summary>
      ${form({ name: m.displayName, discordUserId: m.discordUserId, role: 'sub', priority: 1, active: true }, `p${i}`)}
      <button class="danger" onclick="api('/api/owner/pending/delete',{discordUserId:'${m.discordUserId}'}).then(()=>location.reload())">登録しない（一覧から消す）</button></details>`)}</div>`
  : ''}
<div class="card"><h2>スタッフ一覧</h2>
  <table><tr><th>名前</th><th>役割</th><th>優先</th><th>状態</th><th>Discord</th></tr>
  ${p.staff.map((s) => html`<tr><td>${s.name}</td><td>${s.role === 'main' ? 'メイン' : 'サブ'}</td><td>${s.priority}</td>
    <td>${s.active ? html`<span class="badge ok">在籍</span>` : html`<span class="badge">退職・休止</span>`}</td>
    <td>${s.discordUserId ? '連携済み' : html`<span class="badge ng">未連携</span>`}</td></tr>`)}
  </table>
</div>
${p.staff.map((s, i) => html`<details class="card"><summary><b>${s.name}</b> を編集</summary>${form(s, `s${i}`)}</details>`)}
<details class="card"><summary><b>＋ スタッフを追加</b></summary>
  <div class="muted">Discord ユーザーIDが分からないときは、本人に Discord で「シフト提出」を押してもらうと「登録待ち」に出てきます。</div>
  ${form({ role: 'sub', priority: 1, active: true }, 'new')}
</details>
<script>
async function saveStaff(f){const d=Object.fromEntries(new FormData(f));d.id=f.dataset.id||null;await api('/api/owner/staff',d);location.reload()}
</script>`;
  return page('スタッフ', body, ownerNav(p.token, '/owner/staff'));
}

// ---------------- ルール設定 ----------------

export function settingsPage(p: {
  token: string;
  settings: AppSettings;
  closedDates: { date: string; note: string | null }[];
  squareMembers: SquareMemberOption[];
}): Response {
  const s = p.settings;
  const WD = ['日', '月', '火', '水', '木', '金', '土'];
  const body = html`
<form class="card" onsubmit="event.preventDefault();saveSettings(this)">
  <h2>募集のスケジュール（毎月）</h2>
  <div class="grid">
    <div><label>募集開始日</label><input name="collectOpenDay" type="number" min="1" max="28" value="${s.collectOpenDay}"></div>
    <div><label>リマインド日（カンマ区切り）</label><input name="reminderDays" value="${s.reminderDays.join(',')}"></div>
    <div><label>締切日</label><input name="deadlineDay" type="number" min="1" max="28" value="${s.deadlineDay}"></div>
  </div>
  <div class="muted">毎日9時に確認して、該当する日なら翌月分の募集開始・リマインド・シフト案作成を行います。全員の提出がそろったら締切前でも案を作ります。</div>
  <h2 style="margin-top:14px">営業時間（空欄 = 定休）</h2>
  <div class="grid">${s.businessHours.map((h, i) => html`<div><label>${WD[i]}曜</label><input name="bh${i}" placeholder="11:00-19:00" value="${h ?? ''}"></div>`)}</div>
  <h2 style="margin-top:14px">シフトの組み方</h2>
  <div class="grid">
    <div><label>引き継ぎの標準時刻（カンマ区切り）</label><input name="handoverPoints" value="${s.handoverPoints.join(',')}"></div>
    <div><label>店主不在日の1人の最長（時間）</label><input name="soloMaxHours" type="number" step="0.5" value="${s.soloMaxHours}"></div>
    <div><label>店主がいる日の1人の最長（時間）</label><input name="maxShiftHours" type="number" step="0.5" value="${s.maxShiftHours}"></div>
    <div><label>1シフトの最短（時間）</label><input name="minShiftHours" type="number" step="0.5" value="${s.minShiftHours}"></div>
    <div><label>週の始まり</label><select name="weekStartsOn">${WD.map((w, i) => html`<option value="${i}" ${i === s.weekStartsOn ? 'selected' : ''}>${w}曜</option>`)}</select></div>
  </div>
  <h2 style="margin-top:14px">Square</h2>
  <div class="grid"><div><label>店主のシフトも Square に登録する</label>${squareMemberField('squareOwnerTeamMemberId', p.squareMembers, s.squareOwnerTeamMemberId, '登録しない')}</div></div>
  ${p.squareMembers.length ? '' : html`<div class="muted">Square のアクセストークンが未設定です（docs/setup.md 参照）。</div>`}
  <div style="margin-top:10px"><button class="primary">保存</button></div>
</form>
<div class="card"><h2>臨時休業日</h2>
  ${p.closedDates.map((c) => html`<div class="row">${dateLabel(c.date)} ${c.note ?? ''} <button class="danger" onclick="api('/api/owner/closed/delete',{date:'${c.date}'}).then(()=>location.reload())">削除</button></div>`)}
  <div class="row" style="margin-top:6px"><input type="date" id="cd"><input id="cn" placeholder="メモ（年末年始など）">
  <button onclick="api('/api/owner/closed',{date:document.getElementById('cd').value,note:document.getElementById('cn').value}).then(()=>location.reload())">追加</button></div>
</div>
<script>
async function saveSettings(f){const d=Object.fromEntries(new FormData(f));const n=v=>Number(v);const list=v=>v.split(',').map(x=>x.trim()).filter(Boolean);
  await api('/api/owner/settings',{collectOpenDay:n(d.collectOpenDay),reminderDays:list(d.reminderDays).map(n),deadlineDay:n(d.deadlineDay),
    businessHours:[0,1,2,3,4,5,6].map(i=>d['bh'+i].trim()||null),handoverPoints:list(d.handoverPoints),
    soloMaxHours:n(d.soloMaxHours),maxShiftHours:n(d.maxShiftHours),minShiftHours:n(d.minShiftHours),weekStartsOn:n(d.weekStartsOn),squareOwnerTeamMemberId:(d.squareOwnerTeamMemberId||'').trim()||null});alert('保存しました')}
</script>`;
  return page('ルール設定', body, ownerNav(p.token, '/owner/settings'));
}

// ---------------- シフト案の確認・手直し ----------------

export interface ReviewGap {
  date: string;
  start: number;
  end: number;
  candidates: string[];
  ownerAway: boolean;
}

export function reviewPage(p: {
  token: string;
  month: string;
  status: PeriodStatus | null;
  days: DayInfo[];
  shifts: ShiftRow[];
  closures: ClosureRow[];
  gaps: ReviewGap[];
  staff: StaffRow[];
  ownerAway: string[];
  summary: { name: string; hours: number; days: number; wage: number | null }[];
}): Response {
  if (!p.status || p.status === 'collecting') {
    return page(
      'シフト案',
      html`<div class="card">${monthLabel(p.month)}のシフト案はまだありません。${p.status === 'collecting' ? 'ホームの「今すぐシフト案を作る」から作れます。' : ''}</div>`,
      ownerNav(p.token, '/owner/review', p.month),
    );
  }
  const staffOptions = [{ id: '', name: '店主' }, ...p.staff.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name }))];
  const totalWage = p.summary.reduce((a, s) => a + (s.wage ?? 0), 0);
  const body = html`
<div class="card">
  <div><b>${monthLabel(p.month)}</b> <span class="badge">${STATUS_LABEL[p.status]}</span>
    ${p.gaps.length ? html`<span class="badge ng">未決定の穴 ${p.gaps.length}件</span>` : html`<span class="badge ok">穴なし</span>`}</div>
  <table style="margin-top:8px"><tr><th>スタッフ</th><th>時間</th><th>日数</th><th>人件費見込み</th></tr>
  ${p.summary.map((s) => html`<tr><td>${s.name}</td><td>${s.hours}h</td><td>${s.days}日</td><td>${s.wage === null ? '-' : `¥${s.wage.toLocaleString()}`}</td></tr>`)}
  <tr><th>合計</th><th></th><th></th><th>¥${totalWage.toLocaleString()}</th></tr></table>
  <div class="row" style="margin-top:8px">
    <button onclick="if(confirm('いまの希望と不在日からシフト案を作り直します。手直しした内容は消えます。${p.status === 'published' ? '（確定済みのシフトは、次に Square に反映したときに Square からも削除されます）' : ''}よろしいですか？'))api('/api/owner/generate',{month:M}).then(()=>location.reload())">希望から作り直す</button>
  </div>
</div>
<div class="card" id="days"></div>
<div class="sticky">${p.status === 'published'
    ? html`<span class="badge ok">確定済み</span> <button class="primary" ${p.gaps.length ? 'disabled' : ''} onclick="if(confirm('手直しした内容を Square に反映し、チャンネルに再投稿しますか？'))doPublish()">変更を Square に反映して再投稿</button>`
    : html`<button class="primary" ${p.gaps.length ? 'disabled' : ''} onclick="if(confirm('このシフトで確定し、Square に登録してチャンネルに投稿しますか？'))doPublish()">確定して Square に登録・投稿</button>
      ${p.gaps.length ? html`<span class="muted">穴をすべて決めると確定できます</span>` : ''}`}</div>
<script>
const M=${jsonScript(p.month)};const DAYS=${jsonScript(p.days)};const SHIFTS=${jsonScript(p.shifts)};const CLOSURES=${jsonScript(p.closures)};
const GAPS=${jsonScript(p.gaps)};const STAFF=${jsonScript(staffOptions)};const AWAY=new Set(${jsonScript(p.ownerAway)});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function staffSel(sel){return '<select name="staff">'+STAFF.map(s=>'<option value="'+s.id+'"'+((s.id||null)===sel?' selected':'')+'>'+esc(s.name)+'</option>').join('')+'</select>'}
function render(){document.getElementById('days').innerHTML=DAYS.filter(d=>d.hours).map(d=>{
  const cls=d.wd===0?'sun':d.wd===6?'sat':'';const h=d.hours;
  const rows=SHIFTS.filter(s=>s.date===d.date).map(s=>'<div class="row" data-id="'+s.id+'" style="margin:3px 0">'+staffSel(s.staffId)+
    '<select name="start">'+timeOptions(h.start,h.end,s.start)+'</select>〜<select name="end">'+timeOptions(h.start,h.end,s.end)+'</select>'+
    '<button onclick="saveShift(this)">保存</button><button class="danger" onclick="delShift('+s.id+')">削除</button>'+(s.squareShiftId?'<span class="badge ok">Square 登録済み</span>':'')+'</div>').join('');
  const cl=CLOSURES.filter(c=>c.date===d.date).map(c=>'<div class="closure">休み '+fmt(c.start)+'–'+fmt(c.end)+' <button onclick="delClosure('+c.id+')">取り消し</button></div>').join('');
  const gp=GAPS.filter(g=>g.date===d.date).map(g=>'<div class="gap"><b>穴</b> '+fmt(g.start)+'–'+fmt(g.end)+' '+
    (g.ownerAway?'<span class="muted">（店主不在日）</span>':'<button onclick="fillOwner(\\''+g.date+'\\','+g.start+','+g.end+')">店主が入る</button>')+
    ' <button onclick="closeGap(\\''+g.date+'\\','+g.start+','+g.end+')">休みにする</button>'+
    (g.candidates.length?'<div class="muted">頼めそうな人: '+g.candidates.map(esc).join('、')+'</div>':'')+'</div>').join('');
  return '<div class="day" style="display:block"><div class="row"><span class="d '+cls+'">'+d.label+'</span>'+(AWAY.has(d.date)?'<span class="badge">店主不在</span>':'')+
    '<button style="margin-left:auto" onclick="addShift(\\''+d.date+'\\','+h.start+','+h.end+')">＋追加</button></div>'+rows+gp+cl+'</div>'}).join('')}
async function saveShift(btn){const r=btn.parentElement;const v=n=>r.querySelector('[name='+n+']').value;
  await api('/api/owner/shift/update',{id:Number(r.dataset.id),staffId:v('staff')||null,start:Number(v('start')),end:Number(v('end'))});location.reload()}
async function delShift(id){if(confirm('このシフトを削除しますか？')){await api('/api/owner/shift/delete',{id});location.reload()}}
async function addShift(date,s,e){await api('/api/owner/shift/add',{month:M,date,staffId:null,start:s,end:e});location.reload()}
async function fillOwner(date,s,e){await api('/api/owner/shift/add',{month:M,date,staffId:null,start:s,end:e});location.reload()}
async function closeGap(date,s,e){await api('/api/owner/closure/add',{month:M,date,start:s,end:e});location.reload()}
async function doPublish(){const r=await api('/api/owner/publish',{month:M});alert(r.message+(r.warnings.length?'\\n\\n注意:\\n'+r.warnings.join('\\n'):''));location.reload()}
async function delClosure(id){await api('/api/owner/closure/delete',{id});location.reload()}
render();
</script>`;
  return page('シフト案', body, ownerNav(p.token, '/owner/review', p.month));
}

export const fmtRange = (s: { start: number; end: number }) => `${formatMinutes(s.start)}–${formatMinutes(s.end)}`;
