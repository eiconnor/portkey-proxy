const $ = (id) => document.getElementById(id);

// portkey-config-v1 约定的快捷接入端点
const QUICK_PATH = "/api/member/config.json";

let state = null;
let editingIndex = -1;

function showToast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
}

function serverLabel(s) {
  return `${s.scheme}://${s.host}:${s.port}`;
}

function renderServers() {
  const tbody = $("serverTable").querySelector("tbody");
  tbody.innerHTML = "";
  $("serverEmpty").classList.toggle("hidden", state.servers.length > 0);

  state.servers.forEach((s, i) => {
    const tr = document.createElement("tr");

    const tdName = document.createElement("td");
    tdName.textContent = (s.name || "—") + (s.source === "link" ? "（链接）" : "");

    const tdAddr = document.createElement("td");
    tdAddr.className = "addr";
    tdAddr.textContent = serverLabel(s);

    const tdOps = document.createElement("td");
    tdOps.className = "ops";

    const btnUse = document.createElement("button");
    btnUse.className = "btn ghost";
    btnUse.textContent = "使用";
    btnUse.addEventListener("click", async () => {
      const res = await send({ type: "activateServer", index: i });
      if (res) showToast(`已启用：${serverLabel(s)}`);
    });

    const btnEdit = document.createElement("button");
    btnEdit.className = "btn ghost";
    btnEdit.textContent = "编辑";
    btnEdit.addEventListener("click", () => startEdit(i));

    const btnDel = document.createElement("button");
    btnDel.className = "btn danger";
    btnDel.textContent = "删除";
    btnDel.addEventListener("click", async () => {
      if (!confirm(`确定删除线路 ${serverLabel(s)}？`)) return;
      const res = await send({ type: "removeServer", index: i });
      if (res) {
        if (editingIndex === i) cancelEdit();
        else if (editingIndex > i) editingIndex--;
        showToast("线路已删除");
      }
    });

    tdOps.append(btnUse, btnEdit, btnDel);
    tr.append(tdName, tdAddr, tdOps);
    tbody.appendChild(tr);
  });
}

function renderRules() {
  const list = $("ruleList");
  list.innerHTML = "";
  $("ruleEmpty").classList.toggle("hidden", state.rules.length > 0);

  if (document.activeElement !== $("rulesBulk")) {
    $("rulesBulk").value = state.rules.join("\n");
  }

  state.rules.forEach((d) => {
    const li = document.createElement("li");
    const span = document.createElement("span");
    span.textContent = d;
    const btn = document.createElement("button");
    btn.textContent = "×";
    btn.title = "移除";
    btn.addEventListener("click", async () => {
      const res = await send({ type: "removeRule", domain: d });
      if (res) showToast(`已移除：${d}`);
    });
    li.append(span, btn);
    list.appendChild(li);
  });
}

function render() {
  if (!state) return;
  renderServers();
  renderRules();
  renderConfigLink();
  // 快捷接入回填：配置链接指向约定端点时，拆出服务地址与令牌
  const c = state.configLink || { url: "", token: "" };
  if (c.url.endsWith(QUICK_PATH)) {
    if (document.activeElement !== $("qaUrl")) $("qaUrl").value = c.url.slice(0, -QUICK_PATH.length);
    if (document.activeElement !== $("qaToken")) $("qaToken").value = c.token || "";
  }
}

function renderConfigLink() {
  const c = (state && state.configLink) || { url: "", token: "" };
  if (document.activeElement !== $("clUrl")) $("clUrl").value = c.url || "";
  if (document.activeElement !== $("clToken")) $("clToken").value = c.token || "";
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

function collectProxyForm() {
  return {
    name: $("sName").value.trim(),
    scheme: $("sScheme").value,
    host: $("sHost").value.trim(),
    port: $("sPort").value.trim(),
    username: $("sUser").value.trim(),
    password: $("sPass").value,
  };
}

function clearProxyForm() {
  $("sName").value = "";
  $("sScheme").value = "http";
  $("sHost").value = "";
  $("sPort").value = "";
  $("sUser").value = "";
  $("sPass").value = "";
}

function startEdit(i) {
  const s = state.servers[i];
  if (!s) return;
  editingIndex = i;
  $("sName").value = s.name || "";
  $("sScheme").value = s.scheme;
  $("sHost").value = s.host;
  $("sPort").value = s.port;
  $("sUser").value = s.username || "";
  $("sPass").value = s.password || "";
  $("updateServer").disabled = false;
  $("cancelEdit").disabled = false;
  $("saveServer").textContent = "保存为新线路";
}

function cancelEdit() {
  editingIndex = -1;
  clearProxyForm();
  $("updateServer").disabled = true;
  $("cancelEdit").disabled = true;
}

function init() {
  $("saveServer").addEventListener("click", async () => {
    const res = await send({ type: "addServer", server: collectProxyForm() });
    if (res) {
      clearProxyForm();
      showToast("线路已保存");
    }
  });

  $("updateServer").addEventListener("click", async () => {
    if (editingIndex < 0) return;
    const res = await send({
      type: "updateServer",
      index: editingIndex,
      server: collectProxyForm(),
    });
    if (res) {
      cancelEdit();
      showToast("线路已更新");
    }
  });

  $("cancelEdit").addEventListener("click", cancelEdit);

  $("saveConfigLink").addEventListener("click", async () => {
    const res = await send({
      type: "setConfigLink",
      configLink: { url: $("clUrl").value.trim(), token: $("clToken").value.trim() },
    });
    if (res) showToast("配置链接已保存");
  });

  $("importConfigLink").addEventListener("click", async () => {
    // 未保存的修改先落地，再导入
    await send({
      type: "setConfigLink",
      configLink: { url: $("clUrl").value.trim(), token: $("clToken").value.trim() },
    });
    const res = await send({ type: "importConfigLink" });
    if (res) showToast(`已导入 ${(res.state.servers || []).filter((s) => s.source === "link").length} 条线路`);
  });

  // 快捷接入：服务地址 + 访问令牌 两项 → 自动拼配置端点并立即导入（复用配置链接通道）
  $("quickJoin").addEventListener("click", async () => {
    const base = $("qaUrl").value.trim().replace(/\/+$/, "");
    const token = $("qaToken").value.trim();
    if (!/^https?:\/\//i.test(base)) {
      showToast("服务地址需以 http(s):// 开头");
      return;
    }
    if (!token) {
      showToast("请填写访问令牌");
      return;
    }
    let res = await send({
      type: "setConfigLink",
      configLink: { url: base + QUICK_PATH, token },
    });
    if (!res) return;
    res = await send({ type: "importConfigLink" });
    if (res) {
      showToast(`接入成功：已导入 ${(res.state.servers || []).filter((s) => s.source === "link").length} 条线路`);
    }
  });

  $("addRule").addEventListener("click", async () => {
    const d = $("ruleInput").value.trim();
    if (!d) return;
    const res = await send({ type: "addRule", domain: d });
    if (res) {
      $("ruleInput").value = "";
      showToast(`已添加规则：${d}`);
    }
  });

  $("ruleInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("addRule").click();
  });

  $("applyRules").addEventListener("click", async () => {
    const lines = $("rulesBulk").value
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const res = await send({ type: "setRules", rules: lines });
    if (res) showToast(`已应用 ${state.rules.length} 条规则`);
  });

  $("clearRules").addEventListener("click", async () => {
    if (!state.rules.length) return;
    if (!confirm("确定清空全部域名规则？")) return;
    const res = await send({ type: "setRules", rules: [] });
    if (res) showToast("规则已清空");
  });

  $("exportRules").addEventListener("click", async () => {
    const text = state.rules.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      showToast("规则已复制到剪贴板");
    } catch (e) {
      $("rulesBulk").value = text;
      $("rulesBulk").select();
      showToast("已填入文本框，请手动复制");
    }
  });

  $("saveController").addEventListener("click", async () => {
    const res = await send({
      type: "setController",
      controller: {
        url: $("cUrl").value.trim(),
        secret: $("cSecret").value.trim(),
        testUrl: $("cTestUrl").value.trim(),
      },
    });
    if (res) showToast("节点管理接口已保存");
  });

  $("testController").addEventListener("click", async () => {
    const url = $("cUrl").value.trim().replace(/\/+$/, "");
    const secret = $("cSecret").value.trim();
    if (!url) {
      showToast("请先填写接口地址");
      return;
    }
    try {
      const res = await fetch(url + "/proxies", {
        headers: { Authorization: "Bearer " + secret },
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const count = Object.keys(data.proxies || {}).length;
      showToast("连接成功，共 " + count + " 个代理/分组");
    } catch (e) {
      showToast("连接失败：" + (e.message || e));
    }
  });

  chrome.runtime.sendMessage({ type: "getState" }).then((res) => {
    if (!res || res.error) {
      showToast((res && res.error) || "状态加载失败");
      return;
    }
    state = res.state;
    if (state.controller) {
      $("cUrl").value = state.controller.url || "";
      $("cSecret").value = state.controller.secret || "";
      $("cTestUrl").value = state.controller.testUrl || "";
    }
    const st = state.authHandlerStatus;
    $("authStatus").textContent =
      "认证处理器状态：" + (st === "ok" ? "正常（静默提交已生效）" : st || "未知");
    $("authStatus").style.color = st === "ok" ? "#2e7d32" : "#c62828";
    render();
  });
}

init();
