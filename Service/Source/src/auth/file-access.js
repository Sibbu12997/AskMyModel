"use strict";
// Who else on this computer can read the bridge's private files (Windows: Get-Acl; Linux: the mode bits). .env holds the access key,
// pbi-token.txt a Power BI token, and the bridge's .js files run automatically as you (the keeper restarts the
// bridge when they change). A folder made directly under C:\ lets every signed-in Windows user change files
// in it by default ("Authenticated Users: Modify"), so this check reports any such broad access.
// Read-only: it only looks. lock-folder.cmd removes the broad access (run it yourself).
const { execFile } = require("child_process");

// Everyone, Authenticated Users, Users (by SID, so it works in every Windows language)
const BROAD = { "S-1-1-0": "Everyone", "S-1-5-11": "Authenticated Users", "S-1-5-32-545": "Users" };
const PS = `$ErrorActionPreference='Stop'; $a = Get-Acl -LiteralPath $args[0]; $a.Access | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { try { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value + '|' + $_.FileSystemRights } catch { } }`;

// -> [{ who: "Authenticated Users", rights: "Modify, Synchronize" }] (empty = only you, SYSTEM and Administrators);
// null = not Windows, or the check could not run.
function broadAccess(file) {
  if (process.platform !== "win32") return Promise.resolve(modeAccess(file));
  return new Promise(resolve => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS, file], { windowsHide: true, timeout: 15000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(parseAccess(stdout));
    });
  });
}
function parseAccess(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const [sid, rights] = line.trim().split("|");
    if (BROAD[sid] && /Read|Modify|FullControl|Write/i.test(rights || "")) out.push({ who: BROAD[sid], rights: String(rights).trim() });
  }
  return out;
}

// Linux / macOS (the Ask My Model server): the file's mode bits. Code (.js) may be readable by others, never
// writable; settings and tokens (.env, pbi-token.txt) neither. null = the file couldn't be read.
function modeAccess(file) {
  let mode;
  try { mode = require("fs").statSync(file).mode; } catch { return null; }
  return accessFromMode(mode, /\.js$/i.test(file));
}
function accessFromMode(mode, isCode = false) {
  const out = [];
  const bits = { group: (mode >> 3) & 7, "other users": mode & 7 };
  for (const [who, b] of Object.entries(bits)) {
    const rights = [!isCode && (b & 4) && "Read", (b & 2) && "Write"].filter(Boolean);
    if (rights.length) out.push({ who, rights: rights.join(", ") });
  }
  return out;
}

module.exports = { broadAccess, parseAccess, accessFromMode };
