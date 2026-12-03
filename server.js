const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { spawn, spawnSync } = require("child_process");
const WebSocket = require("ws");
const { readAccounts, formatAccountsText, clearAccountFiles } = require("./account");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;
const ROOT_DIR = __dirname;
const INDEX_HTML_PATH = path.join(ROOT_DIR, "index.html");
const APP_PY_PATH = path.join(ROOT_DIR, "app.py");

app.use(express.json());

function findPythonBinary() {
  for (const bin of ["python3", "python"]) {
    const chk = spawnSync(bin, ["--version"], { stdio: "ignore" });
    if (chk.status === 0) return bin;
  }
  return "python3";
}

const PYTHON_BIN = findPythonBinary();
let pyProcess = null;
let currentRegion = "BD";
let lastSentAccountCount = 0;

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

function syncNewAccounts() {
  const list = readAccounts(currentRegion);
  if (list.length > lastSentAccountCount) {
    const newlyAdded = list.slice(lastSentAccountCount);
    lastSentAccountCount = list.length;
    newlyAdded.forEach(acc => {
      broadcast({ type: "account", account: acc, total: list.length });
    });
  }
}

function startAppPy(serverChoice = "1", targetCount = 5) {
  if (!fs.existsSync(APP_PY_PATH)) {
    broadcast({ type: "log", level: "red", text: "[!] app.py ফাইলটি পাওয়া যায়নি!" });
    return;
  }

  stopAppPy(true);

  currentRegion = String(serverChoice) === "2" ? "IND" : "BD";
  const count = Math.max(1, parseInt(targetCount, 10) || 1);
  lastSentAccountCount = readAccounts(currentRegion).length;

  broadcast({
    type: "status",
    state: "running",
    region: currentRegion,
    target: count
  });
  broadcast({
    type: "log",
    level: "yellow",
    text: `[*] Launching ${PYTHON_BIN} app.py -> Region: ${currentRegion} | Target: ${count}`
  });

  pyProcess = spawn(PYTHON_BIN, ["-u", APP_PY_PATH], {
    cwd: ROOT_DIR,
    env: { ...process.env, PYTHONUNBUFFERED: "1" }
  });

  setTimeout(() => {
    if (pyProcess && pyProcess.stdin.writable) {
      pyProcess.stdin.write(`${String(serverChoice) === "2" ? "2" : "1"}\n`);
    }
  }, 400);

  setTimeout(() => {
    if (pyProcess && pyProcess.stdin.writable) {
      pyProcess.stdin.write(`${count}\n`);
    }
  }, 900);

  const accountWatcher = setInterval(() => {
    syncNewAccounts();
    if (!pyProcess) clearInterval(accountWatcher);
  }, 800);

  pyProcess.stdout.on("data", chunk => {
    const text = chunk.toString("utf-8");
    text.split(/\r?\n/).forEach(line => {
      const clean = line.trim();
      if (!clean) return;
      let level = "";
      if (clean.includes("✔") || clean.includes("COMPLETE") || clean.includes("ALL OK")) level = "green";
      else if (clean.includes("[!]") || clean.includes("❌") || clean.includes("error")) level = "red";
      else if (clean.includes("[*]") || clean.includes("⚠")) level = "yellow";
      else if (clean.includes("GameUID") || clean.includes("TANVIR")) level = "cyan";

      broadcast({ type: "log", level, text: clean });
      syncNewAccounts();
    });
  });

  pyProcess.stderr.on("data", chunk => {
    const errText = chunk.toString("utf-8").trim();
    if (errText) {
      broadcast({ type: "log", level: "red", text: `[stderr] ${errText}` });
    }
  });

  pyProcess.on("close", code => {
    clearInterval(accountWatcher);
    syncNewAccounts();
    pyProcess = null;
    broadcast({ type: "status", state: "idle", code });
    broadcast({
      type: "log",
      level: code === 0 ? "green" : "yellow",
      text: `[i] app.py process exited (code ${code ?? 0}).`
    });
  });

  pyProcess.on("error", err => {
    clearInterval(accountWatcher);
    pyProcess = null;
    broadcast({ type: "status", state: "idle" });
    broadcast({ type: "log", level: "red", text: `[!] Failed to start app.py: ${err.message}` });
  });
}

function stopAppPy(silent = false) {
  if (pyProcess) {
    try {
      pyProcess.kill("SIGTERM");
    } catch (_) {}
    pyProcess = null;
    broadcast({ type: "status", state: "stopped" });
    if (!silent) {
      broadcast({ type: "log", level: "red", text: "[!] Process stopped by user." });
    }
  }
}

wss.on("connection", ws => {
  ws.send(JSON.stringify({
    type: "log",
    level: "cyan",
    text: "[✔] Connected to Render WebSocket Terminal."
  }));

  const existing = readAccounts(currentRegion);
  if (existing.length > 0) {
    ws.send(JSON.stringify({ type: "history", accounts: existing }));
  }

  ws.on("message", raw => {
    try {
      const data = JSON.parse(raw.toString());
      if (data.action === "run") {
        startAppPy(data.server, data.count);
      } else if (data.action === "stop") {
        stopAppPy(false);
      } else if (data.action === "stdin" && typeof data.input === "string") {
        if (pyProcess && pyProcess.stdin.writable) {
          pyProcess.stdin.write(data.input + "\n");
          broadcast({ type: "log", level: "cyan", text: `> ${data.input}` });
        } else {
          broadcast({ type: "log", level: "dim", text: `[i] No active Python stdin for: "${data.input}"` });
        }
      } else if (data.action === "clear_accounts") {
        clearAccountFiles(currentRegion);
        lastSentAccountCount = 0;
        broadcast({ type: "accounts_cleared" });
        broadcast({ type: "log", level: "yellow", text: `[i] Cleared ${currentRegion} account files.` });
      }
    } catch (_) {}
  });
});

app.get("/health", (_, res) => res.json({ ok: true, python: PYTHON_BIN }));

app.get("/download/:region", (req, res) => {
  const reg = req.params.region.toUpperCase() === "IND" ? "IND" : "BD";
  const txt = formatAccountsText(readAccounts(reg));
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="tanvir_accounts_${reg.toLowerCase()}.txt"`);
  res.send(txt || "No accounts generated yet.");
});

app.get("*", (_, res) => {
  if (fs.existsSync(INDEX_HTML_PATH)) {
    return res.sendFile(INDEX_HTML_PATH);
  }
  res.status(404).send("index.html not found in root directory.");
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT} using ${PYTHON_BIN}`);
});