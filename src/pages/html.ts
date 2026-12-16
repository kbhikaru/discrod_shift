/** エスケープ付きの簡易テンプレート */
export class Raw {
  constructor(readonly value: string) {}
  toString() {
    return this.value;
  }
}

export const raw = (s: string) => new Raw(s);

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

function render(v: unknown): string {
  if (v instanceof Raw) return v.value;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return escape(String(v));
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0]!;
  values.forEach((v, i) => (out += render(v) + strings[i + 1]!));
  return raw(out);
}

/** <script> に埋め込む JSON */
export const jsonScript = (data: unknown) => raw(JSON.stringify(data).replace(/</g, '\\u003c'));

const CSS = `
:root{--bg:#faf7f2;--card:#fff;--ink:#2b2420;--sub:#7a6e66;--accent:#6b4a33;--accent2:#e9dfd3;--ok:#3d7a4f;--ng:#b3412f;--line:#e6ddd2}
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif;background:var(--bg);color:var(--ink);line-height:1.5}
header{background:var(--accent);color:#fff;padding:12px 16px}header h1{margin:0;font-size:18px}
nav{display:flex;gap:4px;flex-wrap:wrap;padding:8px 12px;background:var(--accent2)}nav a{color:var(--accent);text-decoration:none;padding:6px 10px;border-radius:6px;font-size:14px}nav a.on{background:var(--accent);color:#fff}
main{max-width:860px;margin:0 auto;padding:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;margin-bottom:12px}
h2{font-size:16px;margin:0 0 10px}.muted{color:var(--sub);font-size:13px}
button,.btn{font:inherit;border:1px solid var(--accent);background:#fff;color:var(--accent);border-radius:8px;padding:6px 12px;cursor:pointer;text-decoration:none;display:inline-block}
button.primary,.btn.primary{background:var(--accent);color:#fff}button.danger{border-color:var(--ng);color:var(--ng)}
button:disabled{opacity:.5}
input,select{font:inherit;padding:5px 6px;border:1px solid var(--line);border-radius:6px;background:#fff;max-width:100%}
label{display:block;font-size:13px;color:var(--sub);margin:6px 0 2px}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.day{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line)}
.day .d{width:78px;font-weight:600}.sun{color:#c0392b}.sat{color:#2c6fb7}
.seg{display:inline-flex;border:1px solid var(--accent);border-radius:8px;overflow:hidden}.seg button{border:0;border-radius:0;padding:6px 10px}.seg button.on{background:var(--accent);color:#fff}
.gap{border-left:4px solid var(--ng);padding:6px 8px;border-radius:6px;margin:4px 0;background:#fbeae6}
.closure{background:#f1f1f1;border-left:4px solid #999;padding:6px 8px;border-radius:6px;margin:4px 0}
.badge{font-size:12px;padding:1px 8px;border-radius:999px;background:var(--accent2);color:var(--accent)}.badge.ng{background:#fbeae6;color:var(--ng)}.badge.ok{background:#e5f2e8;color:var(--ok)}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border-bottom:1px solid var(--line);padding:6px;text-align:left}
.sticky{position:sticky;bottom:0;background:var(--bg);padding:10px 0;border-top:1px solid var(--line)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px}
details summary{cursor:pointer}
`;

/** ページ共通の JS: API 呼び出し */
const COMMON_JS = `
const T=new URLSearchParams(location.search).get('t');
async function api(path,body){const r=await fetch(path+'?t='+encodeURIComponent(T),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});const j=await r.json().catch(()=>({}));if(!r.ok){alert(j.error||'エラーが発生しました');throw new Error(j.error)}return j}
function fmt(m){return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')}
function timeOptions(from,to,sel){let s='';for(let m=from;m<=to;m+=30)s+='<option value="'+m+'"'+(m===sel?' selected':'')+'>'+fmt(m)+'</option>';return s}
`;

export function page(title: string, body: Raw, nav?: Raw): Response {
  const doc = html`<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title><style>${raw(CSS)}</style><script>${raw(COMMON_JS)}</script></head>
<body><header><h1>${title}</h1></header>${nav ?? ''}<main>${body}</main></body></html>`;
  return new Response(doc.value, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

export function ownerNav(token: string, current: string, month?: string): Raw {
  const q = (extra: Record<string, string> = {}) => `?${new URLSearchParams({ ...extra, t: token })}`;
  const m: Record<string, string> = month ? { month } : {};
  const items: [string, string, string][] = [
    ['/owner', 'ホーム', q()],
    ['/owner/review', 'シフト案', q(m)],
    ['/owner/away', '不在日', q(m)],
    ['/owner/staff', 'スタッフ', q()],
    ['/owner/settings', 'ルール設定', q()],
  ];
  return html`<nav>${items.map(([p, label, qs]) => html`<a href="${p + qs}" class="${p === current ? 'on' : ''}">${label}</a>`)}</nav>`;
}

export function errorPage(message: string, status = 400): Response {
  const res = page('シフト', html`<div class="card">${message}</div>`);
  return new Response(res.body, { status, headers: res.headers });
}
