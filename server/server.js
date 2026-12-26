"use strict";
/* =====================================================================
   HI-FI STATION — сервер. Без зависимостей: только встроенный Node.js.
   Роли:
     • «плеер»  — страница на ПК (localhost): играет музыку, считает спектр;
     • «пульт»  — страница на iPad: показывает спектр и управляет плеером.
   Сервер отдаёт ТОЛЬКО: папку интерфейса (ui) и папку с музыкой.
   Доступ — только из домашней сети (192.168.x.x, 10.x.x.x, 172.16-31.x.x).
   ===================================================================== */
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { spawn } = require("child_process");

/* ---------- настройки ---------- */
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const PORT = parseInt(arg("port", process.env.HIFI_PORT || "8080"), 10);
const MUSIC = path.resolve(arg("music", process.env.HIFI_MUSIC || path.join(os.homedir(), "Music")));
const UI = path.resolve(arg("ui", process.env.HIFI_UI || [path.join(__dirname, "ui"), path.join(__dirname, "..", "hifi-ui")].find(p => fs.existsSync(path.join(p, "index.html"))) || path.join(__dirname, "ui")));
const OPEN = args.includes("--open");

const AUDIO = { ".mp3": "audio/mpeg", ".flac": "audio/flac", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg",
  ".opus": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".webm": "audio/webm" };
const STATIC = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon" };

/* ---------- доступ только из локальной сети ---------- */
function isLocal(addr) {
  if (!addr) return false;
  addr = addr.replace(/^::ffff:/i, "");
  if (addr === "::1" || addr === "127.0.0.1") return true;
  if (/^127\./.test(addr) || /^10\./.test(addr) || /^192\.168\./.test(addr) || /^169\.254\./.test(addr)) return true;
  const m = /^172\.(\d+)\./.exec(addr); if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(addr) || /^fe80:/i.test(addr);
}
const isLoop = a => { a = (a || "").replace(/^::ffff:/i, ""); return a === "::1" || /^127\./.test(a); };
function sameOrigin(req) {           // защита от чужих сайтов, открытых в браузере на ПК
  const o = req.headers.origin; if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch (e) { return false; }
}

/* ---------- безопасный путь внутри папки ---------- */
function safeJoin(root, rel) {
  if (rel.indexOf("\0") >= 0 || rel.indexOf("\\") >= 0 || rel.indexOf(":") >= 0) return null;
  const full = path.resolve(root, "." + path.sep + rel);
  if (full !== root && full.indexOf(root + path.sep) !== 0) return null;
  return full;
}
function insideReal(root, full) {    // и после раскрытия ссылок (symlink) файл должен остаться внутри папки
  try { const r = fs.realpathSync(full), rr = fs.realpathSync(root); return r === rr || r.indexOf(rr + path.sep) === 0; } catch (e) { return false; }
}

/* ---------- каталог музыки ---------- */
let libCache = null, libTime = 0;
function scan() {
  if (libCache && Date.now() - libTime < 5000) return libCache;
  const out = [];
  (function walk(dir, rel, depth) {
    if (depth > 8 || out.length >= 20000) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true }));
    for (const e of ents) {
      if (e.name[0] === "." || e.name[0] === "$") continue;
      const r = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r, depth + 1);
      else if (e.isFile() && AUDIO[path.extname(e.name).toLowerCase()]) out.push(r);
    }
  })(MUSIC, "", 0);
  libCache = out; libTime = Date.now(); return out;
}

/* ---------- HTTP ---------- */
function send(res, code, body, type) {
  res.writeHead(code, { "Content-Type": type || "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}
function sendFile(req, res, full, type) {
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, "Не найдено");
    const h = { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    let start = 0, end = st.size - 1, code = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (m && (m[1] || m[2])) {
      if (m[1] === "") { start = Math.max(0, st.size - +m[2]); } else { start = +m[1]; if (m[2]) end = Math.min(end, +m[2]); }
      if (start > end || start >= st.size) { res.writeHead(416, { "Content-Range": "bytes */" + st.size }); return res.end(); }
      code = 206; h["Content-Range"] = "bytes " + start + "-" + end + "/" + st.size;
    }
    h["Content-Length"] = end - start + 1;
    res.writeHead(code, h);
    if (req.method === "HEAD") return res.end();
    const s = fs.createReadStream(full, { start, end });
    s.on("error", () => res.destroy()); res.on("close", () => s.destroy()); s.pipe(res);
  });
}
const server = http.createServer((req, res) => {
  if (!isLocal(req.socket.remoteAddress)) return send(res, 403, "Только для домашней сети");
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method Not Allowed");
  let p; try { p = decodeURIComponent(req.url.split("?")[0]); } catch (e) { return send(res, 400, "Bad request"); }
  if (p === "/api/library") return send(res, 200, JSON.stringify(scan()), "application/json; charset=utf-8");
  if (p.indexOf("/music/") === 0) {
    const rel = p.slice(7), type = AUDIO[path.extname(rel).toLowerCase()], full = type && safeJoin(MUSIC, rel);
    if (!full || !insideReal(MUSIC, full)) return send(res, 404, "Не найдено");
    return sendFile(req, res, full, type);
  }
  if (p === "/") p = "/index.html";
  const type = STATIC[path.extname(p).toLowerCase()], full = type && safeJoin(UI, p.slice(1));
  if (!full || !insideReal(UI, full)) return send(res, 404, "Не найдено");
  sendFile(req, res, full, type);
});

/* ---------- WebSocket (минимальная реализация, RFC 6455) ---------- */
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
function frame(op, data) {
  const n = data.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
    : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeUInt32BE(n, 6); return b; })();
  return Buffer.concat([h, data]);
}
class Client {
  constructor(sock) { this.sock = sock; this.buf = Buffer.alloc(0); this.frag = []; this.role = null; this.dead = false;
    sock.on("data", d => this.onData(d)); sock.on("close", () => this.close()); sock.on("error", () => this.close()); sock.setNoDelay(true); }
  send(data, binary) {
    if (this.dead) return;
    if (binary && this.sock.writableLength > 262144) return;      // медленный клиент: пропускаем кадр спектра
    this.sock.write(frame(binary ? 2 : 1, binary ? data : Buffer.from(data)));
  }
  close() { if (this.dead) return; this.dead = true; try { this.sock.destroy(); } catch (e) {} onClose(this); }
  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    if (this.buf.length > 1 << 20) return this.close();
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      const op = b[0] & 15, fin = !!(b[0] & 128), masked = !!(b[1] & 128); let len = b[1] & 127, o = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); o = 4; }
      else if (len === 127) { if (b.length < 10) return; len = b.readUInt32BE(6); o = 10; }
      if (!masked || len > 1 << 20) return this.close();
      if (b.length < o + 4 + len) return;
      const mask = b.slice(o, o + 4), pay = Buffer.from(b.slice(o + 4, o + 4 + len));
      for (let i = 0; i < pay.length; i++) pay[i] ^= mask[i & 3];
      this.buf = b.slice(o + 4 + len);
      if (op === 8) return this.close();
      if (op === 9) { this.sock.write(frame(10, pay)); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2) { this.frag = [pay]; this.fbin = op === 2; } else if (op === 0) this.frag.push(pay); else continue;
      if (fin) { const m = Buffer.concat(this.frag); this.frag = []; onMessage(this, m, this.fbin); }
    }
  }
}
server.on("upgrade", (req, sock) => {
  const ok = isLocal(req.socket.remoteAddress) && sameOrigin(req) && req.url.split("?")[0] === "/ws" && req.headers.upgrade && /websocket/i.test(req.headers.upgrade) && req.headers["sec-websocket-key"];
  if (!ok) { sock.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
  const acc = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + GUID).digest("base64");
  sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + acc + "\r\n\r\n");
  const c = new Client(sock); c.loop = isLoop(req.socket.remoteAddress); clients.add(c);
});

/* ---------- маршрутизация сообщений ---------- */
const clients = new Set();
let player = null, lastState = null, lastList = null;
const remotes = () => [...clients].filter(c => c.role === "remote");
function status() { const m = JSON.stringify({ t: "status", player: !!player, remotes: remotes().length });
  if (player) player.send(m); remotes().forEach(r => r.send(m)); }
function onClose(c) { clients.delete(c); if (c === player) { player = null; lastState = null; } if (c.role) status(); }
function onMessage(c, buf, binary) {
  if (!c.role) {                                        // первое сообщение: кто это
    let m; try { m = JSON.parse(buf.toString()); } catch (e) { return c.close(); }
    if (m.t !== "hello") return c.close();
    if (m.role === "player") {
      if (!c.loop) return c.close();                    // плеером может быть только страница на самом ПК
      if (player) { const old = player; player = null; old.close(); }
      player = c; c.role = "player";
    } else { c.role = "remote"; if (lastList) c.send(lastList); if (lastState) c.send(lastState); }
    return status();
  }
  if (c.role === "player") {
    if (binary) { remotes().forEach(r => r.send(buf, true)); return; }       // кадры спектра
    const s = buf.toString(); let t; try { t = JSON.parse(s).t; } catch (e) { return; }
    if (t === "state") lastState = s; else if (t === "list") lastList = s; else return;
    remotes().forEach(r => r.send(s));
  } else if (!binary && buf.length < 8192 && player) {                         // пульт → плеер
    let t; try { t = JSON.parse(buf.toString()).t; } catch (e) { return; }
    if (t === "cmd" || t === "set") player.send(buf.toString());
  }
}

/* ---------- запуск ---------- */
function lanAddrs() {
  const r = []; const n = os.networkInterfaces();
  Object.keys(n).forEach(k => n[k].forEach(a => { if (a.family === "IPv4" && !a.internal) r.push(a.address); }));
  return r;
}
function openPlayer() {
  const url = "http://localhost:" + PORT + "/";
  if (process.platform !== "win32") return;
  const pf = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const cands = [];
  pf.forEach(b => { cands.push(path.join(b, "Microsoft", "Edge", "Application", "msedge.exe"), path.join(b, "Google", "Chrome", "Application", "chrome.exe")); });
  const exe = cands.find(p => fs.existsSync(p));
  if (exe) {
    const prof = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "HiFiStation", "profile");
    // отдельный профиль + флаги: звук стартует без лишнего клика, окно не «засыпает» в фоне
    spawn(exe, ["--user-data-dir=" + prof, "--app=" + url, "--autoplay-policy=no-user-gesture-required", "--no-first-run",
      "--no-default-browser-check", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"], { detached: true, stdio: "ignore" }).unref();
  } else spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
}
server.on("error", e => {
  console.log(e.code === "EADDRINUSE" ? "\n  Порт " + PORT + " уже занят. Возможно, сервер уже запущен в другом окне." : "\n  Ошибка: " + e.message);
  process.exit(1);
});
server.listen(PORT, "0.0.0.0", () => {
  console.log("\n  ===== HI-FI STATION =====\n");
  console.log("  Папка с музыкой : " + MUSIC + (fs.existsSync(MUSIC) ? "  (файлов: " + scan().length + ")" : "  — ПАПКА НЕ НАЙДЕНА!"));
  console.log("  На ПК (плеер)   : http://localhost:" + PORT + "/");
  const ips = lanAddrs();
  console.log("  На iPad (пульт) : " + (ips.length ? ips.map(i => "http://" + i + ":" + PORT + "/").join("   или   ") : "не найден адрес Wi-Fi/сети"));
  console.log("\n  Окно плеера на ПК не закрывайте — там играет музыка.\n  Остановить сервер: закройте это окно.\n");
  if (OPEN) openPlayer();
});
