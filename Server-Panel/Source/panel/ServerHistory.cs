// Ask My Model Server Panel - what was done from this panel, and the approval key (1.1.30). No window, no network:
// tested by CoreTests.exe.
//   History      : one line per action (when, which Windows user, which server, the action, what it was given,
//                  the result). Each line carries a hash of the line before it, so a line removed or edited outside
//                  the panel shows (tamper-evident; someone with this Windows account can still rewrite the whole
//                  file, so it is a record, not a proof).
//   ApprovalKey  : the private half of the approval key, locked with the owner's approval password (AES-256 with a
//                  key made from the password, PBKDF2 200,000 rounds, checked with HMAC-SHA256) and then encrypted for
//                  this Windows account (DPAPI). Without the password it cannot be opened, also from inside the
//                  Windows account; the password is never stored and never put on a command line.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace AskMyModel
{
    public sealed class HistoryEntry
    {
        public DateTime TimeUtc; public string WindowsUser = "", Server = "", Host = "", Action = "", Given = "", Note = "", Hash = "";
        public bool Ok;
    }

    public static class History
    {
        const string First = "askmymodel-history-1";
        static string Clean(string s) { return (s ?? "").Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' ').Trim(); }
        static string Body(HistoryEntry e)
        {
            return string.Join("\t", e.TimeUtc.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture), Clean(e.WindowsUser), Clean(e.Server), Clean(e.Host), Clean(e.Action), Clean(e.Given), e.Ok ? "done" : "failed", Clean(e.Note));
        }
        static string HashOf(string prevHash, string body)
        {
            using (var sha = SHA256.Create())
                return string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes((string.IsNullOrEmpty(prevHash) ? First : prevHash) + "\n" + body)).Take(16).Select(b => b.ToString("x2", CultureInfo.InvariantCulture)));
        }
        // the line to add after the last line of the file (lastLine: null or empty for a new file)
        public static string NextLine(string lastLine, HistoryEntry e)
        {
            var prev = (lastLine ?? "").Split('\t').LastOrDefault() ?? "";
            if (e.Note.Length > 300) e.Note = e.Note.Substring(0, 300) + "...";
            var body = Body(e);
            return body + "\t" + HashOf(prev, body);
        }
        // the entries, oldest first; intact: false when a line was changed, removed or added outside the panel
        public static List<HistoryEntry> Read(IEnumerable<string> lines, out bool intact)
        {
            intact = true;
            var list = new List<HistoryEntry>(); var prev = "";
            foreach (var raw in lines ?? new string[0])
            {
                var line = (raw ?? "").TrimEnd('\r', '\n');
                if (line.Length == 0) continue;
                var p = line.Split('\t');
                DateTime t;
                if (p.Length != 9 || !DateTime.TryParseExact(p[0], "yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out t)) { intact = false; continue; }
                var body = string.Join("\t", p.Take(8));
                if (HashOf(prev, body) != p[8]) intact = false;
                prev = p[8];
                list.Add(new HistoryEntry { TimeUtc = t, WindowsUser = p[1], Server = p[2], Host = p[3], Action = p[4], Given = p[5], Ok = p[6] == "done", Note = p[7], Hash = p[8] });
            }
            return list;
        }
        public static string Csv(IEnumerable<HistoryEntry> entries, TimeZoneInfo tz)
        {
            var sb = new StringBuilder("Time,Windows user,Server,Address,Action,Given,Result,Note\r\n");
            foreach (var e in entries)
                sb.Append(Usage.Cell(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(e.TimeUtc, DateTimeKind.Utc), tz).ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture))).Append(',')
                  .Append(Usage.Cell(e.WindowsUser)).Append(',').Append(Usage.Cell(e.Server)).Append(',').Append(Usage.Cell(e.Host)).Append(',').Append(Usage.Cell(e.Action)).Append(',')
                  .Append(Usage.Cell(e.Given)).Append(',').Append(e.Ok ? "Done" : "Failed").Append(',').Append(Usage.Cell(e.Note)).Append("\r\n");
            return sb.ToString();
        }
        // what an action is called in the window and the history
        public static string ActionName(string action, string arg)
        {
            switch (action)
            {
                case "restart": return "Restart " + (arg == "bridge" ? "the AI bridge" : arg == "ollama" ? "the AI engine" : arg == "tunnel" ? "the tunnel" : arg);
                case "use-tunnel-address": return "Use the internet link's new address";
                case "set-fixed-address": return "Keep a fixed address";
                case "use-fixed-address": return "Switch to the fixed address";
                case "use-temporary-address": return "Switch to a temporary address";
                case "use-web-address": return "Switch to your own domain";
                case "web-settings": return "Web server settings";
                case "set-model": return "Switch the AI model";
                case "remove-model": return "Remove an AI model";
                case "ai-settings": return "Change an AI setting";
                case "receive-definition": return "Update report knowledge";
                case "models": return "AI models";
                case "model-download": return "Download an AI model";
                case "upgrade-ollama": return "Upgrade the AI engine";
                case "upgrade-node": return "Upgrade Node.js";
                case "update": return "Install an update";
                case "rollback": return "Roll back to the previous release";
                case "backup": return "Back up";
                case "signout-all": return "Sign everyone out of the AI";
                case "signout-user": return "Sign one person out of the AI";
                case "access-add": return "Add a person";
                case "access-remove": return "Remove a person";
                case "trust-kit-key": return "Trust this panel's approval key";
                case "approval-key": return "Make the approval key";
                case "prepare-visual": return "Prepare the visual";
                case "visual-mode": return "Visual type";
                case "ai-engine": return "AI that plans the questions";
                case "ai-provider": return "Cloud AI and model";
                case "ai-key": return "Cloud AI key";
                case "ai-test": return "Test the cloud AI";
                case "ai-profile-add": return "Save a cloud AI";
                case "ai-profile-edit": return "Change a saved cloud AI";
                case "ai-profile-delete": return "Delete a saved cloud AI";
                case "ai-profile-use": return "Use a saved cloud AI";
                case "visual-address": return "Show the visual's server address";
                case "add-server": return "Add the server";
                case "edit-server": return "Change the server's settings";
                case "remove-server": return "Remove the server";
                default: return action;
            }
        }
    }

    public static class ApprovalKey
    {
        // (security review: one 20-byte PBKDF2 block, then two keys made from it with HMAC; asking PBKDF2 for 64 bytes
        // made the owner's PC do 4 times the work an attacker needs. SHA-1 is what .NET Framework 4 offers here.)
        public const int MinPassword = 10, Rounds = 600000;
        public static string CheckPassword(string password, string again)
        {
            if ((password ?? "").Length < MinPassword) return "Use at least " + MinPassword.ToString(CultureInfo.InvariantCulture) + " characters.";
            if (password != again) return "The two passwords are not the same.";
            return null;
        }
        static void Keys(string password, byte[] salt, out byte[] enc, out byte[] mac)
        {
            byte[] master;
            using (var kdf = new Rfc2898DeriveBytes(Encoding.UTF8.GetBytes(password ?? ""), salt, Rounds)) master = kdf.GetBytes(20);
            using (var h = new HMACSHA256(master)) { enc = h.ComputeHash(Encoding.ASCII.GetBytes("askmymodel approval enc")); mac = h.ComputeHash(Encoding.ASCII.GetBytes("askmymodel approval mac")); }
            Array.Clear(master, 0, master.Length);
        }
        static byte[] Mac(byte[] key, params byte[][] parts)
        {
            using (var h = new HMACSHA256(key)) return h.ComputeHash(parts.SelectMany(p => p).ToArray());
        }
        // "v1:<salt>:<iv>:<ciphertext>:<mac>" (base64 parts), not yet encrypted for the Windows account
        public static string Lock(string privateKeyText, string password)
        {
            var salt = new byte[16]; var iv = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) { rng.GetBytes(salt); rng.GetBytes(iv); }
            byte[] ek, mk; Keys(password, salt, out ek, out mk);
            byte[] ct;
            using (var aes = new AesManaged { KeySize = 256, Mode = CipherMode.CBC, Padding = PaddingMode.PKCS7, Key = ek, IV = iv })
            using (var enc = aes.CreateEncryptor()) { var plain = Encoding.UTF8.GetBytes(privateKeyText ?? ""); ct = enc.TransformFinalBlock(plain, 0, plain.Length); Array.Clear(plain, 0, plain.Length); }
            var mac = Mac(mk, salt, iv, ct);
            Array.Clear(ek, 0, ek.Length); Array.Clear(mk, 0, mk.Length);
            return "v2:" + Convert.ToBase64String(salt) + ":" + Convert.ToBase64String(iv) + ":" + Convert.ToBase64String(ct) + ":" + Convert.ToBase64String(mac);
        }
        // the private key's text, or null when the password is wrong or the text was changed
        public static string Unlock(string locked, string password)
        {
            try
            {
                var p = (locked ?? "").Split(':');
                if (p.Length != 5 || p[0] != "v2") return null;
                byte[] salt = Convert.FromBase64String(p[1]), iv = Convert.FromBase64String(p[2]), ct = Convert.FromBase64String(p[3]), mac = Convert.FromBase64String(p[4]);
                byte[] ek, mk; Keys(password, salt, out ek, out mk);
                var want = Mac(mk, salt, iv, ct);
                var diff = want.Length ^ mac.Length;
                for (var i = 0; i < want.Length && i < mac.Length; i++) diff |= want[i] ^ mac[i];   // (constant time)
                if (diff != 0) return null;
                using (var aes = new AesManaged { KeySize = 256, Mode = CipherMode.CBC, Padding = PaddingMode.PKCS7, Key = ek, IV = iv })
                using (var dec = aes.CreateDecryptor()) { var plain = dec.TransformFinalBlock(ct, 0, ct.Length); var text = Encoding.UTF8.GetString(plain); Array.Clear(plain, 0, plain.Length); return text; }
            }
            catch { return null; }
        }
    }

    // (1.2.0) People: admins (full control, their own approval key) and viewers (they only look). A new person's
    // panel makes an ACCESS REQUEST (their public keys: safe to send by chat or e-mail); an admin pastes it in People
    // and approves adding them with their approval password (the server checks that signature).
    public sealed class AccessRequest { public string Name = "", Role = "viewer", PanelKey = "", ApprovalKey = "-", Server = ""; }
    public sealed class Person { public string Name = "", Role = "", PanelFp = "", ApprovalFp = "", Added = "", By = ""; }
    public static class Access
    {
        static readonly Regex NameRe = new Regex("^[a-z][a-z0-9._-]{1,31}$");
        static readonly Regex PanelKeyRe = new Regex("^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384) [A-Za-z0-9+/=]{60,}$");
        static readonly Regex ApprovalKeyRe = new Regex("^ssh-ed25519 [A-Za-z0-9+/=]{60,}$");
        public const string Header = "Ask My Model access request";
        public static bool ValidName(string n) { return NameRe.IsMatch(n ?? ""); }
        // "ssh-ed25519 AAAA... comment" -> "ssh-ed25519 AAAA..." (what the server keeps)
        public static string KeyOnly(string line)
        {
            var p = (line ?? "").Trim().Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            return p.Length >= 2 ? p[0] + " " + p[1] : "";
        }
        // a name from the Windows account: "ACER\S.Singh" -> "s.singh"
        public static string SuggestName(string windowsUser)
        {
            var u = (windowsUser ?? "").Split('\\').Last().ToLowerInvariant();
            var n = new string(u.Where(ch => (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-').ToArray());
            while (n.Length > 0 && !(n[0] >= 'a' && n[0] <= 'z')) n = n.Substring(1);
            if (n.Length > 32) n = n.Substring(0, 32);
            return n.Length >= 2 ? n : "person";
        }
        // (1.7.2) the first admin's one command, run at the server: it holds the key itself, so nothing is saved there by hand. The temporary file is the
        // account's own (mktemp), so nobody else on the server can put another key in its place. null: why says what is wrong
        public static string FirstAdminCommand(bool windows, string publicKey, string approvalKey, string name, string from, out string why)
        {
            why = null; var m = Regex.Match((publicKey ?? "").Trim(), @"^(ssh-ed25519 [A-Za-z0-9+/=]{60,})(?: |$)"); name = (name ?? "").Trim(); from = Regex.Replace(from ?? "", @"\s", "");
            if (!m.Success) why = "Generate an access key first.";
            else if (!Regex.IsMatch(name, @"^[a-z][a-z0-9._-]{1,31}\z")) why = "Your name on the server: 2 to 32 small letters, digits, dot, dash or underscore, starting with a letter.";
            else if (from.Length > 0 && !from.Split(',').All(p => { System.Net.IPAddress ip; var x = Regex.Match(p, @"^((?:[0-9]{1,3}\.){3}[0-9]{1,3})(?:/([0-9]|[12][0-9]|3[0-2]))?\z"); return x.Success && System.Net.IPAddress.TryParse(x.Groups[1].Value, out ip); })) why = "The office's address looks like 203.0.113.10. Leave it empty if you don't know it.";
            if (why != null) return null;
            // (with this PC's approval key, when it has one: else the admin would have to give it by hand afterwards, server by server)
            var key = m.Groups[1].Value; var a = Regex.Match((approvalKey ?? "").Trim(), @"^(ssh-ed25519 [A-Za-z0-9+/=]{60,})(?: |$)"); var too = a.Success;
            return windows
                ? "$f = \"$env:TEMP\\askmymodel-panel.pub\"; Set-Content -LiteralPath $f '" + key + "'; " + (too ? "$g = \"$env:TEMP\\askmymodel-approval.pub\"; Set-Content -LiteralPath $g '" + a.Groups[1].Value + "'; " : "") + "powershell -ExecutionPolicy Bypass -File C:\\AskMyModel-Server\\kit\\panel-access.ps1 -Key $f" + (too ? " -KitKey $g" : "") + " -Name " + name + (from.Length > 0 ? " -From '" + from + "'" : " -AnyAddress") + "; Remove-Item -LiteralPath $f" + (too ? ", $g" : "")
                : "f=$(mktemp) && echo '" + key + "' > \"$f\" && " + (too ? "g=$(mktemp) && echo '" + a.Groups[1].Value + "' > \"$g\" && " : "") + "sudo /data/ask-my-model/kit/panel-access.sh --key \"$f\"" + (too ? " --kit-key \"$g\"" : "") + " --name " + name + (from.Length > 0 ? " --from " + from : " --any-address") + "; rm -f \"$f\"" + (too ? " \"$g\"" : "");
        }
        public static string Request(AccessRequest r)
        {
            return Header + "\r\nserver: " + r.Server + "\r\nname: " + r.Name + "\r\nrole: " + r.Role + "\r\npanel-key: " + KeyOnly(r.PanelKey)
                + "\r\napproval-key: " + (r.Role == "admin" && r.ApprovalKey != "-" ? KeyOnly(r.ApprovalKey) : "-") + "\r\n";
        }
        // the request pasted by an admin; null with the reason when it can't be used
        public static AccessRequest ParseRequest(string text, out string problem)
        {
            problem = null;
            var r = new AccessRequest();
            var seen = false;
            foreach (var raw in (text ?? "").Replace("\r", "").Split('\n'))
            {
                var line = raw.Trim();
                if (line == Header) { seen = true; continue; }
                var i = line.IndexOf(':'); if (i <= 0) continue;
                var k = line.Substring(0, i).Trim().ToLowerInvariant(); var v = line.Substring(i + 1).Trim();
                if (k == "name") r.Name = v.ToLowerInvariant(); else if (k == "role") r.Role = v.ToLowerInvariant();
                else if (k == "panel-key") r.PanelKey = KeyOnly(v); else if (k == "approval-key") r.ApprovalKey = v == "-" ? "-" : KeyOnly(v);
                else if (k == "server") r.Server = v;
            }
            if (!seen) { problem = "That is not an access request (it starts with \"" + Header + "\")."; return null; }
            if (r.Role != "admin" && r.Role != "viewer") { problem = "The role must be admin or viewer."; return null; }
            if (!ValidName(r.Name)) { problem = "The name must be 2 to 32 small letters, digits, dot, dash or underscore, starting with a letter."; return null; }
            if (!PanelKeyRe.IsMatch(r.PanelKey)) { problem = "The request has no valid panel key."; return null; }
            if (r.Role == "admin" && !ApprovalKeyRe.IsMatch(r.ApprovalKey)) { problem = "An admin's request must include their approval key: they set it up first (Approval key...), then copy the request again."; return null; }
            if (r.Role == "viewer") r.ApprovalKey = "-";
            return r;
        }
        static string Sha(string s) { using (var sha = SHA256.Create()) return string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(s ?? "")).Select(b => b.ToString("x2", CultureInfo.InvariantCulture))); }
        // what the admin's approval key signs (the server rebuilds the same text and checks the signature). It names
        // the server (its host-key fingerprint) and the time (UTC): the server refuses one for another server or older
        // than 15 minutes, so a kept copy can't be sent again later (security review of 27 Nov 2026).
        public static string Now(DateTime utc) { return utc.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture); }
        public static string AddMessage(AccessRequest r, string hostFp, string at) { return "askmymodel-access-add\n" + r.Role + "\n" + r.Name + "\n" + Sha(KeyOnly(r.PanelKey)) + "\n" + Sha(r.ApprovalKey == "-" ? "-" : KeyOnly(r.ApprovalKey)) + "\n" + hostFp + "\n" + at + "\n"; }
        public static string RemoveMessage(string name, string hostFp, string at) { return "askmymodel-access-remove\n" + name + "\n" + hostFp + "\n" + at + "\n"; }
        // what goes on standard input before the signature
        public static string AddInput(AccessRequest r, string at) { return KeyOnly(r.PanelKey) + "\n" + (r.ApprovalKey == "-" ? "-" : KeyOnly(r.ApprovalKey)) + "\n" + at + "\n"; }
        public static string RemoveInput(string at) { return at + "\n"; }
        // the server's access-list: "person: name<TAB>role<TAB>panel fp<TAB>approval fp<TAB>added<TAB>by"
        public static List<Person> ParseList(string output)
        {
            var list = new List<Person>();
            foreach (var raw in (output ?? "").Replace("\r", "").Split('\n'))
            {
                if (!raw.StartsWith("person: ", StringComparison.Ordinal)) continue;
                var p = raw.Substring(8).Split('\t');
                if (p.Length < 6 || !ValidName(p[0]) || (p[1] != "admin" && p[1] != "viewer")) continue;
                list.Add(new Person { Name = p[0], Role = p[1], PanelFp = p[2], ApprovalFp = p[3], Added = p[4], By = p[5] });
            }
            return list;
        }
    }

    // What the panel keeps for itself beside the servers (config\servers\panel.txt): the approval key (its public
    // half, and the private half locked with the password and encrypted for this Windows account) and the folder the
    // last update was taken from.
    public sealed class PanelState
    {
        public string ApprovalPublic = "", ApprovalLocked = "", ApprovalFingerprint = "", KitFolder = "";
        public bool LiveRefresh;   // (1.4.5) the server's state read again by itself (near real-time), or only on Refresh
        // (1.7.0) this window's look: the list hidden, the groups opened or closed other than at first, the widths (0: as at first)
        public bool MenuSmall; public string Groups = ""; public int SideWidth, InfoWidth;
        public bool Unreadable;   // the file exists but could not be read: risky actions stay locked (not "no key")
        public string AsRead;   // (1.6.5) the file's text when this was read or saved: anything else in it now is another panel's
        // what another panel changed meanwhile and this one didn't (how the window looks is each panel's own)
        public void TakeOver(PanelState was, PanelState now)
        {
            if (ApprovalPublic == was.ApprovalPublic && ApprovalLocked == was.ApprovalLocked) { ApprovalPublic = now.ApprovalPublic; ApprovalLocked = now.ApprovalLocked; ApprovalFingerprint = now.ApprovalFingerprint; }
            if (KitFolder == was.KitFolder) KitFolder = now.KitFolder;
        }
        static string B(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s ?? "")); }
        static string U(string s) { try { return Encoding.UTF8.GetString(Convert.FromBase64String(s ?? "")); } catch { return ""; } }
        public bool HasApproval { get { return ApprovalPublic.Length > 0 && ApprovalLocked.Length > 0; } }
        public string Serialize()
        {
            return "# Ask My Model Control Panel (values base64; the approval key is locked with the approval password and encrypted for this Windows account)\n"
                + "approvalpublic=" + B(ApprovalPublic) + "\napprovallocked=" + ApprovalLocked + "\napprovalfingerprint=" + B(ApprovalFingerprint) + "\nkitfolder=" + B(KitFolder) + "\nliverefresh=" + (LiveRefresh ? "1" : "0") + "\nmenusmall=" + (MenuSmall ? "1" : "0") + "\ngroups=" + B(Groups) + "\nsidewidth=" + SideWidth + "\ninfowidth=" + InfoWidth + "\n";
        }
        static int Wide(string v) { int n; return int.TryParse(v, out n) && n >= 100 && n <= 2000 ? n : 0; }
        public static PanelState Parse(string text)
        {
            var s = new PanelState();
            foreach (var raw in (text ?? "").Replace("\r", "").Split('\n'))
            {
                var line = raw.Trim(); var i = line.IndexOf('=');
                if (i <= 0 || line.StartsWith("#", StringComparison.Ordinal)) continue;
                var k = line.Substring(0, i); var v = line.Substring(i + 1);
                if (k == "approvalpublic") s.ApprovalPublic = U(v);
                else if (k == "approvallocked") s.ApprovalLocked = v;
                else if (k == "approvalfingerprint") s.ApprovalFingerprint = U(v);
                else if (k == "liverefresh") s.LiveRefresh = v == "1";
                else if (k == "menusmall") s.MenuSmall = v == "1";
                else if (k == "groups") s.Groups = U(v);
                else if (k == "sidewidth") s.SideWidth = Wide(v);
                else if (k == "infowidth") s.InfoWidth = Wide(v);
                else if (k == "kitfolder") s.KitFolder = U(v);
            }
            return s;
        }
    }
}
