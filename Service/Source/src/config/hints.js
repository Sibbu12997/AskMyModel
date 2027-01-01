"use strict";
// What to run, said for the computer the bridge is on. On a Linux server: the systemd services and the kit's scripts. On a Windows
// server: its Windows services and check.ps1. In the source folder on a PC: its own .cmd files.
// (2.2.64: a Windows server was still told to click Start in a program of the old full package, and everybody to run stamp-visual.cmd)
// The visual is always made in the Server Panel.
const fs = require("fs");
const path = require("path");
const LINUX = process.platform !== "win32";
const INSTALLED = !LINUX && !fs.existsSync(path.join(__dirname, "..", "..", "start-service-test.cmd"));
const VISUAL = "make the visual again in the Server Panel (Reports > Prepare visual) and import it into each report";
//             [source folder (Windows), Linux server, Windows server]
const HINTS = {
  startBridge:  ["start-service-test.cmd", "sudo systemctl start ask-my-model", "Start-Service AskMyModel-AI (PowerShell as Administrator)"],
  startTunnel:  ["start-tunnel.cmd (in another window)", "sudo systemctl start ask-my-model-quicktunnel (or ask-my-model-namedtunnel for a fixed address)", "Start-Service AskMyModel-QuickTunnel (or AskMyModel-NamedTunnel for a fixed address; PowerShell as Administrator)"],
  restartBridge:["close the bridge window and run start-service-test.cmd again", "sudo systemctl restart ask-my-model", "Restart-Service AskMyModel-AI (PowerShell as Administrator)"],
  startOllama:  ["start Ollama", "sudo systemctl start ollama", "Start-Service AskMyModel-Ollama (PowerShell as Administrator)"],
  stampVisual:  [VISUAL, VISUAL, VISUAL],
  lockFolder:   ["run lock-folder.cmd in this folder (keeps access for you, SYSTEM and Administrators)", "sudo chown -R askmymodel:askmymodel <bridge folder> && sudo chmod 600 <bridge folder>/.env",
    "let only Administrators, SYSTEM and the service AskMyModel-AI open the server's config folder (folder Properties > Security)"],
  azLogin:      ["install the Azure CLI (winget install -e --id Microsoft.AzureCLI), then run: az login", "install the Azure CLI (curl -sL https://aka.ms/InstallAzureCLIDeb | sudo bash), then sign in as the bridge's account: sudo -u askmymodel az login --use-device-code --allow-no-subscriptions",
    "install the Azure CLI (winget install -e --id Microsoft.AzureCLI), then run: az login"],
  checkService: ["check-service.cmd", "sudo -u askmymodel node scripts/check-service.js", "powershell -ExecutionPolicy Bypass -File <server folder>\\kit\\check.ps1"],
};
const hint = key => (HINTS[key] ? HINTS[key][LINUX ? 1 : INSTALLED ? 2 : 0] : "");
module.exports = { hint, INSTALLED, LINUX };
