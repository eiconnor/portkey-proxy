const $ = (id) => document.getElementById(id);

let trafficWs = null;
let connWs = null;
let trafficPoints = []; // {down, up}
let connMap = new Map();
let reconnectTimer = null;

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

// ---------- 初始化 ----------

async function init() {
  try {
    await apiInit();
  } catch (e) {
    $("connState").textContent = e.message || String(e);
    return;
  }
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
