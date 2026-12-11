import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://dxtldduivegliyjqbymn.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_JaF2WILIOmqdlAEzHrsnXA_7QcYn6Uf";
const CHAT_ENDPOINT = `${SUPABASE_URL}/functions/v1/chat`;
const MAX_CHARS = 4000;
const MAX_HISTORY = 20;

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

// Elementos del DOM
const loginView = document.getElementById("login-view");
const chatView = document.getElementById("chat-view");
const loginForm = document.getElementById("login-form");
const emailInput = document.getElementById("email-input");
const passwordInput = document.getElementById("password-input");
const loginError = document.getElementById("login-error");
const loginSubmit = document.getElementById("login-submit");

const sessionUserEl = document.getElementById("session-user");
const toggleComprasBtn = document.getElementById("toggle-compras-btn");
const logoutBtn = document.getElementById("logout-btn");
const clearChatBtn = document.getElementById("clear-chat-btn");
const toggleChartBtn = document.getElementById("toggle-chart-btn");
const usdmxnChartBox = document.getElementById("usdmxn-chart-box");

const comprasPanel = document.getElementById("compras-panel");
const reloadComprasBtn = document.getElementById("reload-compras-btn");
const compraForm = document.getElementById("compra-form");
const compraFechaInput = document.getElementById("compra-fecha");
const compraTickerInput = document.getElementById("compra-ticker");
const compraNombreInput = document.getElementById("compra-nombre");
const compraSectorInput = document.getElementById("compra-sector");
const compraMontoUsdInput = document.getElementById("compra-monto-usd");
const compraPrecioUsdInput = document.getElementById("compra-precio-usd");
const compraTcMxnInput = document.getElementById("compra-tc-mxn");
const saveCompraBtn = document.getElementById("save-compra-btn");
const cancelEditBtn = document.getElementById("cancel-edit-btn");
const comprasFeedback = document.getElementById("compras-feedback");
const comprasTbody = document.getElementById("compras-tbody");

const messagesList = document.getElementById("messages-list");
const chatStatus = document.getElementById("chat-status");
const chatForm = document.getElementById("chat-form");
const messageInput = document.getElementById("message-input");
const charCounter = document.getElementById("char-counter");
const sendBtn = document.getElementById("send-btn");
const quickChips = document.querySelectorAll(".chip");

let messages = [];
let compras = [];
let editingCompraId = null;
let isSending = false;
let isSavingCompra = false;
let chartInitialized = false;

function getTodayIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function resetCompraForm() {
  editingCompraId = null;
  compraForm.reset();
  compraFechaInput.value = getTodayIsoDate();
  saveCompraBtn.textContent = "Agregar compra";
  cancelEditBtn.hidden = true;
}

function setComprasFeedback(text = "", isError = false) {
  comprasFeedback.textContent = text;
  comprasFeedback.classList.toggle("is-error", isError);
  comprasFeedback.hidden = !text;
}

function initUsdMxnChart() {
  if (chartInitialized) return;
  const target = document.getElementById("tradingview_usdmxn");
  if (!target || typeof window.TradingView === "undefined") return;

  new window.TradingView.widget({
    autosize: true,
    symbol: "FX_IDC:USDMXN",
    interval: "15",
    timezone: "America/Mexico_City",
    theme: "dark",
    style: "1",
    locale: "es",
    enable_publishing: false,
    hide_top_toolbar: false,
    hide_legend: false,
    allow_symbol_change: false,
    container_id: "tradingview_usdmxn",
  });

  chartInitialized = true;
}

function setChartVisible(visible) {
  usdmxnChartBox.hidden = !visible;
  toggleChartBtn.textContent = visible ? "Ocultar gráfica" : "Mostrar gráfica";
  if (visible) {
    initUsdMxnChart();
  }
}

function setComprasVisible(visible) {
  comprasPanel.hidden = !visible;
  toggleComprasBtn.textContent = visible ? "Ocultar compras" : "Compras";
  if (visible && !compras.length) {
    loadCompras();
  }
}

function setStatus(text = "") {
  chatStatus.textContent = text;
  chatStatus.hidden = !text;
}

function setLoginError(text = "") {
  loginError.textContent = text;
  loginError.hidden = !text;
}

function updateCounter() {
  charCounter.textContent = `${messageInput.value.length} / ${MAX_CHARS}`;
}

function renderCompras() {
  comprasTbody.innerHTML = "";

  if (!compras.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 8;
    td.className = "muted";
    td.textContent = "No hay compras registradas todavía.";
    tr.appendChild(td);
    comprasTbody.appendChild(tr);
    return;
  }

  for (const item of compras) {
    const tr = document.createElement("tr");

    const cells = [
      item.fecha ?? "",
      item.ticker ?? "",
      item.nombre ?? "",
      item.sector ?? "",
      Number(item.monto_usd ?? 0).toFixed(4),
      Number(item.precio_compra_usd ?? 0).toFixed(4),
      Number(item.tc_compra_mxn ?? 0).toFixed(4),
    ];

    for (const value of cells) {
      const td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    }

    const actionsTd = document.createElement("td");
    const actionsDiv = document.createElement("div");
    actionsDiv.className = "row-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-ghost btn-sm";
    editBtn.textContent = "Editar";
    editBtn.addEventListener("click", () => startEditCompra(item));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-danger btn-sm";
    deleteBtn.textContent = "Eliminar";
    deleteBtn.addEventListener("click", () => deleteCompra(item));

    actionsDiv.append(editBtn, deleteBtn);
    actionsTd.appendChild(actionsDiv);
    tr.appendChild(actionsTd);

    comprasTbody.appendChild(tr);
  }
}

async function loadCompras() {
  setComprasFeedback("Cargando compras...");

  const { data, error } = await supabase
    .from("compras")
    .select("id, fecha, ticker, nombre, sector, monto_usd, precio_compra_usd, tc_compra_mxn")
    .order("id", { ascending: true });

  if (error) {
    setComprasFeedback(`Error al cargar compras: ${error.message}`, true);
    return;
  }

  compras = data ?? [];
  renderCompras();
  setComprasFeedback("");
}

function startEditCompra(item) {
  editingCompraId = item.id;
  compraFechaInput.value = item.fecha ?? getTodayIsoDate();
  compraTickerInput.value = item.ticker ?? "";
  compraNombreInput.value = item.nombre ?? "";
  compraSectorInput.value = item.sector ?? "";
  compraMontoUsdInput.value = item.monto_usd ?? "";
  compraPrecioUsdInput.value = item.precio_compra_usd ?? "";
  compraTcMxnInput.value = item.tc_compra_mxn ?? "";
  saveCompraBtn.textContent = "Guardar cambios";
  cancelEditBtn.hidden = false;
  setComprasFeedback(`Editando registro #${item.id} (${item.ticker}).`);
  compraTickerInput.focus();
}

function buildCompraPayload() {
  const fecha = compraFechaInput.value.trim();
  const ticker = compraTickerInput.value.trim().toUpperCase();
  const nombre = compraNombreInput.value.trim();
  const sector = compraSectorInput.value.trim();
  const montoUsd = Number(compraMontoUsdInput.value);
  const precioCompraUsd = Number(compraPrecioUsdInput.value);
  const tcCompraMxn = Number(compraTcMxnInput.value);

  if (!fecha || !ticker || !nombre || !sector) {
    return { error: "Completa fecha, ticker, nombre y sector." };
  }

  if (
    !Number.isFinite(montoUsd) || montoUsd <= 0 ||
    !Number.isFinite(precioCompraUsd) || precioCompraUsd <= 0 ||
    !Number.isFinite(tcCompraMxn) || tcCompraMxn <= 0
  ) {
    return { error: "Monto USD, precio de compra USD y TC MXN deben ser números mayores a 0." };
  }

  return {
    payload: {
      fecha,
      ticker,
      nombre,
      sector,
      monto_usd: montoUsd,
      precio_compra_usd: precioCompraUsd,
      tc_compra_mxn: tcCompraMxn,
    },
  };
}

async function handleCompraSubmit(event) {
  event.preventDefault();
  if (isSavingCompra) return;

  const { payload, error: validationError } = buildCompraPayload();
  if (validationError) {
    setComprasFeedback(validationError, true);
    return;
  }

  isSavingCompra = true;
  saveCompraBtn.disabled = true;

  try {
    if (editingCompraId !== null) {
      const { error } = await supabase
        .from("compras")
        .update(payload)
        .eq("id", editingCompraId);

      if (error) {
        setComprasFeedback(`No se pudo actualizar: ${error.message}`, true);
        return;
      }

      setComprasFeedback(`Compra #${editingCompraId} (${payload.ticker}) actualizada.`);
    } else {
      const { error } = await supabase
        .from("compras")
        .insert([payload]);

      if (error) {
        setComprasFeedback(`No se pudo agregar: ${error.message}`, true);
        return;
      }

      setComprasFeedback(`Compra de ${payload.ticker} agregada.`);
    }

    resetCompraForm();
    await loadCompras();
  } finally {
    isSavingCompra = false;
    saveCompraBtn.disabled = false;
  }
}

async function deleteCompra(item) {
  const confirmed = window.confirm(`¿Eliminar la compra #${item.id} de ${item.ticker} (${item.nombre})?`);
  if (!confirmed) return;

  const { error } = await supabase
    .from("compras")
    .delete()
    .eq("id", item.id);

  if (error) {
    setComprasFeedback(`No se pudo eliminar: ${error.message}`, true);
    return;
  }

  if (editingCompraId === item.id) {
    resetCompraForm();
  }

  setComprasFeedback(`Compra #${item.id} (${item.ticker}) eliminada.`);
  await loadCompras();
}

function renderMessages() {
  messagesList.innerHTML = "";

  if (!messages.length) {
    const welcome = document.createElement("div");
    welcome.className = "message message-assistant";
    welcome.textContent =
      "Hola. Pregúntame sobre el estado de tu portafolio, el efecto del tipo de cambio USD/MXN o conceptos de inversión.";
    messagesList.appendChild(welcome);
    return;
  }

  for (const msg of messages) {
    const bubble = document.createElement("div");
    bubble.className = `message message-${msg.role === "user" ? "user" : "assistant"}`;
    bubble.textContent = msg.content;
    messagesList.appendChild(bubble);
  }

  messagesList.scrollTop = messagesList.scrollHeight;
}

function showView(session) {
  if (session?.user) {
    loginView.hidden = true;
    chatView.hidden = false;
    sessionUserEl.textContent = `Sesión activa: ${session.user.email}`;
    if (!compraFechaInput.value) {
      compraFechaInput.value = getTodayIsoDate();
    }
    renderMessages();
    loadCompras();
    if (!usdmxnChartBox.hidden) {
      initUsdMxnChart();
    }
  } else {
    chatView.hidden = true;
    loginView.hidden = false;
    messages = [];
    compras = [];
    resetCompraForm();
    setComprasVisible(false);
    setComprasFeedback("");
    setStatus("");
  }
}

async function handleLogin(event) {
  event.preventDefault();
  setLoginError("");

  const email = emailInput.value.trim();
  const password = passwordInput.value;

  if (!email || !password) {
    setLoginError("Ingresa tu correo y contraseña.");
    return;
  }

  loginSubmit.disabled = true;
  loginSubmit.textContent = "Entrando...";

  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setLoginError(error.message || "No se pudo iniciar sesión.");
    } else {
      passwordInput.value = "";
    }
  } catch {
    setLoginError("Error de conexión al intentar iniciar sesión.");
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.textContent = "Entrar al chat";
  }
}

async function sendMessage(rawText) {
  const content = rawText.trim().slice(0, MAX_CHARS);
  if (!content || isSending) return;

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;

  if (!accessToken) {
    setStatus("Tu sesión expiró. Vuelve a iniciar sesión.");
    showView(null);
    return;
  }

  isSending = true;
  sendBtn.disabled = true;
  messageInput.disabled = true;

  messages.push({ role: "user", content });
  messages = messages.slice(-MAX_HISTORY);
  messageInput.value = "";
  updateCounter();
  renderMessages();
  setStatus("Consultando a Gemini...");

  try {
    const response = await fetch(CHAT_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
      body: JSON.stringify({
        provider: "gemini",
        messages,
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data?.error || `Error ${response.status} al consultar el chat.`);
    }

    const replyText = String(data?.reply ?? "").trim();
    if (!replyText) {
      throw new Error("La respuesta llegó vacía.");
    }

    messages.push({ role: "assistant", content: replyText });
    messages = messages.slice(-MAX_HISTORY);
    renderMessages();
    setStatus("");
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "Error inesperado.";
    setStatus(`No se pudo obtener respuesta: ${errorMessage}`);
  } finally {
    isSending = false;
    sendBtn.disabled = false;
    messageInput.disabled = false;
    messageInput.focus();
  }
}

// Listeners
loginForm.addEventListener("submit", handleLogin);

compraForm.addEventListener("submit", handleCompraSubmit);
cancelEditBtn.addEventListener("click", () => {
  resetCompraForm();
  setComprasFeedback("Edición cancelada.");
});
reloadComprasBtn.addEventListener("click", loadCompras);
toggleComprasBtn.addEventListener("click", () => {
  setComprasVisible(comprasPanel.hidden);
});

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage(messageInput.value);
});

messageInput.addEventListener("input", updateCounter);

messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage(messageInput.value);
  }
});

logoutBtn.addEventListener("click", async () => {
  await supabase.auth.signOut();
});

clearChatBtn.addEventListener("click", () => {
  messages = [];
  setStatus("");
  renderMessages();
});

toggleChartBtn.addEventListener("click", () => {
  setChartVisible(usdmxnChartBox.hidden);
});

for (const chip of quickChips) {
  chip.addEventListener("click", () => {
    const prompt = chip.dataset.prompt || "";
    sendMessage(prompt);
  });
}

// Arranque y sincronización de sesión
compraFechaInput.value = getTodayIsoDate();
const { data: initialData } = await supabase.auth.getSession();
showView(initialData.session);

supabase.auth.onAuthStateChange((_event, session) => {
  showView(session);
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.error("Error al registrar Service Worker:", err);
    });
  });
}
