const $ = (id) => document.getElementById(id);

let state = null;
let currentDomain = "";
let currentServerIndex = -1;

const MODE_TEXT = {
  always: "全局代理已开启",
  smarty: "智能规则代理已开启",
  close: "代理已关闭",
};

const MODE_ICON = {
  always: "icons/icon48-green.png",
  smarty: "icons/icon48-blue.png",
  close: "icons/icon48-grey.png",
};

function showToast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2200);
}

// ---------- 出口节点（mihomo 管理接口，见 api.js） ----------

function fmtDelay(ms) {
  return ms ? ms + "ms" : "超时";
}

// 面板注入的流量/到期信息假节点（非可连节点）
const INFO_NAME_RE = /剩余|流量|套餐|到期|已用|重置|距离|过滤|Expire|Traffic/i;

function realNames(all) {
  return (all || []).filter((n) => !INFO_NAME_RE.test(n));
}

let nodeCtx = null;   // 最近一次节点上下文（/proxies 组 + provider 节点）
let liveDelays = null; // 实时测速结果 {节点名: 延迟ms}
let exitNote = "";    // 当前出口实测结果，附加在状态行

function delayOf(name) {
  if (liveDelays && liveDelays[name] !== undefined) return liveDelays[name];
  const g = (nodeCtx && nodeCtx.g) || {};
  const p = g[name];
  const hist = (p && p.history) || [];
  return hist.length ? hist[hist.length - 1].delay : 0;
}

function renderNodes() {
  const sel = $("nodeSelect");
  const info = $("nodeInfo");
  if (!nodeCtx) return;
  const { manual, auto, main } = nodeCtx;
  const names = realNames(manual.all).slice();
  const autoNow = auto.now || "—";

  // 按延迟升序（超时排最后）
  names.sort((a, b) => {
    const da = delayOf(a) || Infinity;
    const db = delayOf(b) || Infinity;
    return da - db;
  });

  sel.innerHTML = "";
  const optAuto = document.createElement("option");
  optAuto.value = "auto";
  optAuto.textContent = "自动选择（当前：" + autoNow + "）";
  sel.appendChild(optAuto);

  names.forEach((n) => {
    const opt = document.createElement("option");
    opt.value = "node:" + n;
    opt.textContent = n + "（" + fmtDelay(delayOf(n)) + "）";
    sel.appendChild(opt);
  });

  sel.disabled = false;
  const tag = liveDelays ? "实时测速" : "后台检查值";
  if (main.now === "手动选择" && manual.now) {
    sel.value = "node:" + manual.now;
    info.textContent = tag + "，已固定：" + manual.now + exitNote;
  } else {
    sel.value = "auto";
    const best = names.length && delayOf(names[0]) ? names[0] : "";
    info.textContent =
      tag + "，自动出口：" + autoNow +
      (best && best !== autoNow ? "；最快：" + best : "") + exitNote;
  }
}

// ---------- 配置源节点模式（nodes 端点，portkey-config-v1 可选字段） ----------
// 有 nodes 端点且当前线路带归属标注（box_id）→ 面板走配置源；否则回落管理接口（原行为）

function activeBoxId() {
  if (!state) return 0;
  const i = state.servers.findIndex(
    (s) => s.host === state.proxy.host && s.port === state.proxy.port && s.scheme === state.proxy.scheme
  );
  if (i >= 0 && state.servers[i].box_id) return state.servers[i].box_id;
  const s = state.servers.find((x) => x.box_id);
  return s ? s.box_id : 0;
}

function memberMode() {
  return !!(state && state.nodeApi && state.nodeApi.url && activeBoxId());
}

// 把配置源的节点视图合成为 renderNodes 熟悉的上下文；
// 返回所选盒子视图——status 非 ok（offline/no_pool）时不做合成，由调用方展示状态
function syncMemberCtx(payload) {
  const box =
    (payload.boxes || []).find((b) => b.box_id === activeBoxId()) ||
    (payload.boxes || [])[0];
  if (!box) throw new Error("配置源未返回该线路的节点");
  if (box.status && box.status !== "ok") return box;
  const g = {};
  for (const n of box.nodes || []) g[n.name] = { history: [{ delay: n.delay }], alive: n.alive };
  nodeCtx = {
    g,
    manual: { all: (box.nodes || []).map((n) => n.name), now: box.current || "" },
    auto: { now: "按延迟最低" },
    main: { now: box.current ? "手动选择" : "自动选择" },
  };
  return box;
}

function memberStatusText(box) {
  if (box.status === "offline") {
    return "节点盒离线" + (box.error ? "：" + box.error : "") + "，恢复后请刷新";
  }
  return "该节点盒未挂节点池";
}

async function refreshNodes() {
  const sel = $("nodeSelect");
  const info = $("nodeInfo");
  if (memberMode()) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "getSourceNodes" });
      if (!res || res.error) throw new Error((res && res.error) || "节点端点不可用");
      const box = syncMemberCtx(res.state || {});
      if (box.status && box.status !== "ok") {
        nodeCtx = null;
        sel.disabled = true;
        sel.innerHTML = "";
        info.textContent = memberStatusText(box);
        return;
      }
      renderNodes();
    } catch (e) {
      sel.disabled = true;
      sel.innerHTML = "";
      info.textContent = "无法读取配置源节点：" + (e.message || e);
    }
    return;
  }
  if (!mihomoBase()) {
    sel.disabled = true;
    info.textContent = "未配置节点管理接口（见设置页）";
    return;
  }
  try {
    // /proxies 不含 provider 节点（节点只在 /providers/proxies），合并两者才能显示真实延迟
    const [data, prov] = await Promise.all([
      mihomoGet("/proxies"),
      mihomoGet("/providers/proxies"),
    ]);
    const g = { ...(data.proxies || {}) };
    for (const p of Object.values((prov && prov.providers) || {})) {
      if (p && p.vehicleType && p.vehicleType !== "HTTP") continue;
      for (const n of (p && p.proxies) || []) {
        if (!n || !n.name) continue;
        g[n.name] = g[n.name] || {
          history: Array.isArray(n.history) ? n.history : [],
          alive: n.alive,
        };
      }
    }
    nodeCtx = {
      g,
      manual: g["手动选择"] || {},
      auto: g["自动选择"] || {},
      main: g["代理"] || {},
    };
    renderNodes();
  } catch (e) {
    sel.disabled = true;
    sel.innerHTML = "";
    info.textContent = "无法连接节点管理接口：" + (e.message || e);
  }
}

// mihomo 对 provider 节点不提供单独的 /delay 路由，
// 全节点实时测速走 provider 健康检查：所有节点现场真实发包后读取新鲜延迟
async function discoverProviders() {
  const data = await mihomoGet("/providers/proxies");
  const providers = (data && data.providers) || {};
  return Object.keys(providers).filter((k) => {
    const p = providers[k];
    return p && p.vehicleType === "HTTP" && (p.proxies || []).length;
  });
}

async function testAllNodes() {
  const names = realNames(nodeCtx && nodeCtx.manual && nodeCtx.manual.all);
  if (!names.length) {
    showToast("请先刷新节点列表");
    return;
  }
  const btn = $("testNodes");
  btn.disabled = true;
  liveDelays = {};
  exitNote = "";
  $("nodeInfo").textContent = "测速中…（全部节点真实发包，约 5-15 秒）";

  // 配置源模式：由配置源转发健康检查，随后读取新鲜延迟
  if (memberMode()) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: "sourceNodesHealthcheck",
        box_id: activeBoxId(),
      });
      if (!res || res.error) throw new Error((res && res.error) || "测速失败");
      const box = syncMemberCtx(res.state || {});
      if (box.status && box.status !== "ok") throw new Error(memberStatusText(box));
      for (const n of Object.keys(nodeCtx.g)) {
        const hist = nodeCtx.g[n].history || [];
        liveDelays[n] = hist.length ? hist[hist.length - 1].delay : 0;
      }
      btn.disabled = false;
      renderNodes();
      showToast("测速完成，已按快到慢排序");
    } catch (e) {
      btn.disabled = false;
      renderNodes();
      showToast("测速失败：" + (e.message || e));
    }
    return;
  }

  try {
    const providers = await discoverProviders();
    for (const pname of providers) {
      await mihomoGet(
        "/providers/proxies/" + encodeURIComponent(pname) + "/healthcheck",
        60000
      );
      const detail = await mihomoGet("/providers/proxies/" + encodeURIComponent(pname));
      const pobj = ((detail || {}).providers || {})[pname] || detail || {};
      (pobj.proxies || []).forEach((p) => {
        const hist = p.history || [];
        liveDelays[p.name] =
          p.alive === false ? 0 : hist.length ? hist[hist.length - 1].delay : 0;
      });
    }
  } catch (e) {
    btn.disabled = false;
    renderNodes();
    showToast("测速失败：" + (e.message || e));
    return;
  }

  // 用测速地址对「当前出口」再实测一次，最贴近实际使用
  try {
    const testUrl =
      (state.controller && state.controller.testUrl) ||
      "https://www.google.com/generate_204";
    const d = await mihomoGet(
      "/proxies/" + encodeURIComponent("代理") +
        "/delay?url=" + encodeURIComponent(testUrl) +
        "&timeout=5000"
    );
    if (d && d.delay) exitNote = "；当前出口实测 " + d.delay + "ms";
  } catch (e) {
    // 出口实测失败不影响列表
  }

  btn.disabled = false;
  renderNodes();
  showToast("测速完成，已按快到慢排序");
}

async function switchNode(val) {
  if (memberMode()) {
    const node = val === "auto" ? "" : val.slice(5);
    const res = await chrome.runtime.sendMessage({
      type: "setSourceNode",
      box_id: activeBoxId(),
      node,
    });
    if (!res || res.error) throw new Error((res && res.error) || "切换失败");
    return;
  }
  if (val === "auto") {
    await mihomoPut("/proxies/" + encodeURIComponent("代理"), { name: "自动选择" });
  } else if (val.indexOf("node:") === 0) {
    const node = val.slice(5);
    await mihomoPut("/proxies/" + encodeURIComponent("代理"), { name: "手动选择" });
    await mihomoPut("/proxies/" + encodeURIComponent("手动选择"), { name: node });
  }
}

function serverLabel(s) {
  const name = s.name ? s.name + "  " : "";
  return `${name}${s.scheme}://${s.host}:${s.port}`;
}

function render() {
  if (!state) return;

  $("statusText").textContent = MODE_TEXT[state.mode] || "";
  $("brandIcon").src = MODE_ICON[state.mode] || MODE_ICON.close;

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === state.mode);
  });

  const sel = $("serverSelect");
  sel.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "-1";
  placeholder.textContent = state.servers.length ? "— 选择线路 —" : "— 未保存线路 —";
  sel.appendChild(placeholder);
  state.servers.forEach((s, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = serverLabel(s);
    sel.appendChild(opt);
  });

  const activeIdx = state.servers.findIndex(
    (s) =>
      s.host === state.proxy.host &&
      s.port === state.proxy.port &&
      s.scheme === state.proxy.scheme
  );
  currentServerIndex = activeIdx;
  sel.value = String(activeIdx);

  $("proxyInfo").textContent = state.proxy.host
    ? `当前：${state.proxy.scheme}://${state.proxy.host}:${state.proxy.port}`
    : "未配置代理服务器";

  $("currentSite").textContent = currentDomain || "—（非普通网页）—";
  $("addRule").disabled = !currentDomain;
  $("removeRule").disabled = !currentDomain;

  $("ruleCount").textContent = `规则 ${state.rules.length} 条`;
}

async function send(msg) {
  const res = await chrome.runtime.sendMessage(msg);
  if (res && res.error) {
    showToast(res.error);
    return null;
  }
  if (res && res.state) state = res.state;
  render();
  return res;
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.url) {
    try {
      const u = new URL(tab.url);
      if (u.protocol === "http:" || u.protocol === "https:") {
        currentDomain = u.hostname;
      }
    } catch (e) {
      // 忽略无法解析的 URL
    }
  }

  const res = await chrome.runtime.sendMessage({ type: "getState" });
  if (!res || res.error) {
    showToast((res && res.error) || "状态加载失败");
    return;
  }
  state = res.state;
  await apiInit(state);
  render();
  refreshNodes();
}

document.querySelectorAll(".mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => send({ type: "setMode", mode: btn.dataset.mode }));
});

$("serverSelect").addEventListener("change", (e) => {
  const idx = Number(e.target.value);
  if (idx >= 0) send({ type: "activateServer", index: idx });
});

$("addRule").addEventListener("click", async () => {
  const res = await send({ type: "addRule", domain: currentDomain });
  if (res) showToast(`已加入规则：${currentDomain}`);
});

$("removeRule").addEventListener("click", async () => {
  const res = await send({ type: "removeRule", domain: currentDomain });
  if (res) showToast(`已移出规则：${currentDomain}`);
});

$("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

$("openPanel").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("panel.html") });
});

$("refreshNodes").addEventListener("click", () => {
  liveDelays = null;
  exitNote = "";
  refreshNodes();
});

$("testNodes").addEventListener("click", () => testAllNodes());

$("nodeSelect").addEventListener("change", async (e) => {
  const val = e.target.value;
  if (!val) return;
  try {
    await switchNode(val);
    await refreshNodes();
    showToast("出口节点已切换");
  } catch (err) {
    showToast("切换失败：" + (err.message || err));
    await refreshNodes();
  }
});

init();
