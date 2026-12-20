const $ = (id) => document.getElementById(id);

let trafficWs = null;
let connWs = null;
let trafficPoints = []; // {down, up}
let connMap = new Map();
let reconnectTimer = null;
let state = null; // 当前插件状态（controller/configLink/nodeApi/proxy/mode）

function showToast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
}

// ---------- 实时速度 ----------

function drawChart() {
  const cv = $("trafficChart");
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight || 120;
  cv.width = w * dpr;
  cv.height = h * dpr;
  const ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const pts = trafficPoints.slice(-90);
  if (pts.length < 2) return;
  const max = Math.max(1, ...pts.map((p) => Math.max(p.down, p.up)));
  const pad = 6;

  const draw = (key, color) => {
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = h - pad - (p[key] / max) * (h - pad * 2);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  };
  draw("down", "#2e7d32");
  draw("up", "#1565c0");
}

function startTraffic() {
  if (!mihomoBase()) return;
  trafficWs = mihomoWs("/traffic");
  trafficWs.onmessage = (e) => {
    let d = {};
    try {
      d = JSON.parse(e.data);
    } catch (err) {
      return;
    }
    $("speedDown").textContent = fmtSpeed(d.down);
    $("speedUp").textContent = fmtSpeed(d.up);
    $("trafficTotal").textContent =
      "累计 ↓ " + fmtBytes(d.downTotal) + "  ·  ↑ " + fmtBytes(d.upTotal);
    trafficPoints.push({ down: d.down || 0, up: d.up || 0 });
    if (trafficPoints.length > 300) trafficPoints = trafficPoints.slice(-300);
    drawChart();
  };
  wsAutoReconnect(trafficWs, startTraffic);
}

// ---------- 连接列表 ----------

function renderConns(meta) {
  const list = Array.from(connMap.values());
  $("connCount").textContent = String(list.length);
  $("connTotal").textContent =
    "累计流量 ↓ " + fmtBytes(meta.downloadTotal) + "  ·  ↑ " + fmtBytes(meta.uploadTotal) +
    (meta.memory ? "  ·  内存 " + fmtBytes(meta.memory) : "");

  const tbody = $("connTable").querySelector("tbody");
  tbody.innerHTML = "";
  $("connEmpty").classList.toggle("hidden", list.length > 0);
  $("connTableWrap").style.display = list.length ? "" : "none";

  list
    .sort((a, b) => (b.download || 0) + (b.upload || 0) - ((a.download || 0) + (a.upload || 0)))
    .slice(0, 200)
    .forEach((c) => {
      const m = c.metadata || {};
      const tr = document.createElement("tr");

      const tdHost = document.createElement("td");
      tdHost.className = "host";
      tdHost.textContent = m.host || m.destinationIP || "—";

      const tdNode = document.createElement("td");
      tdNode.className = "node";
      tdNode.textContent = (c.chains && c.chains[0]) || "直连";

      const tdUp = document.createElement("td");
      tdUp.className = "num";
      tdUp.textContent = fmtBytes(c.upload);

      const tdDown = document.createElement("td");
      tdDown.className = "num";
      tdDown.textContent = fmtBytes(c.download);

      const tdOp = document.createElement("td");
      const btn = document.createElement("button");
      btn.className = "btn ghost small";
      btn.textContent = "✕";
      btn.title = "断开此连接";
      btn.addEventListener("click", () => {
        mihomoDelete("/connections/" + encodeURIComponent(c.id)).catch(() => {});
      });
      tdOp.appendChild(btn);

      tr.append(tdHost, tdNode, tdUp, tdDown, tdOp);
      tbody.appendChild(tr);
    });
}

function startConnections() {
  if (!mihomoBase()) return;
  connWs = mihomoWs("/connections");
  connWs.onmessage = (e) => {
    let d = {};
    try {
      d = JSON.parse(e.data);
    } catch (err) {
      return;
    }
    // mihomo 每条消息为全量快照，直接替换
    connMap = new Map((d.connections || []).map((c) => [c.id, c]));
    renderConns(d);
  };
  wsAutoReconnect(connWs, startConnections);
}

function wsAutoReconnect(ws, restart) {
  ws.onclose = () => {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(restart, 3000);
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch (e) {
      // 忽略
    }
  };
}

// ---------- 订阅管理 ----------

function renderProviders(providers) {
  const box = $("providerList");
  box.innerHTML = "";
  const real = Object.keys(providers).filter(
    (k) => providers[k] && providers[k].vehicleType === "HTTP"
  );
  $("providerEmpty").classList.toggle("hidden", real.length > 0);

  real.forEach((name) => {
    const p = providers[name];
    const nodes = p.proxies || [];
    const alive = nodes.filter((n) => n.alive !== false).length;
    const info = p.subscriptionInfo || {};
    const total = Number(info.Total) || 0;
    const used = (Number(info.Upload) || 0) + (Number(info.Download) || 0);
    const remain = total ? Math.max(0, total - used) : 0;

    const div = document.createElement("div");
    div.className = "provider";

    const nameEl = document.createElement("div");
    nameEl.className = "name";
    nameEl.textContent = name;

    const meta = document.createElement("div");
    meta.className = "meta";
    let metaText =
      nodes.length + " 个节点 · " + alive + " 个可用 · 更新于 " + fmtTime(p.updatedAt);
    if (total) {
      metaText += " · 已用 " + fmtBytes(used) + " / " + fmtBytes(total) +
        " · 剩余 " + fmtBytes(remain);
    }
    metaText += " · " + fmtExpire(info.Expire);
    meta.textContent = metaText;
    if (total) {
      const bar = document.createElement("div");
      bar.className = "bar";
      const i = document.createElement("i");
      i.style.width = Math.min(100, (used / total) * 100).toFixed(1) + "%";
      bar.appendChild(i);
      meta.appendChild(bar);
    }

    const ops = document.createElement("div");
    ops.className = "ops";

    const btnUpdate = document.createElement("button");
    btnUpdate.className = "btn small";
    btnUpdate.textContent = "立即更新";
    btnUpdate.addEventListener("click", async () => {
      btnUpdate.disabled = true;
      btnUpdate.textContent = "更新中…";
      try {
        await mihomoPut("/providers/proxies/" + encodeURIComponent(name));
        showToast("已触发订阅更新");
        setTimeout(loadProviders, 2500);
      } catch (e) {
        showToast("更新失败：" + (e.message || e));
      }
      btnUpdate.disabled = false;
      btnUpdate.textContent = "立即更新";
    });

    ops.appendChild(btnUpdate);
    div.append(nameEl, meta, ops);
    box.appendChild(div);
  });
}

async function loadProviders() {
  try {
    const data = await mihomoGet("/providers/proxies");
    renderProviders((data && data.providers) || {});
  } catch (e) {
    $("providerEmpty").textContent = "订阅信息读取失败：" + (e.message || e);
    $("providerEmpty").classList.remove("hidden");
  }
}

function copySubCommand() {
  const text = [
    "# Windows（管理员 PowerShell，在 installer\\windows 目录下）",
    '.\\set-subscription.ps1 -Urls "<新订阅地址>"',
    "",
    "# Linux（root，在 installer/linux 目录下）",
    './set-subscription.sh "<新订阅地址>"',
    "",
    "# 多订阅合并：用空格/逗号分隔多个地址即可",
  ].join("\n");
  navigator.clipboard
    .writeText(text)
    .then(() => showToast("换订阅命令已复制，改好地址后到节点盒上执行"))
    .catch(() => showToast("复制失败，请手动从 set-subscription 脚本说明获取"));
}

// ---------- 标签页 ----------

function setupTabs() {
  document.querySelectorAll(".tabs .tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
}

function switchTab(name) {
  document.querySelectorAll(".tabs .tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === name);
  });
  $("pane-main").classList.toggle("hidden", name !== "main");
  $("pane-usage").classList.toggle("hidden", name !== "usage");
}

// ---------- 用量（成员 /api/member/usage.json） ----------

async function loadUsage() {
  const body = $("usageBody");
  const portal = $("usagePortal");
  const base = configLinkBase();
  portal.href = base ? base + "/member.html" : "#";
  portal.style.visibility = base ? "" : "hidden";
  body.innerHTML = "";
  try {
    renderUsage(await memberUsage());
  } catch (e) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "用量读取失败：" + (e.message || e);
    body.appendChild(p);
  }
}

function renderUsage(u) {
  const body = $("usageBody");
  body.innerHTML = "";
  const quota = Number(u.effective_quota_bytes) || 0;
  const used = Number(u.used_bytes) || 0;
  const remain = Math.max(0, quota - used);
  const pct = Math.min(100, quota ? Math.round((used / quota) * 100) : 0);

  if (u.enforce_status === "stopped") {
    body.appendChild(warnBox("你的账号已因超限被停止，请到成员门户提交提额申请或联系管理员恢复。", true));
  } else if (u.dept_pool && u.dept_pool.exhausted) {
    body.appendChild(warnBox("部门池额度已耗尽，你的出口可能受影响，可到成员门户提交提额申请。"));
  }

  const stats = document.createElement("div");
  stats.className = "stats";
  stats.appendChild(statCard("月份", u.month || "—"));
  stats.appendChild(statCard("配额", fmtBytes(quota)));
  stats.appendChild(statCard("已用", fmtBytes(used) + " · " + pct + "%"));
  stats.appendChild(statCard("剩余", fmtBytes(remain)));
  body.appendChild(stats);

  if (quota) {
    const bar = document.createElement("div");
    bar.className = "bar";
    const i = document.createElement("i");
    i.style.width = pct + "%";
    if (pct >= 95) i.style.background = "#d93025";
    else if (pct >= 80) i.style.background = "#f5a623";
    bar.appendChild(i);
    body.appendChild(bar);
  }

  renderDeptPool(u.dept_pool);
}

function renderDeptPool(dp) {
  const card = $("deptCard");
  const body = $("deptBody");
  body.innerHTML = "";
  if (!dp) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  body.appendChild(usageRow("部门", dp.dept));
  body.appendChild(usageRow("池配额", fmtBytes(dp.quota_bytes)));
  body.appendChild(usageRow("池已用", fmtBytes(dp.used_bytes) + " · " + dp.pct + "%"));
  body.appendChild(usageRow("池剩余", fmtBytes(dp.remain_bytes)));
  body.appendChild(usageRow("耗尽策略", dp.stop_policy || "—"));
}

function statCard(label, val) {
  const div = document.createElement("div");
  div.className = "stat";
  const l = document.createElement("div");
  l.className = "label";
  l.textContent = label;
  const v = document.createElement("div");
  v.className = "val";
  v.textContent = val;
  div.append(l, v);
  return div;
}

function usageRow(k, v) {
  const div = document.createElement("div");
  div.className = "usage-row";
  const kEl = document.createElement("span");
  kEl.className = "k";
  kEl.textContent = k;
  const vEl = document.createElement("span");
  vEl.textContent = v;
  div.append(kEl, vEl);
  return div;
}

function warnBox(text, danger) {
  const div = document.createElement("div");
  div.className = "warn" + (danger ? " danger" : "");
  const link = document.createElement("a");
  link.href = configLinkBase() + "/member.html";
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "去成员门户提额";
  div.append(text, " · ", link);
  return div;
}

// ---------- 一键诊断 ----------

let diagLines = [];

function diagRow(title, mark, msg, suggest) {
  const div = document.createElement("div");
  div.className = "diag-row" + (mark === "❌" ? " err" : mark === "⚠️" ? " warn" : "");
  const t = document.createElement("div");
  t.className = "t";
  t.textContent = mark + " " + title;
  const m = document.createElement("div");
  m.className = "m";
  m.textContent = msg + (suggest ? "；建议：" + suggest : "");
  div.append(t, m);
  return div;
}

async function runDiagnosis() {
  const list = $("diagList");
  list.innerHTML = "";
  $("diagOverlay").classList.remove("hidden");
  diagLines = [];
  const rows = [];
  rows.push(await diagMihomo());
  rows.push(await diagConfigLink());
  rows.push(await diagProxyRoute());
  rows.push(await diagUsage());
  rows.push(await diagNodes());
  rows.forEach((r) => {
    diagLines.push(r.mark + " " + r.title + "：" + r.msg + (r.suggest ? "（建议：" + r.suggest + "）" : ""));
    list.appendChild(diagRow(r.title, r.mark, r.msg, r.suggest));
  });
}

async function diagMihomo() {
  const base = mihomoBase();
  if (!base) return { mark: "⚠️", title: "mihomo 管理接口", msg: "未配置", suggest: "在设置页填写管理地址与密钥" };
  try {
    await mihomoGet("/proxies", 8000);
    return { mark: "✅", title: "mihomo 管理接口", msg: "可达（" + hostOf(base) + "）", suggest: "" };
  } catch (e) {
    const msg = e && e.name === "AbortError" ? "连接超时" : e.message || String(e);
    if (/401/.test(msg)) return { mark: "❌", title: "mihomo 管理接口", msg: "密钥错误（HTTP 401）", suggest: "核对设置页的密钥" };
    if (/超时|abort/i.test(msg)) return { mark: "❌", title: "mihomo 管理接口", msg: "连接超时", suggest: "地址可能错误或盒子离线" };
    return { mark: "❌", title: "mihomo 管理接口", msg: msg, suggest: "核对管理地址" };
  }
}

async function diagConfigLink() {
  const base = configLinkBase();
  const token = (state && state.configLink && state.configLink.token) || "";
  if (!base) return { mark: "⚠️", title: "Hub 配置链接", msg: "未配置", suggest: "在设置页用邀请码快捷接入" };
  try {
    const res = await fetchT(base + QUICK_PATH, {
      headers: token ? { Authorization: "Bearer " + token } : {},
    }, 8000);
    if (res.ok) return { mark: "✅", title: "Hub 配置链接", msg: "可达（" + hostOf(base) + "）", suggest: "" };
    if (res.status === 401) return { mark: "❌", title: "Hub 配置链接", msg: "邀请码无效或成员已停用（401）", suggest: "重新获取邀请码或联系管理员" };
    if (res.status === 403) return { mark: "❌", title: "Hub 配置链接", msg: "已因超限停止（403）", suggest: "到成员门户提额或联系管理员恢复" };
    return { mark: "❌", title: "Hub 配置链接", msg: "HTTP " + res.status, suggest: "核对配置链接地址" };
  } catch (e) {
    const abort = e && e.name === "AbortError";
    return { mark: "❌", title: "Hub 配置链接", msg: abort ? "连接超时" : "连接失败", suggest: "服务地址错误或 Hub 未运行" };
  }
}

async function diagProxyRoute() {
  const proxy = (state && state.proxy) || {};
  const host = proxy.host || "";
  const mode = (state && state.mode) || "";
  if (!host) return { mark: "⚠️", title: "线路生效", msg: "未启用代理线路", suggest: "在弹出页选择线路或模式" };
  const addr = host + (proxy.port ? ":" + proxy.port : "");
  try {
    await mihomoGet("/proxies", 5000);
    return { mark: "✅", title: "线路生效", msg: "已启用 " + mode + " 线路（" + addr + "），mihomo 在运行", suggest: "" };
  } catch (e) {
    return { mark: "⚠️", title: "线路生效", msg: "已启用 " + mode + " 线路（" + addr + "），但 mihomo 管理接口不可达", suggest: "检查节点盒" };
  }
}

async function diagUsage() {
  try {
    const u = await memberUsage();
    const quota = Number(u.effective_quota_bytes) || 0;
    const used = Number(u.used_bytes) || 0;
    const pct = Math.min(100, quota ? Math.round((used / quota) * 100) : 0);
    if (u.enforce_status === "stopped") return { mark: "❌", title: "用量/配额", msg: "已停止（超限）", suggest: "到成员门户提额或联系管理员恢复" };
    if (u.dept_pool && u.dept_pool.exhausted) return { mark: "⚠️", title: "用量/配额", msg: "部门池耗尽（个人已用 " + pct + "%）", suggest: "可提交提额申请" };
    return { mark: "✅", title: "用量/配额", msg: "已用 " + fmtBytes(used) + " / " + fmtBytes(quota) + "（" + pct + "%）", suggest: "" };
  } catch (e) {
    const m = e.message || String(e);
    if (/未配置成员接入/.test(m)) return { mark: "⚠️", title: "用量/配额", msg: "未配置成员接入", suggest: "设置页用邀请码快捷接入" };
    return { mark: "⚠️", title: "用量/配额", msg: "读取失败：" + m, suggest: "确认 Hub 已实现 /api/member/usage.json" };
  }
}

async function diagNodes() {
  try {
    const res = await chrome.runtime.sendMessage({ type: "getSourceNodes" });
    if (!res || res.error) throw new Error((res && res.error) || "节点数据读取失败");
    const boxes = (res.state && res.state.boxes) || [];
    if (!boxes.length) return { mark: "⚠️", title: "节点数据", msg: "无可用盒子/未绑定", suggest: "确认配置链接含 nodes 端点且成员已绑定盒子" };
    const ok = boxes.filter((b) => b.status === "ok").length;
    const offline = boxes.filter((b) => b.status === "offline").length;
    const noPool = boxes.filter((b) => b.status === "no_pool").length;
    return {
      mark: ok ? "✅" : "⚠️",
      title: "节点数据",
      msg: ok + " 盒可用" + (offline ? " · " + offline + " 离线" : "") + (noPool ? " · " + noPool + " 未挂池" : ""),
      suggest: ok ? "" : "离线/未挂池盒不影响可用盒",
    };
  } catch (e) {
    return { mark: "❌", title: "节点数据", msg: e.message || String(e), suggest: "核对节点端点" };
  }
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (e) {
    return String(url);
  }
}

function fetchT(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, Object.assign({}, opts, { signal: ctl.signal })).finally(() => clearTimeout(timer));
}

function copyDiagResult() {
  const text = diagLines.join("\n");
  navigator.clipboard
    .writeText(text)
    .then(() => showToast("诊断结果已复制"))
    .catch(() => showToast("复制失败"));
}

// 轻量错误探测：仅决定诊断按钮红点显隐，不弹结果
async function probeDiagDot() {
  try {
    const base = mihomoBase();
    if (!base) throw new Error("no mihomo");
    await mihomoGet("/proxies", 4000);
  } catch (e) {
    $("diagDot").classList.remove("hidden");
  }
}

// ---------- 初始化 ----------

async function init() {
  try {
    state = await apiInit();
  } catch (e) {
    $("connState").textContent = e.message || String(e);
    return;
  }
  // 标签页 / 诊断 / 用量：与 mihomo 管理接口解耦，成员模式下也能用
  setupTabs();
  $("diagBtn").addEventListener("click", runDiagnosis);
  $("diagClose").addEventListener("click", () => $("diagOverlay").classList.add("hidden"));
  $("diagCopy").addEventListener("click", copyDiagResult);
  loadUsage();
  probeDiagDot();

  if (!mihomoBase()) {
    $("connState").textContent = "未配置节点管理接口（见插件设置页）";
    return;
  }
  $("apiHost").textContent = mihomoBase();
  $("connState").textContent = "已连接管理接口，数据实时推送中";

  startTraffic();
  startConnections();
  loadProviders();

  $("closeAll").addEventListener("click", async () => {
    try {
      await mihomoDelete("/connections");
      showToast("已断开全部连接");
    } catch (e) {
      showToast("操作失败：" + (e.message || e));
    }
  });
  $("copySubCmd").addEventListener("click", copySubCommand);
}

window.addEventListener("resize", drawChart);
window.addEventListener("beforeunload", () => {
  clearTimeout(reconnectTimer);
  if (trafficWs) trafficWs.close();
  if (connWs) connWs.close();
});

init();
