const fs = require("fs");
const path = require("path");

const ROOT_DIR = __dirname;

function getAccountFiles(region = "BD") {
  const reg = String(region).toUpperCase() === "IND" ? "ind" : "bd";
  return {
    txtFile: path.join(ROOT_DIR, `account_${reg}.txt`),
    jsonFile: path.join(ROOT_DIR, `account_${reg}.json`)
  };
}

/**
 * app.py থেকে লেখা TXT লাইন পার্স করে structured object বানায়:
 * GAME_UID: ... | GARENA_UID: ... | PASS: ... | NAME: ... | REGION: ...
 */
function parseTxtLine(line, fallbackRegion = "BD") {
  if (!line || !line.includes("NAME:") || !line.includes("PASS:")) return null;

  const parts = line.split("|").map(s => s.trim());
  const acc = {
    gameUid: "",
    uid: "",
    password: "",
    name: "",
    region: fallbackRegion
  };

  for (const p of parts) {
    if (p.startsWith("GAME_UID:")) acc.gameUid = p.replace("GAME_UID:", "").trim();
    else if (p.startsWith("GARENA_UID:")) acc.uid = p.replace("GARENA_UID:", "").trim();
    else if (p.startsWith("PASS:")) acc.password = p.replace("PASS:", "").trim();
    else if (p.startsWith("NAME:")) acc.name = p.replace("NAME:", "").trim();
    else if (p.startsWith("REGION:")) acc.region = p.replace("REGION:", "").trim();
  }

  return acc.name && acc.password ? acc : null;
}

function readAccounts(region = "BD") {
  const { txtFile, jsonFile } = getAccountFiles(region);

  if (fs.existsSync(jsonFile)) {
    try {
      const raw = JSON.parse(fs.readFileSync(jsonFile, "utf-8"));
      if (Array.isArray(raw)) {
        return raw.map(item => ({
          name: item.name || "",
          uid: String(item.uid || ""),
          gameUid: String(item.account_id || item.gameUid || ""),
          password: String(item.password || ""),
          region: item.region || String(region).toUpperCase()
        })).filter(a => a.name && a.password);
      }
    } catch (_) {}
  }

  if (fs.existsSync(txtFile)) {
    const lines = fs.readFileSync(txtFile, "utf-8").split(/\r?\n/);
    return lines
      .map(l => parseTxtLine(l, String(region).toUpperCase()))
      .filter(Boolean);
  }

  return [];
}

function formatAccountsText(accounts = []) {
  return accounts
    .map(a => `NAME: ${a.name} | UID: ${a.uid} | GAME_UID: ${a.gameUid} | PASS: ${a.password} | REGION: ${a.region}`)
    .join("\n");
}

function clearAccountFiles(region = "BD") {
  const { txtFile, jsonFile } = getAccountFiles(region);
  for (const f of [txtFile, jsonFile]) {
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    }
  }
}

module.exports = {
  getAccountFiles,
  parseTxtLine,
  readAccounts,
  formatAccountsText,
  clearAccountFiles
};