// Ask My Model Server Panel - managing an Ask My Model server (1.1.27, the owner's request of 26 Nov 2026): the parts
// that need no Windows, no network and no SSH, so they are tested by CoreTests.exe like Core.cs.
//   ServerProfile : one server the panel can manage (address, SSH port and account, the bridge's port on the server,
//                   the server's pinned host key, the panel's key file, the encrypted secrets)
//   ServerStore   : the profiles as a small text file (values base64-encoded), and the one selected
//   ServerRules   : what an address, account, port, model name, public address or fingerprint may be (checked
//                   before anything is passed to ssh.exe, so a value can never become an ssh option or a command)
//   ServerStatus  : the server's "key: value" status lines
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace AskMyModel
{
    public sealed class ServerProfile
    {
        public string Name = "", Host = "", User = "askadmin", HostKeyLine = "", KeyFile = "", KeyEnc = "", AdminKeyEnc = "", PublicKey = "";
        public int SshPort = 22, BridgePort = 3220;
        // (1.4.2) the kind of server, chosen when it is added ("linux" or "windows"); the server's own status corrects it
        public string Platform = "linux";
        public bool IsWindows { get { return Platform == "windows"; } }
        public ServerProfile Copy() { return (ServerProfile)MemberwiseClone(); }
        // (1.2.0) a viewer signs in to the viewers' account: the server lets it only look (health, logs, users)
        public bool IsViewer { get { return User == ServerRules.ViewerAccount; } }
    }

    public static class ServerRules
    {
        // a host name or an IPv4 address; never starting with "-" (it would be read as an ssh option)
        static readonly Regex HostRe = new Regex(@"^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*|(?:\d{1,3}\.){3}\d{1,3})$");
        static readonly Regex UserRe = new Regex(@"^[a-z_][a-z0-9_-]{0,31}$");
        static readonly Regex NameRe = new Regex(@"^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$");
        public static readonly Regex ModelRe = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(:[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$");
        public static readonly Regex UrlRe = new Regex(@"^https://[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+(:[0-9]{2,5})?/?$");
        static readonly Regex FingerprintRe = new Regex(@"^SHA256:[A-Za-z0-9+/]{43}=?$");

        public static string CheckProfile(ServerProfile p)
        {
            if (p == null) return "No server.";
            if (!NameRe.IsMatch(p.Name ?? "")) return "Name: letters, digits, spaces, dot, dash or underscore (up to 40).";
            if (!HostRe.IsMatch(p.Host ?? "") || (p.Host ?? "").Length > 253) return "Address: the server's name or IPv4 address only (no https://, no spaces).";
            if (Regex.IsMatch(p.Host, @"^(?:\d{1,3}\.){3}\d{1,3}$") && p.Host.Split('.').Any(x => int.Parse(x, CultureInfo.InvariantCulture) > 255)) return "Address: not a valid IPv4 address.";
            if (p.SshPort < 1 || p.SshPort > 65535) return "SSH port: 1 to 65535.";
            if (p.BridgePort < 1 || p.BridgePort > 65535) return "Bridge port: 1 to 65535.";
            if (!UserRe.IsMatch(p.User ?? "")) return "Account: lower-case letters, digits, dash or underscore.";
            return null;
        }
        // "SHA256:abc..." as panel-access.sh prints it (spaces and the key type after it are ignored)
        public static string NormalizeFingerprint(string s)
        {
            var t = (s ?? "").Trim().Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault(x => x.StartsWith("SHA256:", StringComparison.Ordinal)) ?? "";
            t = t.TrimEnd('=');
            return FingerprintRe.IsMatch(t) ? t : null;
        }
        public static bool SameFingerprint(string a, string b)
        {
            var x = NormalizeFingerprint(a); var y = NormalizeFingerprint(b);
            return x != null && y != null && string.Equals(x, y, StringComparison.Ordinal);
        }
        // the known_hosts line ssh-keyscan gave for exactly this host and port (and nothing else)
        public static string HostKeyLineFor(ServerProfile p, string keyscanLine)
        {
            var parts = (keyscanLine ?? "").Trim().Split(' ');
            if (parts.Length < 3) return null;
            var want = p.SshPort == 22 ? p.Host : "[" + p.Host + "]:" + p.SshPort.ToString(CultureInfo.InvariantCulture);
            if (!string.Equals(parts[0], want, StringComparison.OrdinalIgnoreCase)) return null;
            if (!Regex.IsMatch(parts[1], "^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384)$")) return null;
            if (!Regex.IsMatch(parts[2], "^[A-Za-z0-9+/=]{60,}$")) return null;
            return want + " " + parts[1] + " " + parts[2];
        }
        // (1.1.28) the one line of ssh's output that says why it failed (timed out, refused, unknown name), short;
        // null when there is nothing useful
        public static string SshProblem(string sshOutput)
        {
            var line = (sshOutput ?? "").Replace("\r", "").Split('\n').Select(l => l.Trim())
                .Where(l => l.Length > 0 && !l.StartsWith("Warning:", StringComparison.OrdinalIgnoreCase) && !l.StartsWith("**", StringComparison.Ordinal))
                .LastOrDefault();
            if (line == null) return null;
            line = Regex.Replace(line, @"[^\x20-\x7E]", "");
            return line.Length > 160 ? line.Substring(0, 160) : line;
        }
        // (1.4.7) An action whose answer never came back (a time limit, a lost connection) may still be running on the server,
        // or be done: said so, never "nothing was changed". Not for a connection that was never made, nor for an action that
        // only reads.
        public const string Lost = "The connection ended before the server answered. It may still be running or already done: Refresh before trying again.";
        static readonly Regex NeverStarted = new Regex(@"ssh: connect to host|Could not resolve hostname|Permission denied|Host key verification failed|HOST IDENTIFICATION HAS CHANGED|kex_exchange_identification|banner exchange|Too many authentication failures|no matching host key|Bad configuration option|Identity file", RegexOptions.IgnoreCase);
        static readonly string[] Reads = { "status", "tunnel-address", "logs", "admin-key", "view-key", "models", "access-list", "ai-profiles", "ai-test", "web-settings", "receive-kit", "receive-sig" };
        public static bool MayHaveRun(string action, int exit, string output)
        {
            if (Reads.Contains(action) || (exit != -1 && exit != 255)) return false;
            return exit == -1 || !NeverStarted.IsMatch(output ?? "");
        }
        // the server's admin key: the first line that can be one (anything ssh itself says comes after it)
        public static string KeyLine(string output)
        {
            return (output ?? "").Replace("\r", "").Split('\n').Select(x => x.Trim()).FirstOrDefault(x => Regex.IsMatch(x, @"^(?!\*\*)[\x21-\x7E]{24,400}$"));
        }
        // "LOCAL-ONLY: ..." wherever it stands (ssh's own warnings can come before or after it); null when it isn't there
        public static string LocalOnly(string output)
        {
            var l = (output ?? "").Replace("\r", "").Split('\n').Select(x => x.Trim()).FirstOrDefault(x => x.StartsWith("LOCAL-ONLY:", StringComparison.Ordinal));
            return l == null ? null : l.Substring("LOCAL-ONLY:".Length).Trim();
        }
        // (1.1.28) the account panel-access.sh makes for the panel (another account is the owner's own login)
        public const string PanelAccount = "askadmin";
        // (1.2.0) the viewers' account (they only look); admins sign in to PanelAccount
        public const string ViewerAccount = "askview";
        public static string Sha256OfFile(string file)
        {
            using (var sha = SHA256.Create()) using (var f = File.OpenRead(file))
                return string.Concat(sha.ComputeHash(f).Select(b => b.ToString("x2", CultureInfo.InvariantCulture)));
        }
        // one server action and its arguments, as askmymodel-admin accepts them; anything else is refused here already
        public static string Action(string action, params string[] args)
        {
            var allowed = new[] { "status", "tunnel-address", "use-tunnel-address", "restart", "logs", "admin-key", "models", "set-model", "remove-model", "ai-settings", "receive-definition", "upgrade-ollama", "receive-kit", "receive-sig", "update", "rollback", "backup", "trust-kit-key", "set-fixed-address", "use-fixed-address", "use-temporary-address", "use-web-address", "web-settings", "view-key", "access-list", "access-add", "access-remove", "visual-mode", "ai-engine", "ai-provider", "ai-key", "ai-test", "upgrade-node", "ai-profiles", "ai-profile-add", "ai-profile-edit", "ai-profile-delete", "ai-profile-use" };
            if (!allowed.Contains(action)) throw new ArgumentException("not a server action: " + action);
            foreach (var a in args)
                if (a == null || !Regex.IsMatch(a, @"^[A-Za-z0-9:._/-]{1,200}$") || a.StartsWith("-", StringComparison.Ordinal)) throw new ArgumentException("not an allowed argument");
            return string.Join(" ", new[] { action }.Concat(args));
        }
    }

    public static class ServerStore
    {
        static string B(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s ?? "")); }
        static string U(string s) { try { return Encoding.UTF8.GetString(Convert.FromBase64String(s ?? "")); } catch { return ""; } }

        public static string Serialize(IList<ServerProfile> list, string selected)
        {
            var sb = new StringBuilder();
            sb.Append("# Ask My Model Control Panel servers (values base64; secrets are also encrypted for this Windows account)\n");
            sb.Append("selected=").Append(B(selected)).Append('\n');
            foreach (var p in list)
            {
                sb.Append("[server]\n");
                sb.Append("name=").Append(B(p.Name)).Append('\n').Append("host=").Append(B(p.Host)).Append('\n');
                sb.Append("sshport=").Append(p.SshPort.ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append("bridgeport=").Append(p.BridgePort.ToString(CultureInfo.InvariantCulture)).Append('\n');
                sb.Append("user=").Append(B(p.User)).Append('\n').Append("hostkey=").Append(B(p.HostKeyLine)).Append('\n');
                sb.Append("keyfile=").Append(B(p.KeyFile)).Append('\n').Append("keyenc=").Append(p.KeyEnc ?? "").Append('\n');
                sb.Append("publickey=").Append(B(p.PublicKey)).Append('\n').Append("adminkeyenc=").Append(p.AdminKeyEnc ?? "").Append('\n');
                sb.Append("platform=").Append(p.IsWindows ? "windows" : "linux").Append('\n');
            }
            return sb.ToString();
        }
        // (1.6.5) the file was changed by a second panel since this one read it: this panel's own changes, and everything else as
        // the other left it. shortcut: the same server changed in both keeps this panel's; two people never share one account's file
        public static void Merge(IList<ServerProfile> mine, IList<ServerProfile> was, IList<ServerProfile> now)
        {
            Func<ServerProfile, string> text = s => Serialize(new[] { s }, "");
            Func<IList<ServerProfile>, string, ServerProfile> named = (l, n) => l.FirstOrDefault(x => x.Name == n);
            foreach (var m in mine.ToList())
            {
                var before = named(was, m.Name); if (before == null || text(before) != text(m)) continue;
                var other = named(now, m.Name); if (other == null) mine.Remove(m); else if (text(other) != text(m)) mine[mine.IndexOf(m)] = other;
            }
            foreach (var n in now) if (named(mine, n.Name) == null && named(was, n.Name) == null) mine.Add(n);
        }
        public static List<ServerProfile> Parse(string text, out string selected)
        {
            selected = "";
            var list = new List<ServerProfile>();
            ServerProfile cur = null;
            foreach (var raw in (text ?? "").Replace("\r", "").Split('\n'))
            {
                var line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#", StringComparison.Ordinal)) continue;
                if (line == "[server]") { cur = new ServerProfile(); list.Add(cur); continue; }
                var i = line.IndexOf('='); if (i <= 0) continue;
                var k = line.Substring(0, i); var v = line.Substring(i + 1);
                if (cur == null) { if (k == "selected") selected = U(v); continue; }
                int n;
                switch (k)
                {
                    case "name": cur.Name = U(v); break;
                    case "host": cur.Host = U(v); break;
                    case "sshport": if (int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out n)) cur.SshPort = n; break;
                    case "bridgeport": if (int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out n)) cur.BridgePort = n; break;
                    case "user": cur.User = U(v); break;
                    case "hostkey": cur.HostKeyLine = U(v); break;
                    case "keyfile": cur.KeyFile = U(v); break;
                    case "keyenc": cur.KeyEnc = v; break;
                    case "publickey": cur.PublicKey = U(v); break;
                    case "adminkeyenc": cur.AdminKeyEnc = v; break;
                    case "platform": cur.Platform = v == "windows" ? "windows" : "linux"; break;
                }
            }
            // (a profile that doesn't pass the rules is not loaded: never passed to ssh.exe)
            return list.Where(p => ServerRules.CheckProfile(p) == null).ToList();
        }
    }

    public static class ServerStatus
    {
        public static Dictionary<string, string> Parse(string text)
        {
            var d = new Dictionary<string, string>(StringComparer.Ordinal);
            // (1.4.7) what kind of server it is and where it lives come from the kit's own tool, before the AI service's reply:
            // a line of that name after it is not believed
            var after = false;
            foreach (var raw in (text ?? "").Replace("\r", "").Split('\n'))
            {
                var i = raw.IndexOf(": ", StringComparison.Ordinal);
                if (i <= 0) continue;
                var k = raw.Substring(0, i).Trim();
                if (after && (k == "platform" || k == "base" || k == "bridge")) continue;
                if (k == "bridge") after = true;
                d[k] = raw.Substring(i + 2).Trim();
            }
            return d;
        }
        public static string Bytes(double b)
        {
            if (b <= 0 || double.IsNaN(b)) return "-";
            string[] u = { "B", "KB", "MB", "GB", "TB" }; int k = 0;
            while (b >= 1024 && k < u.Length - 1) { b /= 1024; k++; }
            return b.ToString(k >= 3 ? "0.0" : "0", CultureInfo.InvariantCulture) + " " + u[k];
        }
    }
}
