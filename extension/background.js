// Portkey — MV3 service worker
// 职责：PAC 代理生成与下发、状态持久化、图标状态同步

// ========== 代理认证（必须最先注册：MV3 服务进程懒启动，晚一分注册就多一分启动竞速）==========
let authCache = null; // {host, port, username, password}
let authHandlerStatus = "未注册";
const authAttempts = new Map();

function refreshAuthCache(state) {
  const p = (state && state.proxy) || {};
  authCache = {
    host: String(p.host || "").toLowerCase(),
    port: String(p.port || ""),
    username: String(p.username || ""),
    password: String(p.password || ""),
  };
}

// 仅处理代理认证（isProxy），网站自身的 HTTP 认证不受影响。
// 快路径同步命中缓存（浏览器等待应答有时限）；凭据错误最多自动尝试 2 次后交回默认弹窗。
function handleAuthRequired(details, callback) {
  if (!details.isProxy) {
    callback({ cancel: false });
    return;
  }
  const ch = details.challenger || {};
  const chHost = String(ch.host || "").toLowerCase();
  const chPort = String(ch.port || "");
  const tries = (authAttempts.get(details.requestId) || 0) + 1;
  authAttempts.set(details.requestId, tries);
  if (authAttempts.size > 300) authAttempts.clear();

  const c = authCache;
  if (c && c.username && chHost === c.host && chPort === c.port && tries <= 2) {
    callback({ authCredentials: { username: c.username, password: c.password } });
    return;
  }
  getState()
    .then((state) => {
      const p = state.proxy;
      const match =
        p.host &&
        chHost === String(p.host).toLowerCase() &&
        chPort === String(p.port);
      if (match && p.username && tries <= 2) {
        callback({
          authCredentials: { username: p.username, password: p.password || "" },
        });
      } else {
        callback({ cancel: false });
      }
    })
    .catch(() => callback({ cancel: false }));
}

try {
  chrome.webRequest.onAuthRequired.addListener(
    handleAuthRequired,
    { urls: ["<all_urls>"] },
    ["asyncBlocking"]
  );
  authHandlerStatus = "ok";
} catch (e) {
  authHandlerStatus =
    "注册失败（请重载插件并确认已授予 webRequestAuthProvider 权限）: " +
    ((e && e.message) || e);
}

const DEFAULTS = {
  mode: "close", // always | smarty | close
  proxy: { scheme: "http", host: "", port: "", username: "", password: "" },
  servers: [],
  rules: [],
  controller: {
    url: "",
    secret: "",
    testUrl: "https://www.google.com/generate_204",
  },
  configLink: { url: "", token: "" },
  // 配置源的节点面板端点（portkey-config-v1 的可选 nodes 字段；无则面板走管理接口）
  nodeApi: { url: "", healthcheckUrl: "" },
};

const ICONS = {
  always: {
    16: "icons/icon16-green.png",
    48: "icons/icon48-green.png",
    128: "icons/icon128-green.png",
  },
  smarty: {
    16: "icons/icon16-blue.png",
    48: "icons/icon48-blue.png",
    128: "icons/icon128-blue.png",
  },
  close: {
    16: "icons/icon16-grey.png",
    48: "icons/icon48-grey.png",
    128: "icons/icon128-grey.png",
  },
};

// ---------- 状态 ----------

async function getState() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  const state = {
    mode: stored.mode || DEFAULTS.mode,
    proxy: normalizeProxy(stored.proxy),
    servers: Array.isArray(stored.servers)
      ? stored.servers.map((s) => normalizeProxy(s, s.name))
      : [],
    rules: Array.isArray(stored.rules) ? stored.rules.map(normalizeDomain).filter(Boolean) : [],
    controller: normalizeController(stored.controller),
    configLink: normalizeConfigLink(stored.configLink),
    nodeApi: normalizeNodeApi(stored.nodeApi),
    authHandlerStatus,
  };
  refreshAuthCache(state);
  return state;
}

function normalizeConfigLink(c) {
  return {
    url: String((c && c.url) || "").trim().replace(/\/+$/, ""),
    token: String((c && c.token) || "").trim(),
  };
}

function normalizeNodeApi(n) {
  return {
    url: String((n && n.url) || "").trim().replace(/\/+$/, ""),
    healthcheckUrl: String((n && (n.healthcheck_url || n.healthcheckUrl)) || "").trim().replace(/\/+$/, ""),
  };
}

function normalizeController(c) {
  return {
    url: String((c && c.url) || "").trim().replace(/\/+$/, ""),
    secret: String((c && c.secret) || "").trim(),
    testUrl: String((c && c.testUrl) || "").trim(),
  };
}

function normalizeProxy(p, name) {
  return {
    name: name || (p && p.name) || "",
    scheme: p && p.scheme === "https" ? "https" : "http",
    host: String((p && p.host) || "").trim(),
    port: String((p && p.port) || "").trim(),
    username: String((p && p.username) || "").trim(),
    password: String((p && p.password) || ""),
    // 来源标记："" = 手动添加，"link" = 配置链接导入（刷新时整批替换）
    source: String((p && p.source) || ""),
    // 配置源可选标注的线路归属（节点面板按此定位，纯数字）
    box_id: p && p.box_id !== undefined && p.box_id !== null && p.box_id !== "" ? Number(p.box_id) : 0,
  };
}

function normalizeDomain(input) {
  if (!input) return "";
  let d = String(input).trim().toLowerCase();
  d = d.replace(/^https?:\/\//, "");
  d = d.split("/")[0];
  d = d.split(":")[0];
  d = d.replace(/^\*\.+/, "");
  d = d.replace(/^\.+/, "");
  d = d.replace(/\.+$/, "");
  return d;
}

function isValidProxy(p) {
  if (!p || !p.host || !p.port) return false;
  if (/\s/.test(p.host)) return false;
  const port = Number(p.port);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

// ---------- PAC 生成 ----------

function buildPacScript(state) {
  const proxy = normalizeProxy(state.proxy);
  const directive =
    (proxy.scheme === "https" ? "HTTPS " : "PROXY ") + proxy.host + ":" + proxy.port;

  const localExclusions = [
    'shExpMatch(h, "127.*")',
    'shExpMatch(h, "10.*")',
    'shExpMatch(h, "192.168.*")',
  ];
  for (let i = 16; i <= 31; i++) {
    localExclusions.push(`shExpMatch(h, "172.${i}.*")`);
  }

  const lines = [];
  lines.push("function FindProxyForURL(url, host) {");
  lines.push('  var D = "DIRECT";');
  lines.push(`  var P = ${JSON.stringify(directive)};`);
  lines.push("  var h = host.toLowerCase();");
  lines.push('  if (h.charAt(h.length - 1) === ".") { h = h.substring(0, h.length - 1); }');
  lines.push("  if (isPlainHostName(h)) return D;");
  for (const cond of localExclusions) {
    lines.push(`  if (${cond}) return D;`);
  }
  // 代理服务器自身不走代理，避免环路
  lines.push(`  if (h === ${JSON.stringify(proxy.host.toLowerCase())}) return D;`);

  if (state.mode === "smarty") {
    const rules = state.rules.map(normalizeDomain).filter(Boolean);
    lines.push(`  var rules = ${JSON.stringify(rules)};`);
    lines.push("  for (var i = 0; i < rules.length; i++) {");
    lines.push("    var d = rules[i];");
    lines.push(
      "    if (h === d || (h.length > d.length && h.substring(h.length - d.length - 1) === '.' + d)) return P;"
    );
    lines.push("  }");
    lines.push("  return D;");
  } else {
    lines.push("  return P;");
  }
  lines.push("}");
  return lines.join("\n");
}

// ---------- 应用代理设置 ----------

function setChromeProxy(value) {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.set({ value, scope: "regular" }, () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
}

function clearChromeProxy() {
  return new Promise((resolve, reject) => {
    chrome.proxy.settings.clear({ scope: "regular" }, () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
}

async function updateIcon(mode) {
  try {
    await chrome.action.setIcon({ path: ICONS[mode] || ICONS.close });
  } catch (e) {
    // 图标更新失败不影响代理功能
  }
}

async function applyProxy(state) {
  let mode = state.mode;
  if (mode !== "close" && !isValidProxy(state.proxy)) {
    mode = "close";
    await chrome.storage.local.set({ mode: "close" });
    state = { ...state, mode: "close" };
  }

  if (mode === "close") {
    await clearChromeProxy();
  } else {
    await setChromeProxy({
      mode: "pac_script",
      pacScript: { data: buildPacScript(state) },
    });
  }
  await updateIcon(mode);
  return state;
}

// ---------- 业务操作 ----------

async function setMode(mode) {
  if (!["always", "smarty", "close"].includes(mode)) {
    throw new Error("无效的代理模式");
  }
  const state = await getState();
  if (mode !== "close" && !isValidProxy(state.proxy)) {
    throw new Error("请先在设置中配置代理服务器");
  }
  await chrome.storage.local.set({ mode });
  return applyProxy({ ...state, mode });
}

async function setProxy(proxy) {
  const p = normalizeProxy(proxy);
  if (p.host && !isValidProxy(p)) {
    throw new Error("代理地址或端口无效");
  }
  const state = await getState();
  await chrome.storage.local.set({ proxy: p });
  return applyProxy({ ...state, proxy: p });
}

async function addRule(domain) {
  const d = normalizeDomain(domain);
  if (!d) throw new Error("域名无效");
  const state = await getState();
  if (!state.rules.includes(d)) {
    state.rules.push(d);
    await chrome.storage.local.set({ rules: state.rules });
    if (state.mode === "smarty") await applyProxy(state);
  }
  return state;
}

async function removeRule(domain) {
  const d = normalizeDomain(domain);
  const state = await getState();
  state.rules = state.rules.filter((r) => r !== d);
  await chrome.storage.local.set({ rules: state.rules });
  if (state.mode === "smarty") await applyProxy(state);
  return state;
}

async function setRules(rules) {
  const state = await getState();
  const seen = new Set();
  state.rules = (Array.isArray(rules) ? rules : [])
    .map(normalizeDomain)
    .filter((d) => d && !seen.has(d) && seen.add(d));
  await chrome.storage.local.set({ rules: state.rules });
  if (state.mode === "smarty") await applyProxy(state);
  return state;
}

async function addServer(server) {
  const s = normalizeProxy(server);
  if (!isValidProxy(s)) throw new Error("代理地址或端口无效");
  const state = await getState();
  state.servers.push(s);
  await chrome.storage.local.set({ servers: state.servers });
  return state;
}

async function updateServer(index, server) {
  const s = normalizeProxy(server);
  if (!isValidProxy(s)) throw new Error("代理地址或端口无效");
  const state = await getState();
  if (index < 0 || index >= state.servers.length) throw new Error("线路不存在");
  const old = state.servers[index];
  const isActive =
    state.proxy.host === old.host &&
    state.proxy.port === old.port &&
    state.proxy.scheme === old.scheme;
  state.servers[index] = s;
  await chrome.storage.local.set({ servers: state.servers });
  // 若被编辑的正是当前生效线路，同步刷新生效代理
  if (isActive) {
    state.proxy = s;
    await chrome.storage.local.set({ proxy: s });
    return applyProxy(state);
  }
  return state;
}

async function removeServer(index) {
  const state = await getState();
  if (index < 0 || index >= state.servers.length) throw new Error("线路不存在");
  state.servers.splice(index, 1);
  await chrome.storage.local.set({ servers: state.servers });
  return state;
}

async function activateServer(index) {
  const state = await getState();
  if (index < 0 || index >= state.servers.length) throw new Error("线路不存在");
  const s = state.servers[index];
  state.proxy = s;
  await chrome.storage.local.set({ proxy: s });
  return applyProxy(state);
}

async function setController(controller) {
  const c = normalizeController(controller);
  if (c.url && !/^https?:\/\//i.test(c.url)) {
    throw new Error("管理接口地址需以 http(s):// 开头");
  }
  await chrome.storage.local.set({ controller: c });
  return getState();
}

// ---------- 配置链接（portkey-config-v1 远程配置导入） ----------

function normalizeRemoteProfile(p) {
  return normalizeProxy(
    {
      scheme: p && p.scheme === "https" ? "https" : "http",
      host: String((p && (p.server || p.host)) || "").trim(),
      port: String((p && p.port) || "").trim(),
      username: String((p && p.username) || ""),
      password: String((p && p.password) || ""),
      box_id: p && p.box_id,
      source: "link",
    },
    String((p && p.name) || "").trim()
  );
}

async function setConfigLink(configLink) {
  const c = normalizeConfigLink(configLink);
  if (c.url && !/^https?:\/\//i.test(c.url)) {
    throw new Error("配置链接地址需以 http(s):// 开头");
  }
  await chrome.storage.local.set({ configLink: c });
  return getState();
}

// 拉取配置链接并同步线路：导入条目（source=link）整批替换，手动条目保留
async function importConfigLink() {
  const state = await getState();
  const link = state.configLink;
  if (!link.url) throw new Error("请先填写配置链接地址");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  let data;
  try {
    const res = await fetch(link.url, {
      headers: link.token ? { Authorization: "Bearer " + link.token } : {},
      signal: ctl.signal,
    });
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (e) {
      /* 非 JSON 响应 */
    }
    if (!res.ok) throw new Error((body && body.error) || "HTTP " + res.status);
    data = body;
  } finally {
    clearTimeout(timer);
  }
  if (!data || Number(data.version) !== 1 || !Array.isArray(data.profiles)) {
    throw new Error("配置格式无效（需要 portkey-config-v1）");
  }
  const imported = [];
  const seen = new Set();
  for (const p of data.profiles) {
    const s = normalizeRemoteProfile(p);
    if (!s.name || !isValidProxy(s) || seen.has(s.name)) continue;
    seen.add(s.name);
    imported.push(s);
  }
  const manual = state.servers.filter((s) => s.source !== "link");
  const servers = [...manual, ...imported];
  // 当前生效线路若属于导入来源（或同名/同地址），同步刷新凭据
  const active = state.proxy;
  let proxy = active;
  const match =
    imported.find((s) => s.name && s.name === active.name) ||
    imported.find((s) => s.host === active.host && s.port === active.port);
  if (match) proxy = match;
  // 可选 nodes 端点（portkey-config-v1）：节点面板直选数据源，携带同一访问令牌
  const nodeApi = normalizeNodeApi(data.nodes || {});
  await chrome.storage.local.set({ servers, proxy, nodeApi });
  return applyProxy({ ...state, servers, proxy, nodeApi });
}

// ---------- 配置源节点面板（nodes 端点；无则调用方回落管理接口） ----------

async function sourceNodesFetch(path, body) {
  const state = await getState();
  const base = state.nodeApi.url;
  if (!base) throw new Error("配置源未提供节点端点");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const opts = {
      method: body === undefined ? "GET" : "POST",
      headers: state.configLink.token
        ? { Authorization: "Bearer " + state.configLink.token }
        : {},
      signal: ctl.signal,
    };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(base + path, opts);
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

async function getSourceNodes() {
  return sourceNodesFetch("");
}

async function setSourceNode(boxId, node) {
  return sourceNodesFetch("", { box_id: boxId, node: node || "" });
}

async function sourceNodesHealthcheck(boxId) {
  const state = await getState();
  if (!state.nodeApi.healthcheckUrl) return getSourceNodes();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 65000);
  try {
    const res = await fetch(state.nodeApi.healthcheckUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(state.configLink.token ? { Authorization: "Bearer " + state.configLink.token } : {}),
      },
      signal: ctl.signal,
      body: JSON.stringify({ box_id: boxId }),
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

// ---------- 消息路由 ----------

const ACTIONS = {
  getState: () => getState(),
  setMode: (msg) => setMode(msg.mode),
  setProxy: (msg) => setProxy(msg.proxy),
  addRule: (msg) => addRule(msg.domain),
  removeRule: (msg) => removeRule(msg.domain),
  setRules: (msg) => setRules(msg.rules),
  addServer: (msg) => addServer(msg.server),
  updateServer: (msg) => updateServer(msg.index, msg.server),
  removeServer: (msg) => removeServer(msg.index),
  activateServer: (msg) => activateServer(msg.index),
  setController: (msg) => setController(msg.controller),
  setConfigLink: (msg) => setConfigLink(msg.configLink),
  importConfigLink: () => importConfigLink(),
  getSourceNodes: () => getSourceNodes(),
  setSourceNode: (msg) => setSourceNode(msg.box_id, msg.node).then(() => getSourceNodes()),
  sourceNodesHealthcheck: (msg) => sourceNodesHealthcheck(msg.box_id),
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = ACTIONS[msg && msg.type];
  if (!handler) {
    sendResponse({ error: "未知操作: " + (msg && msg.type) });
    return false;
  }
  handler(msg)
    .then((state) => sendResponse({ ok: true, state }))
    .catch((err) => sendResponse({ error: err.message || String(err) }));
  return true;
});

// ---------- 生命周期：恢复状态 ----------

async function syncAll() {
  try {
    const state = await getState();
    await applyProxy(state);
  } catch (e) {
    // 启动恢复失败不阻塞
  }
  // 配置链接自动刷新（失败静默，下次手动导入或启动重试）
  try {
    const { configLink } = await chrome.storage.local.get(DEFAULTS);
    if (configLink && configLink.url) await importConfigLink();
  } catch (e) {
    // 自动刷新失败不阻塞
  }
}

chrome.runtime.onInstalled.addListener(syncAll);
chrome.runtime.onStartup.addListener(syncAll);
