// Portkey — mihomo 管理接口共享工具（popup / panel 共用）
let _state = null;

async function apiInit(state) {
  if (state) {
    _state = state;
    return _state;
  }
  const res = await chrome.runtime.sendMessage({ type: "getState" });
  if (!res || res.error) throw new Error((res && res.error) || "状态加载失败");
  _state = res.state;
  return _state;
}

function ctrl() {
  return (_state && _state.controller) || { url: "", secret: "" };
}

function mihomoBase() {
  return (ctrl().url || "").replace(/\/+$/, "");
}

async function mihomoFetch(method, path, body, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs || 20000);
  try {
    const opts = {
      method,
      headers: { Authorization: "Bearer " + (ctrl().secret || "") },
      signal: ctl.signal,
    };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(mihomoBase() + path, opts);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  } finally {
    clearTimeout(timer);
  }
}

function mihomoGet(path, timeoutMs) {
  return mihomoFetch("GET", path, undefined, timeoutMs);
}

function mihomoPut(path, body) {
  return mihomoFetch("PUT", path, body || {});
}

function mihomoDelete(path) {
  return mihomoFetch("DELETE", path);
}

// WebSocket 连接（mihomo 支持 ?token= 查询参数认证）
function mihomoWs(path) {
  const base = mihomoBase().replace(/^http/, "ws");
  return new WebSocket(base + path + "?token=" + encodeURIComponent(ctrl().secret || ""));
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + " B";
  const u = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n >= 100 ? 0 : 1) + " " + u[i];
}

function fmtSpeed(n) {
  return fmtBytes(n) + "/s";
}

function fmtTime(iso) {
  if (!iso || iso.indexOf("0001-") === 0) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtExpire(epoch) {
  if (!epoch) return "长期有效";
  const d = new Date(epoch * 1000);
  if (isNaN(d)) return "—";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} 到期`;
}

// ---------- 成员接入（配置链接）----------

// 快捷接入的配置链接路径（与 options.js 的 QUICK_PATH 一致）
const QUICK_PATH = "/api/member/config.json";

// 由配置链接反推 Hub 基址（末尾带 QUICK_PATH 时截断；否则为空）
function configLinkBase() {
  const c = (_state && _state.configLink) || { url: "", token: "" };
  if (c.url && c.url.endsWith(QUICK_PATH)) return c.url.slice(0, -QUICK_PATH.length);
  return "";
}

// 成员用量（Hub /api/member/usage.json；字段与 /api/member/me 一致 + used_bytes/quota_pct）
async function memberUsage() {
  const base = configLinkBase();
  if (!base) throw new Error("未配置成员接入（配置链接）");
  const token = (_state && _state.configLink && _state.configLink.token) || "";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(base + "/api/member/usage.json", {
      headers: token ? { Authorization: "Bearer " + token } : {},
      signal: ctl.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      /* 非 JSON */
    }
    if (!res.ok) throw new Error((data && data.error) || "HTTP " + res.status);
    return data;
  } finally {
    clearTimeout(timer);
  }
}
