// PRO SCRIM YUMEO - máy chủ website (Node.js 18+, KHÔNG cần cài thư viện)
// Chạy:  node server.js          (mặc định cổng 3000, đổi bằng biến PORT, VD: set PORT=80)
// Trang:  /            website công khai
//         /dang-ky/<mã> trang đăng ký Team (ẩn, chỉ ai có link mới vào được; mã lấy ở Admin > Khung giờ & Link ĐK)
//         /admin        trang quản trị
// Dữ liệu: data/db.json (tự sao lưu mỗi ngày vào data/backups/, giữ 14 bản gần nhất)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname, DATA = path.join(ROOT, 'data'), DBF = path.join(DATA, 'db.json'), BK = path.join(DATA, 'backups');
const COLS = ['teams', 'packages', 'rentals', 'admins', 'logs', 'settings', 'syncq', 'schedule', 'gallery', 'highlights'];
const ADMIN0 = 'a6fd551abda7af762ab622470c80cb593c0b2bcbe6635d84643079f40c983db3'; // mật khẩu ban đầu (giống bản cũ) — đổi ngay sau khi đăng nhập
const SLOT0 = ['10:00', '13:00', '15:00', '18:00', '20:00', '22:00', '23:50', '01:40', '03:30'];
const MIN_P = 4, MAX_P = 6;
const UPL = new Map();

/* ---------- Lưu trữ ---------- */
fs.mkdirSync(BK, { recursive: true });
let db;
function seed() { return { teams: [], packages: [], rentals: [], logs: [], syncq: [], schedule: [], admins: [{ id: 'a1', username: 'adminyumeo', pass: ADMIN0, role: 'superadmin', createdAt: Date.now() }], settings: [{ id: 'main', siteName: 'PRO SCRIM YUMEO', warn: 7, botUrl: '', botToken: '', regKey: newKey(), regOpen: true }] }; }
function load() { try { db = JSON.parse(fs.readFileSync(DBF, 'utf8')); } catch (e) { if (fs.existsSync(DBF)) { console.error('db.json bị lỗi, đã đổi tên thành db.broken.json và tạo dữ liệu mới'); fs.renameSync(DBF, DBF.replace('.json', '.broken-' + Date.now() + '.json')); } db = seed(); save(); } for (const c of COLS) if (!Array.isArray(db[c])) db[c] = []; if (!db.admins.length) db.admins = seed().admins; if (!db.settings.length) db.settings = seed().settings; }
let lastBk = '';
function save() {
  const tmp = DBF + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, DBF);
  const d = cyc(); if (d !== lastBk) { lastBk = d; try { fs.copyFileSync(DBF, path.join(BK, 'db-' + d + '.json')); const L = fs.readdirSync(BK).filter(f => /^db-.*\.json$/.test(f)).sort(); L.slice(0, Math.max(0, L.length - 14)).forEach(f => fs.unlinkSync(path.join(BK, f))); } catch (e) { } }
}
const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
function newKey() { return crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || uid(); }
const settings = () => db.settings.find(s => s.id === 'main') || {};

/* ---------- Giờ Việt Nam ---------- */
const VN = () => new Date(Date.now() + 7 * 3600e3); // đọc bằng getUTC*
const isoU = d => d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
function cycDate() { const d = VN(); if (d.getUTCHours() < 6) d.setUTCDate(d.getUTCDate() - 1); d.setUTCHours(0, 0, 0, 0); return d; }
const cyc = () => isoU(cycDate());
const slOrd = t => { const [h, m] = String(t).split(':').map(Number); return (h < 6 ? h + 24 : h) * 60 + m; };
function slotPast(t) { const b = cycDate(), [h, m] = t.split(':').map(Number); return VN().getTime() >= Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + (h < 6 ? 1 : 0), h, m); }
const getSlots = () => (Array.isArray(settings().slots) ? settings().slots : SLOT0.map(t => ({ t, max: 12, boards: 1 }))).slice().sort((a, b) => slOrd(a.t) - slOrd(b.t));
const slotTeams = (t, date) => db.teams.filter(x => x.slot === t && x.date === date && x.status !== 'REJECTED').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

/* ---------- Phiên đăng nhập + giới hạn tần suất ---------- */
const sessions = new Map(); // token -> {id, exp}
const SES_MS = 7 * 24 * 3600e3;
const hashPw = p => crypto.createHash('sha256').update('tbm:' + p).digest('hex');
function cookies(req) { const o = {}; (req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); }); return o; }
function who(req) { const t = cookies(req).ys; const s = t && sessions.get(t); if (!s || s.exp < Date.now()) { if (s) sessions.delete(t); return null; } const a = db.admins.find(x => x.id === s.id); return a ? { ...a, token: t } : null; }
const hits = new Map();
function limited(key, max, ms) { const n = Date.now(), L = (hits.get(key) || []).filter(x => n - x < ms); L.push(n); hits.set(key, L); return L.length > max; }
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (!v.some(x => n - x < 3600e3)) hits.delete(k); for (const [k, s] of sessions) if (s.exp < n) sessions.delete(k); }, 600e3).unref();
const ipOf = req => String(req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress || '').trim();

/* ---------- Tiện ích HTTP ---------- */
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' };
function send(res, code, body, type, extra) { res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...(extra || {}) }); res.end(body); }
const json = (res, code, o, extra) => send(res, code, JSON.stringify(o === undefined ? null : o), null, extra);
const err = (res, code, m, field) => json(res, code, { error: m, field });
function body(req, limit) { return new Promise((ok, no) => { let n = 0; const ch = []; req.on('data', c => { n += c.length; if (n > limit) { no(Object.assign(new Error('Dữ liệu gửi lên quá lớn'), { code: 413 })); req.destroy(); } else ch.push(c); }); req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch).toString('utf8')) : {}); } catch (e) { no(Object.assign(new Error('Dữ liệu không hợp lệ'), { code: 400 })); } }); req.on('error', no); }); }
const strip = (c, o) => { if (!o) return o; if (c === 'admins') { const { pass, ...r } = o; return r; } return o; };
const LIMIT = { gallery: 60, highlights: 60 };
const logIt = (u, m) => { db.logs.push({ id: uid(), createdAt: Date.now(), t: Date.now(), u, m }); if (db.logs.length > 3000) db.logs = db.logs.slice(-3000); };

/* ---------- Trang HTML (gắn cờ chế độ máy chủ) ---------- */
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm' };
function page(res, file) { fs.readFile(path.join(ROOT, file), 'utf8', (e, h) => { if (e) return send(res, 500, 'Thiếu file ' + file, 'text/plain; charset=utf-8'); send(res, 200, h.replace('<head>', '<head><script>window.YM_API=1</script>'), 'text/html; charset=utf-8'); }); }
function asset(res, rel, req) { const f = path.normalize(path.join(ROOT, 'assets', rel)); if (!f.startsWith(path.join(ROOT, 'assets') + path.sep)) return send(res, 404, 'Not found', 'text/plain'); fs.stat(f, (e, st) => { if (e || !st.isFile()) return send(res, 404, 'Not found', 'text/plain'); const h = { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', 'Accept-Ranges': 'bytes', ...SEC }; const m = req && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); if (m && (m[1] || m[2])) { const a = m[1] ? +m[1] : Math.max(0, st.size - +m[2]), b = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1; if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); } res.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 }); return fs.createReadStream(f, { start: a, end: b }).pipe(res); } res.writeHead(200, { ...h, 'Content-Length': st.size }); fs.createReadStream(f).pipe(res); }); }

/* ---------- API công khai ---------- */
function pubSettings() { const s = settings(); return { id: 'main', siteName: s.siteName || 'PRO SCRIM YUMEO', logo: s.logo || '', warn: s.warn || 7, slots: getSlots(), regOpen: s.regOpen !== false, join: s.join || {}, music: s.music || {} }; }
function publicData() { const d = cyc(); return { ...pubSettings(), today: d, teams: db.teams.filter(t => t.date === d && t.slot && t.status !== 'REJECTED').map(t => ({ slot: t.slot, date: t.date, name: t.name, logo: t.logo || '', status: t.status, createdAt: t.createdAt })) }; }
function regInfo() { const d = cyc(); return { ok: true, open: settings().regOpen !== false, today: d, slots: getSlots().map(s => ({ ...s, n: slotTeams(s.t, d).length, past: slotPast(s.t) })) }; }
function register(b, ip) {
  const s = settings(), d = cyc();
  if (s.regOpen === false) return { code: 403, error: 'Đăng ký đang tạm đóng' };
  const slot = String(b.slot || ''), S = getSlots().find(x => x.t === slot);
  if (!S) return { code: 400, error: 'Vui lòng chọn khung giờ', field: 'slot' };
  if (slotPast(slot)) return { code: 400, error: 'Khung ' + slot + ' đã qua giờ, vui lòng chọn khung khác', field: 'slot' };
  const same = slotTeams(slot, d);
  if (same.length >= S.max * S.boards) return { code: 400, error: 'Khung ' + slot + ' đã đủ đội', field: 'slot' };
  const logo = String(b.logo || '');
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > 450000) return { code: 400, error: 'Logo không hợp lệ hoặc quá lớn', field: 'logo' };
  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40) return { code: 400, error: 'Tên Team cần 2–40 ký tự', field: 'name' };
  const code = String(b.code || '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9._-]{2,16}$/.test(code)) return { code: 400, error: 'Code Name 2–16 ký tự: chữ, số, . _ -', field: 'code' };
  if (same.some(x => String(x.code).toLowerCase() === code.toLowerCase())) return { code: 400, error: 'Code Name này đã có trong khung ' + slot, field: 'code' };
  const M = Array.isArray(b.members) ? b.members : [];
  if (M.length < MIN_P || M.length > MAX_P) return { code: 400, error: 'Đội hình cần ' + MIN_P + '–' + MAX_P + ' người', field: 'members' };
  const mem = [];
  for (let i = 0; i < M.length; i++) { const nm = String(M[i] && M[i].name || '').trim().replace(/\s+/g, ' ').slice(0, 24), id = String(M[i] && M[i].uid || '').trim(); if (!nm) return { code: 400, error: 'Thành viên ' + (i + 1) + ': chưa nhập tên in-game', field: 'members' }; if (!/^\d{5,15}$/.test(id)) return { code: 400, error: 'Thành viên ' + (i + 1) + ': ID game phải là 5–15 chữ số', field: 'members' }; mem.push({ name: nm, uid: id }); }
  if (new Set(mem.map(m => m.uid)).size < mem.length) return { code: 400, error: 'Có ID game bị nhập 2 lần', field: 'members' };
  const own = new Set(mem.map(m => m.uid));
  for (const t of same) { const hit = (t.members || []).find(m => own.has(m.uid)); if (hit) return { code: 400, error: 'ID ' + hit.uid + ' đã có trong Team khác ở khung ' + slot, field: 'members' }; }
  const t = { id: uid(), createdAt: Date.now(), name, code, logo, members: mem, slot, date: d, status: 'PENDING', ver: 1, sync: 'NONE', onBot: false, ip };
  db.teams.push(t); logIt('Khách', 'Đăng ký Team ' + code + ' (khung ' + slot + ')'); save();
  const pos = same.length + 1; return { code: 200, ok: true, slot, date: d, pos, board: Math.ceil(pos / S.max) };
}

/* ---------- API quản trị (cần đăng nhập) ---------- */
async function adminApi(req, res, parts, me) {
  const m = req.method, [c, id] = parts;
  const ro = me.role === 'viewer', sa = me.role === 'superadmin';
  if (parts[0] === 'dump' && m === 'GET') { const o = {}; for (const k of COLS) o[k] = k === 'admins' ? db[k].map(a => strip('admins', a)) : db[k]; return json(res, 200, o); }
  if (parts[0] === 'restore' && m === 'POST') { if (!sa) return err(res, 403, 'Chỉ Super Admin được khôi phục dữ liệu'); const o = await body(req, 40e6); const keepAdm = db.admins; for (const k of COLS) db[k] = Array.isArray(o[k]) ? o[k] : []; db.admins = db.admins.length ? db.admins.map(a => a.pass ? a : { ...a, pass: (keepAdm.find(x => x.id === a.id) || {}).pass || ADMIN0 }) : keepAdm; if (!db.settings.length) db.settings = seed().settings; logIt(me.username, 'Khôi phục dữ liệu'); save(); return json(res, 200, { ok: true }); }
  if (parts[0] === 'clear' && m === 'POST') { if (!sa) return err(res, 403, 'Chỉ Super Admin được xoá dữ liệu'); const o = await body(req, 1e5), keep = Array.isArray(o.keep) ? o.keep : []; for (const k of COLS) if (!keep.includes(k)) db[k] = []; if (!db.admins.length) db.admins = seed().admins; if (!db.settings.length) db.settings = seed().settings; save(); return json(res, 200, { ok: true }); }
  if (parts[0] !== 'db' && !COLS.includes(c)) return err(res, 404, 'Không có');
  const col = parts[0] === 'db' ? parts[1] : c, rid = parts[0] === 'db' ? parts[2] : id;
  if (!COLS.includes(col)) return err(res, 404, 'Không có bộ dữ liệu này');
  const L = db[col];
  if (m === 'GET') { if (rid) return json(res, 200, strip(col, L.find(x => x.id === rid) || null)); return json(res, 200, L.map(x => strip(col, x))); }
  if (ro && !(col === 'logs' && m === 'POST')) return err(res, 403, 'Tài khoản chỉ có quyền xem');
  if (col === 'admins') { const own = rid === me.id; if (!sa && !(m === 'PUT' && own)) return err(res, 403, 'Chỉ Super Admin được quản lý tài khoản'); }
  if (m === 'POST' && !rid) { const o = await body(req, 3e6); const n = { id: uid(), createdAt: Date.now(), ...o }; if (col === 'admins' && !n.pass) return err(res, 400, 'Thiếu mật khẩu'); if (LIMIT[col] && L.length >= LIMIT[col]) return err(res, 400, 'Tối đa ' + LIMIT[col] + ' ảnh, hãy xoá bớt'); if (col === 'gallery' && !/^data:image\/(jpeg|png|webp);base64,/.test(String(n.img || ''))) return err(res, 400, 'Ảnh không hợp lệ'); L.push(n); if (col === 'logs' && L.length > 3000) db.logs = L.slice(-3000); save(); return json(res, 200, strip(col, n)); }
  if (m === 'PUT' && rid) { let o = await body(req, 3e6); const i = L.findIndex(x => x.id === rid); if (i < 0) { if (col === 'settings') { L.push({ id: rid, ...o }); save(); return json(res, 200, L[L.length - 1]); } return json(res, 200, null); } if (col === 'admins' && !sa) o = { pass: o.pass }; delete o.id; L[i] = { ...L[i], ...o }; save(); return json(res, 200, strip(col, L[i])); }
  if (m === 'DELETE' && rid) { if (col === 'admins' && rid === me.id) return err(res, 400, 'Không thể xoá chính mình'); db[col] = L.filter(x => x.id !== rid); save(); return json(res, 200, { ok: true }); }
  return err(res, 405, 'Không hỗ trợ');
}

/* ---------- Bộ định tuyến ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), p = decodeURIComponent(u.pathname), m = req.method;
    if (p.startsWith('/api/')) {
      const parts = p.slice(5).split('/').filter(Boolean), ip = ipOf(req);
      if (m !== 'GET' && req.headers['content-type'] && !/application\/json/.test(req.headers['content-type'])) return err(res, 415, 'Sai định dạng');
      if (parts[0] === 'public' && m === 'GET') return json(res, 200, publicData());
      if (parts[0] === 'highlights' && m === 'GET' && !parts[1]) return json(res, 200, db.highlights.map(g => ({ id: g.id, title: g.title || '', url: g.url, createdAt: g.createdAt })));
      if (parts[0] === 'gallery' && m === 'GET' && !parts[1]) return json(res, 200, db.gallery.map(g => ({ id: g.id, img: g.img, cap: g.cap || '' })));
      if (parts[0] === 'reg' && parts[1]) {
        if (parts[1] !== settings().regKey) return err(res, 404, 'Link đăng ký không hợp lệ hoặc đã đổi');
        if (m === 'GET') return json(res, 200, regInfo());
        if (m === 'POST') { if (limited('reg:' + ip, 8, 600e3)) return err(res, 429, 'Bạn gửi quá nhiều lần, thử lại sau ít phút'); const r = register(await body(req, 700e3), ip); return json(res, r.code, r.code === 200 ? r : { error: r.error, field: r.field }); }
      }
      if (parts[0] === 'login' && m === 'POST') {
        if (limited('login:' + ip, 10, 600e3)) return err(res, 429, 'Đăng nhập sai quá nhiều lần, thử lại sau 10 phút');
        const o = await body(req, 1e4), a = db.admins.find(x => x.username === String(o.u || '') && x.pass === hashPw(String(o.p || '')));
        if (!a) return err(res, 401, 'Sai tài khoản hoặc mật khẩu');
        const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, { id: a.id, exp: Date.now() + SES_MS });
        const secure = req.socket.encrypted || /https/i.test(req.headers['x-forwarded-proto'] || '') || /https/i.test(req.headers['cf-visitor'] || '');
        return json(res, 200, { ok: true, user: { id: a.id, username: a.username, role: a.role } }, { 'Set-Cookie': `ys=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SES_MS / 1000}${secure ? '; Secure' : ''}` });
      }
      if (parts[0] === 'logout') { const t = cookies(req).ys; if (t) sessions.delete(t); return json(res, 200, { ok: true }, { 'Set-Cookie': 'ys=; Path=/; Max-Age=0' }); }
      const me = who(req);
      if (!me) { if (m === 'GET' && parts[0] === 'db' && parts[1] === 'settings' && parts[2] === 'main') return json(res, 200, pubSettings()); return err(res, 401, 'Chưa đăng nhập'); }
      if (parts[0] === 'me') return json(res, 200, { id: me.id, username: me.username, role: me.role });
      if (parts[0] === 'upload-music' && m === 'POST') {
        if (me.role === 'viewer') return err(res, 403, 'Tài khoản chỉ có quyền xem');
        const o = await body(req, 18e6);
        let nm = String(o.name || 'bai-hat.mp3').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
        if (!/\.(mp3|m4a|ogg|wav)$/.test(nm)) return err(res, 400, 'Chỉ nhận file .mp3, .m4a, .ogg, .wav');
        const buf = Buffer.from(String(o.data || ''), 'base64');
        if (buf.length < 1000) return err(res, 400, 'File rỗng hoặc lỗi');
        if (buf.length > 12e6) return err(res, 413, 'File quá lớn (tối đa khoảng 12 MB)');
        const dir = path.join(ROOT, 'assets', 'music'); fs.mkdirSync(dir, { recursive: true });
        let fn = nm, k = 1; while (fs.existsSync(path.join(dir, fn))) fn = nm.replace(/(\.[a-z0-9]+)$/, '-' + (++k) + '$1');
        fs.writeFileSync(path.join(dir, fn), buf);
        return json(res, 200, { path: 'assets/music/' + fn, size: buf.length });
      }
      if (parts[0] === 'upload-music-part' && m === 'POST') {
        // Tải lên theo từng phần nhỏ (<1MB/phần), ghi thẳng ra đĩa: nhạc dài bao nhiêu cũng được, không bị nginx/Cloudflare chặn
        if (me.role === 'viewer') return err(res, 403, 'Tài khoản chỉ có quyền xem');
        const o = await body(req, 2e6), id = String(o.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 24), i = +o.i, n = +o.n;
        if (!id || !(n >= 1 && n <= 20000) || !(i >= 0 && i < n)) return err(res, 400, 'Dữ liệu tải lên không hợp lệ');
        const dir = path.join(ROOT, 'assets', 'music'); fs.mkdirSync(dir, { recursive: true });
        const now = Date.now(); for (const [k, v] of UPL) if (now - v.t > 30 * 60e3) { UPL.delete(k); fs.unlink(v.tmp, () => {}); }
        let u = UPL.get(id);
        if (!u) { if (i !== 0) return err(res, 400, 'Thiếu phần đầu của file'); u = { t: now, tmp: path.join(dir, '.upload-' + id + '.part'), next: 0, size: 0 }; fs.writeFileSync(u.tmp, ''); UPL.set(id, u); }
        if (i !== u.next) { UPL.delete(id); fs.unlink(u.tmp, () => {}); return err(res, 400, 'Phần file không đúng thứ tự, hãy tải lại'); }
        const ch = Buffer.from(String(o.data || ''), 'base64'); fs.appendFileSync(u.tmp, ch); u.next++; u.size += ch.length; u.t = now;
        if (i < n - 1) return json(res, 200, { ok: true, part: i });
        UPL.delete(id);
        let nm = String(o.name || 'bai-hat.mp3').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
        if (!/\.(mp3|m4a|ogg|wav)$/.test(nm)) { fs.unlink(u.tmp, () => {}); return err(res, 400, 'Chỉ nhận file .mp3, .m4a, .ogg, .wav'); }
        if (u.size < 1000) { fs.unlink(u.tmp, () => {}); return err(res, 400, 'File rỗng hoặc lỗi'); }
        let fn = nm, k = 1; while (fs.existsSync(path.join(dir, fn))) fn = nm.replace(/(\.[a-z0-9]+)$/, '-' + (++k) + '$1');
        fs.renameSync(u.tmp, path.join(dir, fn));
        return json(res, 200, { path: 'assets/music/' + fn, size: u.size });
      }
      if (parts[0] === 'resolve' && m === 'GET') {
        // Giải link rút gọn TikTok (vm./vt./tiktok.com/t/) thành link đầy đủ có ID video
        let cur = u.searchParams.get('u') || '';
        const okHost = h => /(^|\.)tiktok\.com$/i.test(h);
        try {
          for (let k = 0; k < 6; k++) {
            const x = new URL(cur);
            if (!/^https?:$/.test(x.protocol) || !okHost(x.hostname)) return json(res, 200, { url: cur, resolved: false });
            if (/\/video\/\d+/.test(x.pathname)) return json(res, 200, { url: x.origin + x.pathname, resolved: true });
            const r = await fetch(x.href, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' }, signal: AbortSignal.timeout(8000) });
            const loc = r.headers.get('location');
            if (!loc) break;
            cur = new URL(loc, x.href).href;
          }
        } catch (e) { /* bỏ qua */ }
        return json(res, 200, { url: u.searchParams.get('u') || '', resolved: false });
      }
      return await adminApi(req, res, parts, me);
    }
    if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
    if (p === '/' || p === '/index.html' || /^\/dang-ky\/[\w-]+\/?$/.test(p)) return page(res, 'index.html');
    if (p === '/admin' || p === '/admin/' || p === '/admin.html') return page(res, 'admin.html');
    if (p.startsWith('/assets/')) return asset(res, p.slice(8), req);
    if (p === '/favicon.ico') return asset(res, 'favicon.png');
    return send(res, 404, '<!doctype html><meta charset="utf-8"><title>Không tìm thấy</title><p style="font:16px sans-serif;text-align:center;margin-top:20vh">Không tìm thấy trang. <a href="/">Về trang chủ</a></p>', 'text/html; charset=utf-8');
  } catch (e) { if (!res.headersSent) err(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, e.code ? e.message : 'Lỗi máy chủ'); if (!e.code) console.error(e); }
});

load();
server.listen(PORT, () => {
  const s = settings();
  console.log('\n  PRO SCRIM YUMEO đang chạy');
  console.log('  Website : http://localhost:' + PORT + '/');
  console.log('  Admin   : http://localhost:' + PORT + '/admin');
  console.log('  Link ĐK : http://localhost:' + PORT + '/dang-ky/' + s.regKey + '   (trên tên miền: https://<tên-miền>/dang-ky/' + s.regKey + ')\n');
});
