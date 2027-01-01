// Ask My Model Server Panel - the Servers window's words and numbers (1.1.30, the owner's request of 27 Nov 2026:
// "a normal user must understand it"). Everything here is plain code with no window, no network and no SSH, so
// CoreTests.exe tests it:
//   MiniJson     : a small JSON reader (the status and usage replies are nested; a pattern search read the AI's
//                  "error": null as an error, the "BRIDGE admin pages: null" line of 1.1.27 to 1.1.29)
//   Words        : sizes in GB / TB, durations in days and hours, "4 minutes ago", local date and time
//   Health       : what the server said, as values
//   Warnings     : what needs the owner's attention, in plain words with what to click
//   ServerLogs   : the bridge's, the AI engine's and the tunnel's log lines as rows a person can read
//   Usage        : users and what they did (from the usage reply of 2.2.29, or from the log lines on an older server)
//   ServerReport : the one-page health report (HTML)
//   Snapshot     : the last status kept on this PC, so opening the window contacts nothing
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace AskMyModel
{
    // ------------------------------------------------------------------------------------------------ JSON
    public static class MiniJson
    {
        // Dictionary<string, object> / List<object> / string / double / bool / null; null when the text is not JSON
        public static object Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            try { var i = 0; var v = Value(text, ref i, 0); Skip(text, ref i); return i == text.Length ? v : null; }
            catch { return null; }
        }
        // Get(root, "server", "memory", "totalBytes"): null when any step is missing
        public static object Get(object root, params string[] path)
        {
            var cur = root;
            foreach (var k in path)
            {
                var d = cur as Dictionary<string, object>; object next;
                if (d == null || !d.TryGetValue(k, out next)) return null;
                cur = next;
            }
            return cur;
        }
        public static string Str(object root, params string[] path) { var v = Get(root, path); return v == null ? null : v is bool ? ((bool)v ? "true" : "false") : Convert.ToString(v, CultureInfo.InvariantCulture); }
        public static double Num(object root, params string[] path) { var v = Get(root, path); return v is double ? (double)v : double.NaN; }
        public static List<object> List(object root, params string[] path) { return Get(root, path) as List<object> ?? new List<object>(); }

        static void Skip(string s, ref int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }
        // (1.4.7) at most 64 levels deep: a reply nested thousands deep ended the whole panel (a full stack can't be caught)
        static object Value(string s, ref int i, int depth)
        {
            if (depth > 64) throw new FormatException();
            Skip(s, ref i);
            if (i >= s.Length) throw new FormatException();
            var c = s[i];
            if (c == '{')
            {
                var d = new Dictionary<string, object>(StringComparer.Ordinal); i++; Skip(s, ref i);
                if (s[i] == '}') { i++; return d; }
                while (true)
                {
                    Skip(s, ref i); var k = Text(s, ref i); Skip(s, ref i);
                    if (s[i++] != ':') throw new FormatException();
                    d[k] = Value(s, ref i, depth + 1); Skip(s, ref i);
                    if (s[i] == ',') { i++; continue; }
                    if (s[i] == '}') { i++; return d; }
                    throw new FormatException();
                }
            }
            if (c == '[')
            {
                var l = new List<object>(); i++; Skip(s, ref i);
                if (s[i] == ']') { i++; return l; }
                while (true)
                {
                    l.Add(Value(s, ref i, depth + 1)); Skip(s, ref i);
                    if (s[i] == ',') { i++; continue; }
                    if (s[i] == ']') { i++; return l; }
                    throw new FormatException();
                }
            }
            if (c == '"') return Text(s, ref i);
            if (string.CompareOrdinal(s, i, "true", 0, 4) == 0) { i += 4; return true; }
            if (string.CompareOrdinal(s, i, "false", 0, 5) == 0) { i += 5; return false; }
            if (string.CompareOrdinal(s, i, "null", 0, 4) == 0) { i += 4; return null; }
            var st = i;
            while (i < s.Length && (char.IsDigit(s[i]) || "+-.eE".IndexOf(s[i]) >= 0)) i++;
            return double.Parse(s.Substring(st, i - st), NumberStyles.Float, CultureInfo.InvariantCulture);
        }
        static string Text(string s, ref int i)
        {
            if (s[i] != '"') throw new FormatException();
            var sb = new StringBuilder(); i++;
            while (s[i] != '"')
            {
                var c = s[i++];
                if (c != '\\') { sb.Append(c); continue; }
                c = s[i++];
                switch (c)
                {
                    case 'n': sb.Append('\n'); break;
                    case 't': sb.Append('\t'); break;
                    case 'r': sb.Append('\r'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'u': sb.Append((char)int.Parse(s.Substring(i, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture)); i += 4; break;
                    default: sb.Append(c); break;
                }
            }
            i++; return sb.ToString();
        }
    }

    // ------------------------------------------------------------------------------------------------ words
    public static class Words
    {
        // (1.6.0) "1 admin", "2 admins"; and the server's own "2 admin(s), 1 viewer(s)" said like that
        public static string Many(int n, string word) { return n + " " + word + (n == 1 ? "" : "s"); }
        public static string Many(string s) { return Regex.Replace(s ?? "", @"(\d+) (\w+)\(s\)", m => Many(int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), m.Groups[2].Value)); }
        static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
        // 67413606400 -> "62.8 GB", 1901247307776 -> "1.73 TB"; "-" when unknown
        public static string Size(double bytes)
        {
            if (double.IsNaN(bytes) || bytes < 0) return "-";
            const double K = 1024;
            if (bytes >= K * K * K * K) return (bytes / (K * K * K * K)).ToString("0.00", Inv) + " TB";
            if (bytes >= K * K * K) return (bytes / (K * K * K)).ToString("0.0", Inv) + " GB";
            if (bytes >= K * K) return (bytes / (K * K)).ToString("0", Inv) + " MB";
            if (bytes >= K) return (bytes / K).ToString("0", Inv) + " KB";
            return bytes.ToString("0", Inv) + " bytes";
        }
        public static string N(long n, string one) { return n.ToString(Inv) + " " + one + (n == 1 ? "" : "s"); }
        // 2107920 -> "24 days 9 hours"; 11520 -> "3 hours 12 minutes"; 40 -> "under a minute"
        public static string Duration(double seconds)
        {
            if (double.IsNaN(seconds) || seconds < 0 || seconds > 3.15e9) return "-";   // (over 100 years: not a real value)
            var t = TimeSpan.FromSeconds(seconds);
            if (t.TotalDays >= 1) return N((long)t.TotalDays, "day") + (t.Hours > 0 ? " " + N(t.Hours, "hour") : "");
            if (t.TotalHours >= 1) return N((long)t.TotalHours, "hour") + (t.Minutes > 0 ? " " + N(t.Minutes, "minute") : "");
            if (t.TotalMinutes >= 1) return N((long)t.TotalMinutes, "minute");
            return "under a minute";
        }
        public static string Ago(DateTime utc, DateTime nowUtc)
        {
            var t = nowUtc - utc;
            if (t.TotalSeconds < 60) return "just now";
            if (t.TotalMinutes < 60) return N((long)t.TotalMinutes, "minute") + " ago";
            if (t.TotalHours < 24) return N((long)t.TotalHours, "hour") + " ago";
            return N((long)t.TotalDays, "day") + " ago";
        }
        // "26 Nov 21:56" in the PC's own time (the year only when it is not this year)
        public static string Stamp(DateTime utc, TimeZoneInfo tz, DateTime nowUtc, bool seconds = false)
        {
            var l = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz);
            var n = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc), tz);
            return l.ToString((l.Year == n.Year ? "d MMM " : "d MMM yyyy ") + (seconds ? "HH:mm:ss" : "HH:mm"), Inv);
        }
        public static string Seconds(double ms) { return double.IsNaN(ms) ? "-" : (ms / 1000).ToString(ms < 10000 ? "0.0" : "0", Inv) + " seconds"; }
        public static string Percent(double part, double whole) { return whole > 0 && !double.IsNaN(part) ? Math.Round(part / whole * 100).ToString("0", Inv) + "%" : "-"; }
        // "2.2.28-20261126-162518" -> "2.2.28" and "26 Nov 2026" (the day only: the time is in the server's own clock)
        public static string ReleaseVersion(string release) { var m = Regex.Match(release ?? "", @"^(\d+(?:\.\d+){1,3})"); return m.Success ? m.Groups[1].Value : null; }
        public static string ReleaseDay(string release)
        {
            var m = Regex.Match(release ?? "", @"-(\d{4})(\d{2})(\d{2})-\d{6}$"); DateTime d;
            return m.Success && DateTime.TryParseExact(m.Groups[1].Value + m.Groups[2].Value + m.Groups[3].Value, "yyyyMMdd", Inv, DateTimeStyles.None, out d) ? d.ToString("d MMM yyyy", Inv) : null;
        }
        public static string Html(string s) { return (s ?? "").Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;"); }
    }

    // ------------------------------------------------------------------------------------------------ health
    public enum Svc { Unknown, Running, Stopped, Failed, NotSetUp }
    public enum Level { Ok, Notice, Problem }

    public sealed class Health
    {
        public Svc Bridge, Engine, Tunnel;
        // (1.1.31) which address is in use: "fixed" (own domain, never changes), "temporary" (trycloudflare.com,
        // changes when the tunnel restarts), "none"; "" from a server before 2.2.30. The fixed address kept on the
        // server, and whether its tunnel token is set there (the token itself never leaves the server).
        public string Mode = "", FixedAddress = "", FixedPending = "", LegacyTunnel = ""; public bool FixedTokenSet;
        // the address to switch to: a saved one not in use yet, else the one kept
        public string NextFixed { get { return FixedPending.Length > 0 ? FixedPending : FixedAddress; } }
        public bool IsFixed { get { return Mode == "fixed"; } }
        // (1.2.4, kit 2.2.37) "web": the company's own web server answers the address (any DNS such as GoDaddy, the
        // company's certificate), no tunnel at all. WebServer: the one running on the server ("apache2", "nginx"... or
        // "none"); "" from an older server. The address never changes, as with the Cloudflare fixed address.
        public string WebAddress = "", WebServer = "";
        public bool IsWeb { get { return Mode == "web"; } }
        // (1.4.0) the server's system: "windows" (the Windows server kit says so, with the folder it is installed in) or
        // "linux" (every Linux kit, which never says). The panel's actions are the same on both.
        public string Platform = "linux", Base = "", Os = "";
        public bool IsWindows { get { return Platform == "windows"; } }
        // (1.4.2) the server's kind in words: "Linux", or "Windows" with its edition when the server says it
        public string ServerType
        {
            get
            {
                if (!IsWindows) return "Linux";
                var os = Regex.Replace(Os ?? "", @"\s+\d+(\.\d+)+\s*$", "").Trim();
                return os.Length > 0 && os.StartsWith("Windows", StringComparison.OrdinalIgnoreCase) ? os : "Windows";
            }
        }
        // (1.4.0, kit 2.2.42) which visual this server's reports use: "stamped" (Ask My Model (Service): Prepare visual
        // builds the address in) or "address" (Ask My Model 1.25: the address is typed in its Format pane); "" from
        // an older server (then: stamped, as before). Both visuals keep working either way.
        public string VisualMode = "";
        public bool AddressVisual { get { return VisualMode == "address"; } }
        // (1.4.3, kit 2.2.45) which AI plans the questions: "local" or "api" (a cloud AI by API key); "" from an older
        // server (then: the local AI, and it can't be switched until the server update). Never the key: only set or not.
        public string AiEngine = "", AiProvider = "", AiCloudModel = "", AiCloudAddress = "";
        public bool AiKeySet;
        public bool UsesCloudAi { get { return AiEngine == "api"; } }
        // (1.4.4, kit 2.2.46) the saved key's ID (the first 8 characters of its SHA-256: which key, never the key) and
        // the last changes, newest first: when, who, what (key set / key removed / switched / provider), detail
        public string AiKeyId = "";
        public int AiProfiles = -1;   // (2.2.48) cloud AIs saved on the server; -1 = a release without the table
        public List<string[]> AiChanges = new List<string[]>();
        public bool AiRecordsChanges;   // (a 2.2.45 server reports no key ID or changes)
        // (1.4.4, kit 2.2.46) the Node.js the AI service runs on and the approved LTS line the kit names; "" from an older
        // server or a Windows server (there a new install brings the approved line)
        public string NodeVersion = "", NodeApproved = "";
        public bool NodeBehind { get { int a, v; return NodeApproved.Length > 0 && NodeVersion.Length > 1 && int.TryParse(NodeApproved, out a) && int.TryParse(NodeVersion.Substring(1).Split('.')[0], out v) && v < a; } }
        // (review) the change's time, already checked when it was read (a date that doesn't exist is never kept)
        public static DateTime ChangeTime(string[] c) { return DateTime.ParseExact(c[0], "yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal); }
        public bool IsPermanent { get { return IsFixed || IsWeb; } }
        public bool BridgeAnswers, HasBridgeDetails;
        public string BridgeVersion, Model, EngineVersion, Release, PublicUrl, TunnelUrl, KitKey, AiError, Download, ApiProblem;
        // (1.3.0) the two AI settings an admin may change (ai-settings): "" when the server uses its standard value
        public string AiWaitMs = "", AiKeepReady = "", AiQueue = "", AiTogether = "";
        // (1.3.0) the app registration's public ids (no secret), for "Update report knowledge"; "" from an older server
        public string ClientId = "", TenantId = "";
        // (1.3.1) who is signed in to the AI now, with today's counts (counts and times only, never a question)
        public sealed class SignedInPerson { public string Ref = "", Name = "", Account = ""; public DateTime? Since, Until, Last; public int Questions, Answered, NotAnswered, Failed; }
        public readonly List<SignedInPerson> SignedInPeople = new List<SignedInPerson>();
        public bool HasSignedInPeople;
        public string Role = "", Who = "", People = ""; public List<string> KitKeys = new List<string>(); public bool HasKitKeys;
        public bool IsViewer { get { return Role == "viewer"; } }
        // (1.2.3, bridge 2.2.32) what each report the bridge has prepared knows (its measures' formulas, its glossary, its
        // pages' layout), and the embedding model the search uses beside words; empty / null from an older bridge
        public sealed class Knowledge
        {
            public string Report = "", Definition = "", Glossary, Dashboard; public int Measures = -1, WithDax = -1;
            // (1.3.0) the report's search: "ready", "pending" (being made), "failed", "none"; "" from an older server
            public string Search = "";
            public string SearchWords { get { return Search == "ready" ? "Search ready" : Search == "pending" ? "Search being made" : Search == "failed" ? "Search off (words only)" : Search == "none" ? "Search not made yet" : ""; } }
            // full: formulas for (nearly) every measure + glossary + layout; none: no formulas and no glossary
            public Level Level { get { return Measures > 0 && WithDax >= Measures * 0.9 && Glossary != null && Dashboard != null ? Level.Ok : WithDax <= 0 && Glossary == null ? Level.Problem : Level.Notice; } }
            public string Word { get { return Level == Level.Ok ? "Full" : Level == Level.Problem ? "None" : "Partial"; } }
            // (1.3.0) what is missing, in plain words ("formulas for 40 of 54 figures, no page layout"); "" when full
            public string Missing
            {
                get
                {
                    var m = new List<string>();
                    if (Measures > 0 && WithDax < Measures * 0.9) m.Add(WithDax <= 0 ? "no figure formulas" : "formulas for " + WithDax + " of " + Measures + " figures");
                    if (Glossary == null) m.Add("no business glossary");
                    if (Dashboard == null) m.Add("no page layout");
                    return Level == Level.Ok ? "" : string.Join(", ", m);
                }
            }
        }
        public readonly List<Knowledge> Reports = new List<Knowledge>();
        public string EmbedModel; public bool? EmbedInstalled;
        // this panel's approval key is one the server trusts (2.2.31: several admins, several keys)
        public bool Trusts(string fingerprint) { return HasKitKeys ? KitKeys.Any(k => ServerRules.SameFingerprint(k, fingerprint)) : ServerRules.SameFingerprint(KitKey, fingerprint); }
        public int SignedIn = -1, Cores;
        // (1.4.8, kit 2.2.53) today's questions in all (-1: an older server), when the cloud AI last answered and last failed
        // and why, until when the local AI plans instead; the release "Go back" returns to and the last backup
        public int TodayQuestions = -1, TodayAnswered, TodayNotAnswered, TodayFailed, TodayPeople;
        // (1.6.5, kit 2.2.68) the last hour: questions (-1: an older server), their times, how many failed and of what
        public int HourQuestions = -1, HourFailed; public double HourHalfMs = double.NaN, HourMostMs = double.NaN; public string HourKinds = "";
        static string FailWord(string kind)
        {
            return kind == "dax_timeout" ? "Power BI took too long" : kind == "powerbi_unavailable" ? "Power BI didn't answer" : kind == "powerbi_busy" ? "Power BI was too busy" : kind == "sign_in" ? "the sign-in had ended" : kind == "no_access" || kind == "report_access_denied" ? "no right to the report's data"
                : kind == "left_before_the_answer" ? "left before the answer" : kind == "other" ? "another reason" : kind.Replace('_', ' ');
        }
        static string Sec(double ms) { return (ms / 1000).ToString("0.0", CultureInfo.InvariantCulture) + " s"; }
        bool HourKnown { get { return HourQuestions > 0 && !double.IsNaN(HourHalfMs) && !double.IsNaN(HourMostMs); } }
        public string HourShort { get { return !HourKnown ? "No questions" : Sec(HourHalfMs) + ", slow ones " + Sec(HourMostMs); } }
        public string HourSays { get { return !HourKnown ? "Nobody asked in the last hour." : HourQuestions + (HourQuestions == 1 ? " question" : " questions") + " in the last hour. Half were answered within " + Sec(HourHalfMs) + ", 95 of 100 within " + Sec(HourMostMs) + ". " + (HourFailed == 0 ? "None failed." : HourFailed + " failed: " + HourKinds + "."); } }
        public bool HasActivity; public DateTime? CloudOkAt, CloudFailedAt, CloudPausedUntil; public string CloudFailedKind = "";
        public bool HasBackupInfo; public DateTime? LastBackup; public string PreviousRelease = "";
        // the cloud AI's last call failed: the local AI answers instead
        public bool CloudFailing { get { return UsesCloudAi && CloudFailedAt != null && (CloudOkAt == null || CloudFailedAt > CloudOkAt); } }
        public bool? ModelInstalled, AiReachable;
        public double MemTotal = double.NaN, MemAvailable = double.NaN, DiskTotal = double.NaN, DiskFree = double.NaN, Load = double.NaN, UptimeSeconds = double.NaN, BridgeMemory = double.NaN;
        // (1.1.31) what Ask My Model itself uses (server 2.2.30 and newer): per service, its memory now and at most,
        // and its processor time over one second; the disk of the AI models and of its own folders
        public sealed class Use { public double Mem = double.NaN, Peak = double.NaN, CpuMs = double.NaN; }
        public readonly Dictionary<string, Use> Uses = new Dictionary<string, Use>(StringComparer.Ordinal);
        public readonly Dictionary<string, double> AppDisk = new Dictionary<string, double>(StringComparer.Ordinal);
        public double ModelsDisk = double.NaN, ModelInMemory = double.NaN;
        public bool HasAiUse { get { return Uses.Count > 0; } }
        static double Sum(IEnumerable<double> v) { var l = v.Where(x => !double.IsNaN(x)).ToList(); return l.Count == 0 ? double.NaN : l.Sum(); }
        public double AiMemory { get { return Sum(Uses.Values.Select(u => u.Mem)); } }
        public double AiPeak { get { return Sum(Uses.Values.Select(u => u.Peak)); } }
        public double AiCpuMs { get { return Sum(Uses.Values.Select(u => u.CpuMs)); } }
        public double AiDisk { get { return Sum(new[] { ModelsDisk }.Concat(AppDisk.Values)); } }
        public Use Of(string unit) { Use u; return Uses.TryGetValue(unit, out u) ? u : new Use(); }
        // processor use of a number of milliseconds of processor time in one second, as a share of the whole server
        public double CpuShare(double ms) { return double.IsNaN(ms) || Cores <= 0 ? double.NaN : Math.Max(0, Math.Min(1, ms / 1000.0 / Cores)); }

        // "active (enabled)", "inactive (disabled)", "failed (enabled)"; a unit the server does not have is not listed
        public static Svc State(string raw)
        {
            var s = (raw ?? "").Trim();
            if (s.Length == 0 || s == "-") return Svc.NotSetUp;
            if (s.StartsWith("active", StringComparison.Ordinal)) return Svc.Running;
            if (s.StartsWith("failed", StringComparison.Ordinal)) return Svc.Failed;
            if (s.StartsWith("inactive", StringComparison.Ordinal) || s.StartsWith("deactivating", StringComparison.Ordinal)) return Svc.Stopped;
            if (s.StartsWith("activating", StringComparison.Ordinal)) return Svc.Stopped;
            return Svc.Unknown;
        }
        static double Part(string text, string word)
        {
            var m = Regex.Match(text ?? "", @"(\d+)\s+" + word); double d;
            return m.Success && double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out d) ? d : double.NaN;
        }
        // s: askmymodel-admin's "key: value" lines; apiJson: the bridge's /api/admin/status reply (or {"error":"..."} from
        // the panel when the admin pages could not be reached, or null)
        public static Health From(Dictionary<string, string> s, string apiJson)
        {
            Func<string, string> g = k => s != null && s.ContainsKey(k) ? s[k] : "";
            var h = new Health
            {
                Bridge = State(g("service.ask-my-model")), Engine = State(g("service.ollama")),
                Tunnel = State(g("service.ask-my-model-quicktunnel")),
                Model = g("ai.model"), EngineVersion = g("ollama.version"), Release = g("release"), AiWaitMs = g("ai.wait_ms"), AiKeepReady = g("ai.keep_ready"), AiQueue = g("ai.queue"), AiTogether = g("ai.together"), ClientId = g("service.client_id"), TenantId = g("service.tenant_id"),
                PublicUrl = g("public_url"), TunnelUrl = g("tunnel_url"), KitKey = g("kit_key"),
                MemTotal = Part(g("memory"), "total"), MemAvailable = Part(g("memory"), "available"),
                DiskTotal = Part(g("disk.data"), "total"), DiskFree = Part(g("disk.data"), "free"),
            };
            // (a server on its fixed address runs Cloudflare's named tunnel and has the quick tunnel switched off: the
            // tunnel is the one in use. 1.1.30 read only the quick tunnel there: "not running".)
            h.Mode = g("tunnel_mode"); h.FixedAddress = g("fixed_address").TrimEnd('/'); h.FixedTokenSet = g("fixed_token") == "set";
            // (1.2.0) who is asking and as what (the server decides), every approval key it trusts, how many people
            h.Role = g("role"); h.Who = g("who"); h.People = g("people");
            h.KitKeys = g("kit_keys").Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries).Select(x => ServerRules.NormalizeFingerprint(x)).Where(x => x != null).ToList();
            h.HasKitKeys = s != null && s.ContainsKey("kit_keys");
            h.FixedPending = g("fixed_pending").TrimEnd('/'); h.LegacyTunnel = g("legacy_tunnel");
            h.WebAddress = g("web_address").TrimEnd('/'); h.WebServer = g("web_server");
            h.Platform = g("platform") == "windows" ? "windows" : "linux";
            h.Os = Regex.IsMatch(g("os"), @"^[A-Za-z0-9 .()\-]{1,80}$") ? g("os") : "";
            h.VisualMode = g("visual_mode") == "address" ? "address" : g("visual_mode") == "stamped" ? "stamped" : "";
            h.AiEngine = g("ai.engine") == "api" ? "api" : g("ai.engine") == "local" ? "local" : "";
            h.AiProvider = CloudAi.Known(g("ai.provider")) ? g("ai.provider") : "";
            h.AiCloudModel = CloudAi.ModelOk(g("ai.cloud_model")) ? g("ai.cloud_model") : "";
            h.AiCloudAddress = CloudAi.AddressOk(g("ai.cloud_address")) ? g("ai.cloud_address").TrimEnd('/') : "";
            h.AiKeySet = g("ai.key") == "set";
            h.AiKeyId = Regex.IsMatch(g("ai.key_id"), "^[0-9a-f]{8}$") ? g("ai.key_id") : "";
            int np; h.AiProfiles = Regex.IsMatch(g("ai.profiles"), "^[0-9]{1,2}$") && int.TryParse(g("ai.profiles"), NumberStyles.None, CultureInfo.InvariantCulture, out np) ? np : -1;
            h.AiRecordsChanges = s != null && s.ContainsKey("ai.key_id");
            h.NodeVersion = Regex.IsMatch(g("node.version"), @"^v\d{1,3}\.\d{1,4}\.\d{1,4}$") ? g("node.version") : "";
            h.NodeApproved = Regex.IsMatch(g("node.approved"), @"^\d{2,3}$") ? g("node.approved") : "";
            for (var ci = 1; ci <= 3; ci++)
            {
                var parts = g("ai.change" + ci.ToString(CultureInfo.InvariantCulture)).Split(new[] { " | " }, StringSplitOptions.None);
                DateTime when;
                if (parts.Length == 4 && DateTime.TryParseExact(parts[0], "yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out when) && Regex.IsMatch(parts[1], @"^[A-Za-z0-9._@-]{1,40}$")
                    && Regex.IsMatch(parts[2], "^(key set|key removed|switched|provider|profile added|profile changed|profile removed)$") && Regex.IsMatch(parts[3], @"^[A-Za-z0-9._:/@ ()-]{0,120}$"))
                    h.AiChanges.Add(parts);
            }
            DateTime bk; h.HasBackupInfo = s != null && s.ContainsKey("backup.last");
            if (DateTime.TryParseExact(g("backup.last"), "yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out bk)) h.LastBackup = bk;
            h.PreviousRelease = Regex.IsMatch(g("release.previous"), @"^\d+(\.\d+){1,3}(-[0-9A-Za-z.-]{1,60})?$") ? g("release.previous") : "";
            h.Base = Regex.IsMatch(g("base"), @"^[A-Za-z]:\\[A-Za-z0-9_.\\-]+$") ? g("base") : "";
            if (h.Mode.Length > 0)
            {
                // (2.2.30 and newer: the server says which is in use; only its own named tunnel counts as "fixed")
                if (h.Mode == "fixed") h.Tunnel = State(g("service.ask-my-model-namedtunnel"));
            }
            else
            {
                // (an older server: a cloudflared service set up by hand)
                var named = State(g("service.cloudflared"));
                if (h.Tunnel != Svc.Running && named != Svc.NotSetUp) h.Tunnel = named;
            }
            double d;
            if (double.TryParse(g("load").Split(' ')[0], NumberStyles.Float, CultureInfo.InvariantCulture, out d)) h.Load = d;
            if (double.TryParse(g("uptime.seconds"), NumberStyles.Float, CultureInfo.InvariantCulture, out d)) h.UptimeSeconds = d;
            if (double.TryParse(g("cpus"), NumberStyles.None, CultureInfo.InvariantCulture, out d) && d > 0) h.Cores = (int)d;
            Func<string, double> num = v => { double x; return double.TryParse(v ?? "", NumberStyles.None, CultureInfo.InvariantCulture, out x) ? x : double.NaN; };
            if (s != null)
                foreach (var kv in s)
                {
                    if (kv.Key.StartsWith("use.", StringComparison.Ordinal))
                    {
                        var u = new Use();
                        foreach (Match m in Regex.Matches(kv.Value, @"(mem|peak|cpu_ms)=(\S+)"))
                        {
                            var v = num(m.Groups[2].Value);
                            if (m.Groups[1].Value == "mem") u.Mem = v; else if (m.Groups[1].Value == "peak") u.Peak = v; else u.CpuMs = v;
                        }
                        h.Uses[kv.Key.Substring(4)] = u;
                    }
                    else if (kv.Key.StartsWith("disk.app.", StringComparison.Ordinal)) { var v = num(kv.Value); if (!double.IsNaN(v)) h.AppDisk[kv.Key.Substring(9)] = v; }
                }
            h.ModelsDisk = num(g("disk.models"));
            var ping = MiniJson.Parse(g("bridge"));
            h.BridgeAnswers = MiniJson.Str(ping, "ok") == "true";
            h.BridgeVersion = (MiniJson.Str(ping, "version") ?? "").Replace("-service", "");
            var api = MiniJson.Parse(apiJson);
            if (MiniJson.Get(api, "bridge") != null)
            {
                h.HasBridgeDetails = true;
                var n = MiniJson.Num(api, "bridge", "signedIn"); if (!double.IsNaN(n)) h.SignedIn = (int)n;
                // (1.3.1) the people signed in now (server 2.2.41)
                var ppl = MiniJson.Get(api, "bridge", "signedInPeople") as List<object>;
                if (ppl != null)
                {
                    h.HasSignedInPeople = true;
                    Func<object, string, DateTime?> when = (o, k) => { DateTime dt; var v = MiniJson.Str(o, k); return v != null && DateTime.TryParse(v, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out dt) ? dt : (DateTime?)null; };
                    Func<object, string, int> today = (o, k) => { var v = MiniJson.Num(o, "today", k); return double.IsNaN(v) ? 0 : (int)v; };
                    foreach (var o in ppl.Take(200))
                        h.SignedInPeople.Add(new SignedInPerson { Ref = MiniJson.Str(o, "ref") ?? "", Name = MiniJson.Str(o, "name") ?? "", Account = MiniJson.Str(o, "account") ?? "", Since = when(o, "since"), Until = when(o, "until"),
                            Questions = today(o, "questions"), Answered = today(o, "answered"), NotAnswered = today(o, "notAnswered"), Failed = today(o, "failed"),
                            Last = MiniJson.Get(o, "today") == null ? (DateTime?)null : when(MiniJson.Get(o, "today"), "last") });
                }
                Func<object, string, DateTime?> at = (o, k) => { DateTime dt; var v = MiniJson.Str(o, k); return v != null && DateTime.TryParse(v, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out dt) ? dt : (DateTime?)null; };
                var td = MiniJson.Get(api, "today");
                if (td != null)
                {
                    Func<string, int> cnt = k => { var v = MiniJson.Num(td, k); return double.IsNaN(v) ? 0 : (int)v; };
                    h.TodayQuestions = cnt("questions"); h.TodayAnswered = cnt("answered"); h.TodayNotAnswered = cnt("notAnswered"); h.TodayFailed = cnt("failed"); h.TodayPeople = cnt("people");
                }
                if (MiniJson.Get(api, "lastHour") != null)
                {
                    n = MiniJson.Num(api, "lastHour", "questions"); h.HourQuestions = double.IsNaN(n) ? 0 : (int)n; n = MiniJson.Num(api, "lastHour", "failed"); h.HourFailed = double.IsNaN(n) ? 0 : (int)n;
                    h.HourHalfMs = MiniJson.Num(api, "lastHour", "halfWithinMs"); h.HourMostMs = MiniJson.Num(api, "lastHour", "most95WithinMs");
                    var ks = MiniJson.Get(api, "lastHour", "failedKinds") as Dictionary<string, object>;
                    if (ks != null) h.HourKinds = string.Join(", ", ks.Where(k => Regex.IsMatch(k.Key, "^[a-z_]{1,40}$")).Take(6).Select(k => FailWord(k.Key) + (Convert.ToString(k.Value, CultureInfo.InvariantCulture) == "1" ? "" : " (" + Convert.ToString(k.Value, CultureInfo.InvariantCulture) + ")")));
                }
                var act = MiniJson.Get(api, "activity");
                if (act != null)
                {
                    h.HasActivity = true; h.CloudOkAt = at(act, "cloudOkAt"); h.CloudFailedAt = at(act, "cloudFailedAt"); h.CloudPausedUntil = at(act, "cloudPausedUntil");
                    var kind = MiniJson.Str(act, "cloudFailedKind"); h.CloudFailedKind = kind != null && Regex.IsMatch(kind, "^[a-z_]{1,40}$") ? kind : "";
                }
                n = MiniJson.Num(api, "server", "cpus"); if (!double.IsNaN(n) && h.Cores <= 0) h.Cores = (int)n;
                // the AI model(s) the engine holds in memory now (an older server's only measure of the AI's memory)
                var loaded = MiniJson.List(api, "ai", "loaded").Select(x => MiniJson.Num(x, "sizeBytes")).Where(x => !double.IsNaN(x)).ToList();
                h.ModelInMemory = loaded.Count == 0 ? (MiniJson.Get(api, "ai", "loaded") is List<object> ? 0 : double.NaN) : loaded.Sum();
                h.BridgeMemory = MiniJson.Num(api, "bridge", "memory", "rssBytes");
                var r = MiniJson.Get(api, "ai", "reachable"); if (r is bool) h.AiReachable = (bool)r;
                var ci = MiniJson.Get(api, "ai", "configuredModelInstalled"); if (ci is bool) h.ModelInstalled = (bool)ci;
                h.AiError = MiniJson.Str(api, "ai", "error");     // null when the reply says "error": null
                h.EmbedModel = MiniJson.Str(api, "knowledge", "embedModel");
                var ei = MiniJson.Get(api, "knowledge", "embedInstalled"); if (ei is bool) h.EmbedInstalled = (bool)ei;
                foreach (var k in MiniJson.List(api, "knowledge", "reports"))
                {
                    var name = MiniJson.Str(k, "report"); if (string.IsNullOrEmpty(name)) continue;
                    double ms = MiniJson.Num(k, "measures"), wd = MiniJson.Num(k, "withDax");
                    h.Reports.Add(new Knowledge { Report = name, Definition = MiniJson.Str(k, "definition") ?? "", Glossary = MiniJson.Str(k, "glossary"), Dashboard = MiniJson.Str(k, "dashboard"),
                        Measures = double.IsNaN(ms) ? -1 : (int)ms, WithDax = double.IsNaN(wd) ? -1 : (int)wd, Search = MiniJson.Str(k, "search") ?? "" });
                }
                var dl = MiniJson.Get(api, "modelDownload") as Dictionary<string, object>;
                if (dl != null && MiniJson.Str(dl, "status") != null)
                {
                    double done = MiniJson.Num(dl, "completed"), total = MiniJson.Num(dl, "total");
                    h.Download = MiniJson.Str(dl, "model") + ": " + MiniJson.Str(dl, "status") + (total > 0 ? " (" + Words.Percent(done, total) + ")" : "") + (MiniJson.Str(dl, "error") != null ? ", " + MiniJson.Str(dl, "error") : "");
                }
            }
            else h.ApiProblem = MiniJson.Str(api, "error") ?? (string.IsNullOrEmpty(apiJson) ? null : "The bridge's details did not come back.");
            return h;
        }
        // "Idle" / "Light" / "Busy" / "Overloaded" and how full the bar is (0..1): the load against the number of cores
        // Linux: more work waiting than cores. Windows gives the cores busy, never more than there are
        public bool Overloaded { get { return Cores > 0 && (Load > Cores || (IsWindows && Load >= Cores * 0.95)); } }
        public string Processor(out double fill)
        {
            fill = 0;
            if (double.IsNaN(Load)) return "-";
            var cores = Cores > 0 ? Cores : 1;
            var r = Load / cores; fill = Math.Max(0, Math.Min(1, r));
            var word = r < 0.1 ? "Idle" : r < 0.6 ? "Light" : r < 1.0 && !Overloaded ? "High load" : "Overloaded";
            return Cores > 0 ? word + ", " + Cores.ToString(CultureInfo.InvariantCulture) + " cores" : word;
        }
        public static string Name(Svc s) { return s == Svc.Running ? "Running" : s == Svc.Stopped ? "Stopped" : s == Svc.Failed ? "Stopped with an error" : s == Svc.NotSetUp ? "Not set up" : "Unknown"; }
    }

    public sealed class Warning
    {
        public Level Level; public string Text, Fix;
        // (1.4.1) the fix as a button on Home: what it does (a fixed name the window maps to its action) and its label
        public string Do, DoLabel;
        public bool Pc;   // (1.7.0) about this PC, whichever server is shown
        public Warning(Level l, string text, string fix) { Level = l; Text = text; Fix = fix; }
        public Warning With(string doName, string label) { Do = doName; DoLabel = label; return this; }
        // what a viewer may do from a notice (they only look; refreshing and the visual on their own PC are theirs)
        public static bool ViewerMay(string doName) { return doName == "refresh" || doName == "prepare-visual" || doName == "visual-address"; }
    }
    // (1.7.0) which notices are new, for the bell and for a message of Live. The same notice is new once: also when a number in it changes, and also
    // when it goes and comes back within half an hour (a processor that is busy now and then). Each server has its own, this PC's are common to all
    public sealed class Attention
    {
        public const int AgainMinutes = 30;
        sealed class Known { public bool Seen, Told; public DateTime? Gone; }
        readonly Dictionary<string, Known> all = new Dictionary<string, Known>();
        static string Key(string server, Warning w) { return (w.Pc ? "" : server) + "\n" + w.Level + "\n" + Regex.Replace(w.Text, "[0-9]+", "#"); }
        // what is there now; the result: the problems nobody was told of yet
        public List<Warning> Look(string server, List<Warning> now, DateTime utc)
        {
            var keys = new HashSet<string>(now.Select(w => Key(server, w))); foreach (var k in all) if (k.Value.Gone == null && k.Key.StartsWith(server + "\n", StringComparison.Ordinal) && !keys.Contains(k.Key)) k.Value.Gone = utc;
            var news = new List<Warning>();
            foreach (var w in now)
            {
                Known k; var key = Key(server, w); if (!all.TryGetValue(key, out k) || k.Gone != null && (utc - k.Gone.Value).TotalMinutes >= AgainMinutes) all[key] = k = new Known(); k.Gone = null;
                if (!k.Told && w.Level == Level.Problem) news.Add(w); k.Told = true;
            }
            return news;
        }
        public List<Warning> Fresh(string server, List<Warning> now) { return now.Where(w => { Known k; return !all.TryGetValue(Key(server, w), out k) || !k.Seen; }).ToList(); }
        public void Saw(string server, List<Warning> now) { foreach (var w in now) { Known k; if (all.TryGetValue(Key(server, w), out k)) k.Seen = true; } }
        public void Forget(string server) { foreach (var k in all.Keys.Where(x => x.StartsWith(server + "\n", StringComparison.Ordinal)).ToList()) all.Remove(k); }
    }
    public sealed class WarnContext
    {
        public string VisualUrl;          // the address the visual on this PC was last prepared for (null: none)
        public string NewerKit;           // a kit in the remembered folder newer than the server's release (its version)
        public bool ApprovalSet;          // this panel has an approval key
        public string ApprovalFingerprint;
        public DateTime CheckedUtc, NowUtc;
        public bool Viewer;               // (1.2.0) this panel only looks: what to do goes to an admin
    }
    public static class Warnings
    {
        public static List<Warning> For(Health h, WarnContext c)
        {
            var w = new List<Warning>();
            Func<Level, string, string, Warning> add = (l, t, f) => { var x = new Warning(l, t, f); w.Add(x); return x; };
            if (h.Bridge != Svc.Running) add(Level.Problem, "The AI bridge is not running: nobody can ask questions.", "Restart... > bridge, then Logs if it stops again.").With("restart:bridge", "Restart");
            else if (!h.BridgeAnswers) add(Level.Problem, "The AI bridge is running but does not answer.", "Restart... > bridge, then look at Logs.").With("restart:bridge", "Restart");
            if (h.Engine != Svc.Running) add(Level.Problem, "The AI engine (Ollama) is not running: questions that need the AI fail.", "Restart... > AI engine.").With("restart:ollama", "Restart");
            else if (h.AiReachable == false) add(Level.Problem, "The bridge cannot reach the AI engine" + (h.AiError != null ? " (" + h.AiError + ")" : "") + ".", "Restart... > AI engine.").With("restart:ollama", "Restart the AI engine");
            // (1.4.8) questions are still answered then, by the local AI: slower, and nobody saw why
            if (h.CloudFailing) add(Level.Notice, "The cloud AI is failing (" + CloudAi.Short(h.CloudFailedKind) + "): the local AI answers instead.", (CloudAi.Short(h.CloudFailedKind) == CloudAi.Unknown ? "Open the AI settings and select Test: it says why." : CloudAi.Why(h.CloudFailedKind) + ".")).With("cloud-ai", "AI settings...");
            // (its age when the server was read: an old reading says nothing about the backups made since)
            if (h.HasBackupInfo && (h.LastBackup == null || (c.CheckedUtc - h.LastBackup.Value).TotalDays >= 8)) add(Level.Notice, h.LastBackup == null ? "No backup has been made on this server yet." : "The last backup is " + Words.Ago(h.LastBackup.Value, c.CheckedUtc).Replace(" ago", "") + " old.", "Back up now.").With("backup", "Back up now");
            if (h.ModelInstalled == false) add(Level.Problem, "The AI model " + h.Model + " is not downloaded on the server.", "AI model... > download it.").With("models", "AI models...");
            // (1.2.4) on the company's own web server there is no tunnel: its web server is what must run
            if (h.IsWeb)
            {
                if (h.WebServer == "none") add(Level.Problem, "No web server (" + ServerPlatform.WebServers(h) + ") is running on the server: Power BI cannot reach the AI at " + h.WebAddress + ".", "Ask IT to start the web server, or Address... > switch to a Cloudflare address.").With("address", "Address...");
            }
            else if (h.Tunnel == Svc.Stopped || h.Tunnel == Svc.Failed)
                add(Level.Problem, "The internet tunnel is not running: Power BI cannot reach the AI.", h.IsFixed ? "Restart... > Internet tunnel (the fixed address stays the same)." : "Restart... > Internet tunnel. Its address changes: then Address... > Temporary > Use it, and " + ServerPlatform.VisualStep(h) + ".").With("restart:tunnel", "Restart");
            if (string.IsNullOrEmpty(h.PublicUrl)) add(Level.Problem, "The server has no public address yet.", "Address...").With("address", "Address...");
            else if (!h.IsPermanent && !string.IsNullOrEmpty(h.TunnelUrl) && h.TunnelUrl != h.PublicUrl) add(Level.Problem, "The tunnel's address changed: the reports still point to the old one.", "Address... > Temporary > Use it, then " + ServerPlatform.VisualStep(h) + ".").With("address", "Use the new address");
            // (the visual on this PC: only when the address is settled; 1.1.31 chained this to the next check by mistake)
            // (1.2.3) viewers prepare the visual on their own PC too, so they get these, with the fix for themselves
            // (1.4.0) with the address visual nothing is prepared on this PC: the address is typed in the reports' visual
            else if (h.AddressVisual) { }
            else if (c.VisualUrl == null) add(Level.Notice, "No visual has been prepared on this PC for this server yet.", "Prepare visual.").With("prepare-visual", "Prepare visual");
            else if (c.VisualUrl.TrimEnd('/') != h.PublicUrl.TrimEnd('/')) add(Level.Notice, "The visual last prepared on this PC was made for another address.", "Prepare visual and import it into the reports.").With("prepare-visual", "Prepare visual");
            if (h.FixedPending.Length > 0) add(Level.Notice, "A fixed address was saved but is not in use yet (" + h.FixedPending + ").", "Address... > Fixed > Switch to fixed.").With("address", "Address...");
            if (h.LegacyTunnel == "running") add(Level.Notice, "A Cloudflare tunnel set up by hand (cloudflared) also runs on the server.", "Address... > Fixed > Switch to fixed: it replaces it and stops it.").With("address", "Address...");
            if (h.DiskTotal > 0 && !double.IsNaN(h.DiskFree))
            {
                var used = 1 - h.DiskFree / h.DiskTotal;
                if (used >= 0.95) add(Level.Problem, "The data disk is almost full (" + Words.Size(h.DiskFree) + " free).", "Free space on the server's " + ServerPlatform.DataDisk(h) + " disk.");
                else if (used >= 0.85) add(Level.Notice, "The data disk is filling up (" + Words.Size(h.DiskFree) + " free).", "Plan to free space on the server's " + ServerPlatform.DataDisk(h) + " disk.");
            }
            if (h.MemTotal > 0 && !double.IsNaN(h.MemAvailable) && h.MemAvailable / h.MemTotal < 0.10) add(Level.Problem, "The server is low on memory (" + Words.Size(h.MemAvailable) + " available).", "Check what else runs on the server; restart the AI engine if it grew.");
            if (h.Overloaded) add(Level.Notice, "The server's processor is overloaded.", "Check again in a few minutes; look at what else runs on the server.");
            // (1.2.3) the AI's knowledge: a report answered from names alone, and the search without its embedding model
            foreach (var k in h.Reports.Where(x => x.Level == Level.Problem))
                add(Level.Notice, "\"" + k.Report + "\" is answered without its knowledge (measure formulas, word list, page layout): answers can pick the wrong figure.", "Reports > Update report knowledge... (an admin signs in once); or install the latest server update.").With("knowledge", "Update knowledge...");
            // (1.3.0) a report the AI knows only in part because formulas are missing: an admin can update it from here
            foreach (var k in h.Reports.Where(x => x.Level == Level.Notice && x.Missing.Contains("formula")))
                add(Level.Notice, "The AI knows only part of \"" + k.Report + "\" (" + k.Missing + "): it asks back more often.", "Reports > Update report knowledge... (an admin signs in once).").With("knowledge", "Update knowledge...");
            if (h.EmbedInstalled == false)
                add(Level.Notice, "The AI's embedding model (" + (h.EmbedModel ?? "nomic-embed-text") + ") is not on the server: its search uses words only.", "AI model... > Download a model on the server: " + (h.EmbedModel ?? "nomic-embed-text") + ".").With("models", "AI models...");
            if (!c.Viewer)
            {
                // (several approval keys are normal from 2.2.31: one per admin. Before, a second key meant trouble.)
                if (!h.HasKitKeys && !string.IsNullOrEmpty(h.KitKey) && h.KitKey.Contains(" more)"))
                    add(Level.Problem, "The server trusts more than one approval key (" + h.KitKey + ").", "Only one should be trusted: check at the server (" + (h.IsWindows ? ServerPlatform.BaseOf(h) + "\\secure\\kit-signers" : "/etc/ask-my-model/kit-signers") + ") and set the right one with " + ServerPlatform.AccessTool(h, "kit-key") + ".");
                else if ((h.HasKitKeys ? h.KitKeys.Count > 0 : !string.IsNullOrEmpty(h.KitKey)) && c.ApprovalSet && !h.Trusts(c.ApprovalFingerprint))
                    add(Level.Problem, "The server does not trust this panel's approval key.", "Updates and changes approved from this panel will be refused. If you did not change it, check who did (Activity > Change history, and the server's admin-actions.log).").With("approval", "Approval key...");
                // (1.7.2) a new server that trusts no approval key at all said nothing: every update and change was refused, and nobody knew why
                if (c.ApprovalSet && h.HasKitKeys && h.KitKeys.Count == 0) add(Level.Notice, "Your approval key isn't registered on this server.", "Updates and changes from this panel are rejected until it is registered. Security > Approval key > Approval key... > Register.").With("approval", "Register");
                if (!c.ApprovalSet) add(Level.Notice, "No approval password is set up on this PC yet.", "You need it to install updates from here, and it protects risky actions.").With("approval", "Set up").Pc = true;
                if (c.NewerKit != null) add(Level.Notice, "A newer server update (" + c.NewerKit + ") is on this PC.", "Install update...").With("install-update", "Install update");
            }
            if ((c.NowUtc - c.CheckedUtc).TotalHours >= 24) add(Level.Notice, "This was last checked " + Words.Ago(c.CheckedUtc, c.NowUtc) + ".", "Refresh.").With("refresh", "Refresh");
            // (a viewer only looks: what to do goes to an admin, except refreshing)
            if (c.Viewer) foreach (var x in w) if (x.Fix != "Refresh." && !x.Fix.StartsWith("Prepare visual", StringComparison.Ordinal)) { x.Fix = "Contact an admin. (" + x.Fix + ")"; if (!Warning.ViewerMay(x.Do)) x.Do = x.DoLabel = null; }
            return w;
        }
        public static Level Worst(IEnumerable<Warning> w) { return w.Any(x => x.Level == Level.Problem) ? Level.Problem : w.Any() ? Level.Notice : Level.Ok; }

        // the newest server kit among the names, when it is newer than the server's release: Ask-My-Model-ServerKit-<version>
        // .tar.gz for a Linux server, Ask-My-Model-ServerKit-Windows-<version>.tar.gz for a Windows one (never the other's)
        public static string NewerKit(IEnumerable<string> fileNames, string release, bool windows = false)
        {
            Version have; if (!Version.TryParse(Words.ReleaseVersion(release) ?? "", out have)) return null;
            Version best = null;
            foreach (var f in fileNames ?? new string[0])
            {
                var m = Regex.Match(Path.GetFileName(f ?? ""), ServerPlatform.KitName(windows)); Version v;
                if (m.Success && Version.TryParse(m.Groups[1].Value, out v) && (best == null || v > best)) best = v;
            }
            return best != null && best > have ? best.ToString() : null;
        }
    }

    // (1.4.0) what differs between a Linux and a Windows server: the update file's name, the web server, the tool at the
    // server's console. Everything else (the actions, the encrypted connection, approvals) is the same.
    public static class ServerPlatform
    {
        public const string WindowsBase = "C:\\AskMyModel-Server";
        // the kit file name for that kind of server (group 1: the version)
        public static string KitName(bool windows) { return windows ? @"^Ask-My-Model-ServerKit-Windows-(\d+(?:\.\d+){1,3})\.tar\.gz$" : @"^Ask-My-Model-ServerKit-(\d+(?:\.\d+){1,3})\.tar\.gz$"; }
        public static string KitPattern(bool windows) { return windows ? "Ask-My-Model-ServerKit-Windows-*.tar.gz" : "Ask-My-Model-ServerKit-*.tar.gz"; }
        public static bool KitFits(string file, bool windows) { return Regex.IsMatch(Path.GetFileName(file ?? ""), KitName(windows)); }
        // the version in a kit's file name (either kind), or null
        public static string KitVersion(string file)
        {
            var n = Path.GetFileName(file ?? "");
            var m = Regex.Match(n, KitName(true)); if (!m.Success) m = Regex.Match(n, KitName(false));
            return m.Success ? m.Groups[1].Value : null;
        }
        public static string WebServers(Health h) { return h != null && h.IsWindows ? "IIS" : "Apache or Nginx"; }
        // (1.4.1) the disk Ask My Model is on: /data on the Linux server, the drive of its folder on Windows ("D:")
        public static string DataDisk(Health h) { return h != null && h.IsWindows ? BaseOf(h).Substring(0, 2).ToUpperInvariant() : "/data"; }
        // (1.4.1) the folder the kits for this kind of server are in: the remembered Releases folder's Linux or Windows
        // subfolder when it has one (the owner keeps them apart), else the remembered folder itself. A remembered Linux or
        // Windows folder counts as its parent, so a Windows server finds its kits beside a Linux server's.
        public static string KitDir(string saved, bool windows, Func<string, bool> exists)
        {
            if (string.IsNullOrEmpty(saved)) return saved ?? "";
            var root = saved.TrimEnd('\\', '/');
            var leaf = Path.GetFileName(root);
            if (string.Equals(leaf, "Linux", StringComparison.OrdinalIgnoreCase) || string.Equals(leaf, "Windows", StringComparison.OrdinalIgnoreCase))
                root = Path.GetDirectoryName(root) ?? root;
            var sub = Path.Combine(root, windows ? "Windows" : "Linux");
            return exists(sub) ? sub : saved;
        }
        // the folder to remember after a kit was picked: the Releases folder when the kit sat in its Linux or Windows folder
        public static string KitRoot(string kitFile)
        {
            var dir = Path.GetDirectoryName(kitFile ?? "") ?? "";
            var leaf = Path.GetFileName(dir.TrimEnd('\\', '/'));
            return string.Equals(leaf, "Linux", StringComparison.OrdinalIgnoreCase) || string.Equals(leaf, "Windows", StringComparison.OrdinalIgnoreCase) ? (Path.GetDirectoryName(dir) ?? dir) : dir;
        }
        // (1.4.0) what to do in the reports after the public address changed, for the visual in use
        public static string VisualStep(Health h)
        {
            return h != null && h.AddressVisual ? "type the new address in each report's Ask My Model visual (Format > Connection > Server address)"
                : "Prepare visual and import it into the reports";
        }
        public static string BaseOf(Health h) { return h != null && h.Base.Length > 0 ? h.Base : WindowsBase; }
        // the access tool's option as typed at that server ("kit-key", "remove", "key")
        public static string AccessTool(Health h, string option)
        {
            if (h != null && h.IsWindows) return "panel-access.ps1 -" + (option == "kit-key" ? "KitKey" : option == "remove" ? "Remove" : "Key");
            if (h == null) return "panel-access.sh --" + option + " (Linux) or panel-access.ps1 -" + (option == "kit-key" ? "KitKey" : option == "remove" ? "Remove" : "Key") + " (Windows)";
            return "panel-access.sh --" + option;
        }
        // the whole command to trust an approval key file at the server's console
        public static string KitKeyCommand(Health h, string file)
        {
            if (h != null && h.IsWindows)
                return "(PowerShell opened as Administrator, the key file copied to the server's Downloads folder)" + Environment.NewLine
                    + "& \"" + BaseOf(h) + "\\kit\\panel-access.ps1\" -KitKey \"$env:USERPROFILE\\Downloads\\" + file + "\"";
            return "sudo /data/ask-my-model/kit/panel-access.sh --kit-key ~/" + file;
        }
    }

    // ------------------------------------------------------------------------------------------------ logs
    public sealed class LogRow
    {
        public DateTime? TimeUtc; public Level Level; public string What = "", Details = "", User = "", Id = ""; public double Ms = double.NaN;
        public List<string> Raw = new List<string>();
    }
    public static class ServerLogs
    {
        static readonly Regex BridgeLine = new Regex(@"^(\d{4}-\d{2}-\d{2}T[\d:.]+Z) \[([^\]]*)\] (\S+) ?(.*)$");
        static readonly Regex Pair = new Regex(@"(\w+)=(""(?:[^""\\]|\\.)*""|\S+)");
        static readonly Regex Bad = new Regex(@"fail|error|refus|denied|timeout|timed out|unavailable|exited|\b(429|5\d\d)\b", RegexOptions.IgnoreCase);
        static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

        static Dictionary<string, string> Pairs(string rest)
        {
            var d = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (Match m in Pair.Matches(rest ?? ""))
            {
                var v = m.Groups[2].Value;
                if (v.Length >= 2 && v[0] == '"') v = (MiniJson.Parse(v) as string) ?? v.Trim('"');
                d[m.Groups[1].Value] = v;
            }
            return d;
        }
        static string Get(Dictionary<string, string> d, string k) { string v; return d.TryGetValue(k, out v) ? v : null; }
        static double Ms(Dictionary<string, string> d, string k) { double v; return double.TryParse(Get(d, k) ?? "", NumberStyles.Float, Inv, out v) ? v : double.NaN; }
        static string Plain(string code) { var t = (code ?? "").Replace('_', ' ').Replace('-', ' ').Trim(); return t.Length == 0 ? "" : char.ToUpper(t[0], Inv) + t.Substring(1); }

        // why a question failed, in plain words (the bridge's own short codes)
        static readonly Dictionary<string, string> Kinds = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            { "ollama_timeout", "the AI took too long" }, { "ollama_unavailable", "the AI engine did not answer" }, { "invalid_plan", "the AI's plan could not be used" },
            { "name_check_failed", "a name in the question could not be checked in the report" }, { "powerbi_timeout", "Power BI took too long" },
            { "powerbi_forbidden", "Power BI refused: the viewer has no access" }, { "powerbi_unavailable", "Power BI did not answer" },
            { "api_unauthorized", "the cloud AI refused the key" }, { "api_rate_limited", "the cloud AI says too many requests" }, { "api_unavailable", "the cloud AI could not be reached" }, { "api_timeout", "the cloud AI took too long" },
            { "api_model_not_found", "the cloud AI does not have that model" }, { "api_rejected", "the cloud AI refused the request" }, { "api_bad_reply", "the cloud AI's reply could not be used" }, { "api_not_set", "the cloud AI is not set up" },
            { "busy", "too many questions at once" }, { "sign_in", "the viewer was not signed in" },
        };
        // how a question ended, from the mode the bridge logged
        public static string Outcome(string mode, out Level level)
        {
            level = Level.Ok;
            switch (mode ?? "")
            {
                case "error": level = Level.Problem; return "Question failed";
                case "not_found": case "clarify": case "unsupported": level = Level.Notice; return "Question not answered";
                case "general": return "Small talk";
                default: return "Question answered";
            }
        }
        static readonly Dictionary<string, string> NotAnswered = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            { "not_found", "nothing in the report matched" }, { "clarify", "the viewer was asked to say it more exactly" }, { "unsupported", "not a question about the report" },
        };

        // The bridge's own log: one row per question (its lines share an id), one row per sign-in or refusal.
        // Lines the panel has no words for are kept as they are.
        // (1.1.31) who asked a question is logged on its own line ("asked_by") just before the question's own lines
        // start: it goes into the question's row (a "Question asked" row of its own only when no question follows
        // within 3 seconds). Two people asking in the same instant could be swapped; the usage record (2.2.29) is exact.
        public static List<LogRow> Bridge(IEnumerable<string> lines)
        {
            var rows = new List<LogRow>();
            LogRow asked = null;
            Action flushAsked = () => { if (asked != null) { rows.Add(asked); asked = null; } };
            var open = new Dictionary<string, LogRow>(StringComparer.Ordinal);
            var facts = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
            foreach (var raw in lines ?? new string[0])
            {
                var line = Masker.Mask((raw ?? "").TrimEnd());
                if (line.Length == 0) continue;
                var m = BridgeLine.Match(line);
                if (!m.Success) { rows.Add(new LogRow { Level = Bad.IsMatch(line) ? Level.Notice : Level.Ok, What = "Other", Details = line, Raw = { line } }); continue; }
                DateTime t; DateTime? time = DateTime.TryParse(m.Groups[1].Value, Inv, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out t) ? t : (DateTime?)null;
                var id = m.Groups[2].Value; var stage = m.Groups[3].Value; var kv = Pairs(m.Groups[4].Value);
                if (Regex.IsMatch(id, "^[0-9a-f]{6,}$"))
                {
                    LogRow row;
                    if (!open.TryGetValue(id, out row))
                    {
                        row = new LogRow { TimeUtc = time, Id = id, What = "Question (not finished)", Level = Level.Ok }; open[id] = row; facts[id] = new Dictionary<string, string>(StringComparer.Ordinal);
                        if (asked != null && asked.TimeUtc != null && time != null && (time.Value - asked.TimeUtc.Value).TotalSeconds >= -1 && (time.Value - asked.TimeUtc.Value).TotalSeconds <= 3) { row.User = asked.User; row.Raw.AddRange(asked.Raw); asked = null; }
                        else flushAsked();
                        rows.Add(row);
                    }
                    row.Raw.Add(line);
                    var f = facts[id];
                    if (stage == "dax_result" && Get(kv, "rows") != null) f["rows"] = Get(kv, "rows");
                    if (stage == "shortlist") f["ai"] = "1";
                    if (stage == "ai_api_failed" || stage == "ai_api_busy" || stage == "ai_api_not_ready") { string w; f["cloud"] = stage == "ai_api_busy" ? "too many questions at once" : stage == "ai_api_not_ready" ? "not set up" : Kinds.TryGetValue(Get(kv, "kind") ?? "", out w) ? w : "it failed"; }
                    if (stage == "request_completed" || stage == "request_failed")
                    {
                        Level lv; var mode = stage == "request_failed" ? "error" : Get(kv, "mode");
                        row.What = Outcome(mode, out lv); row.Level = lv;
                        var parts = new List<string>();
                        if (lv == Level.Problem) { var kind = Get(kv, "kind") ?? Get(kv, "stage"); string why; parts.Add(kind != null && Kinds.TryGetValue(kind, out why) ? why : Plain(kind ?? "see the lines")); }
                        else if (mode != null && NotAnswered.ContainsKey(mode)) parts.Add(NotAnswered[mode]);
                        var ms = Ms(kv, "totalMs"); if (!double.IsNaN(ms)) { parts.Add(Words.Seconds(ms)); row.Ms = ms; }
                        if (f.ContainsKey("rows") && lv == Level.Ok) parts.Add(f["rows"] + (f["rows"] == "1" ? " row" : " rows"));
                        if (lv != Level.Problem && mode != "general") parts.Add(f.ContainsKey("ai") ? "planned by the AI" : "read by the rules");
                        // (1.4.8) why the cloud AI didn't plan this one (the answer still came: a notice, so "Problems only" shows it)
                        if (f.ContainsKey("cloud")) { parts.Add("the local AI took over (" + f["cloud"] + ")"); if (row.Level == Level.Ok) row.Level = Level.Notice; }
                        row.Details = string.Join(", ", parts);
                        open.Remove(id);
                    }
                    continue;
                }
                var r = new LogRow { TimeUtc = time, Id = id, Raw = { line }, User = Get(kv, "user") ?? "" };
                if (stage == "asked_by") { flushAsked(); r.What = "Question asked"; asked = r; continue; }
                switch (stage)
                {
                    case "signed_in": r.What = "User signed in"; break;
                    case "signed_out": r.What = "User signed out"; r.Details = r.User; break;
                    case "signed_out_all": r.What = "Everyone signed out by the administrator"; r.Details = (Get(kv, "sessions") ?? "?") + " viewer(s)"; r.Level = Level.Notice; break;
                    case "device_code_failed": r.What = "Sign-in could not start"; r.Details = Plain(Get(kv, "error")); r.Level = Level.Problem; break;
                    case "refresh_failed": r.What = "A viewer's sign-in could not be renewed"; r.Details = r.User; r.Level = Level.Notice; break;
                    case "refused": r.What = "Request refused"; r.Details = Plain(Get(kv, "reason") ?? Get(kv, "why") ?? m.Groups[4].Value); r.Level = Level.Notice; break;
                    // (1.4.8) the cloud AI's own lines: why the local AI answered instead
                    case "ai_api_failed": { string why; r.What = "The cloud AI failed: the local AI answered instead"; r.Details = Kinds.TryGetValue(Get(kv, "kind") ?? "", out why) ? why : Plain(Get(kv, "kind")); r.Level = Level.Notice; break; }
                    case "ai_api_not_ready": r.What = "The cloud AI is chosen but not set up: the local AI answers"; r.Details = Plain(Get(kv, "why")); r.Level = Level.Notice; break;
                    case "ai_api_busy": r.What = "The cloud AI was busy: the local AI answered"; r.Level = Level.Notice; break;
                    case "model_pull": r.What = "AI model download asked"; r.Details = Get(kv, "model") ?? ""; break;
                    case "rest_query":
                        { var st = Get(kv, "status") ?? ""; var bad = st.Length > 0 && st != "200"; r.What = bad ? "Power BI refused a query" : "Power BI query"; r.Level = bad ? Level.Problem : Level.Ok; r.Details = (bad ? "status " + st + ", " : "") + Words.Seconds(Ms(kv, "ms")) + (Get(kv, "rows") != null ? ", " + Get(kv, "rows") + " rows" : ""); break; }
                    default:
                        r.What = Plain(stage); r.Details = m.Groups[4].Value; r.Level = Bad.IsMatch(stage + " " + m.Groups[4].Value) ? Level.Notice : Level.Ok; break;
                }
                rows.Add(r);
            }
            flushAsked();
            return rows.OrderBy(x => x.TimeUtc ?? DateTime.MinValue).ToList();
        }

        // The AI engine's and the tunnel's lines as the server's journal prints them:
        //   2026-11-26T15:57:11+0000 host cloudflared[123]: 2026-11-26T15:57:11Z INF Requesting new quick Tunnel...
        static readonly Regex Journal = new Regex(@"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:?\d{2}|Z)?) \S+ ([^:\[]+)(?:\[\d+\])?: (.*)$");
        static readonly Tuple<Regex, string, Level>[] Known =
        {
            Tuple.Create(new Regex(@"quick tunnel provisioning failed with status 429", RegexOptions.IgnoreCase), "Tunnel refused by Cloudflare (too many requests)", Level.Problem),
            Tuple.Create(new Regex(@"quick tunnel provisioning failed|failed to request quick Tunnel", RegexOptions.IgnoreCase), "Tunnel refused by Cloudflare", Level.Problem),
            Tuple.Create(new Regex(@"Requesting new quick Tunnel", RegexOptions.IgnoreCase), "Asking Cloudflare for a tunnel", Level.Ok),
            Tuple.Create(new Regex(@"https://[a-z0-9-]+\.trycloudflare\.com", RegexOptions.IgnoreCase), "Tunnel address given", Level.Ok),
            Tuple.Create(new Regex(@"Registered tunnel connection", RegexOptions.IgnoreCase), "Tunnel connected", Level.Ok),
            Tuple.Create(new Regex(@"Thank you for trying Cloudflare Tunnel", RegexOptions.IgnoreCase), "Tunnel starting", Level.Ok),
            Tuple.Create(new Regex(@"Main process exited|Failed with result", RegexOptions.IgnoreCase), "The service stopped with an error", Level.Problem),
            Tuple.Create(new Regex(@"Scheduled restart job", RegexOptions.IgnoreCase), "The service will start again by itself", Level.Notice),
            Tuple.Create(new Regex(@"^Started ", RegexOptions.IgnoreCase), "Service started", Level.Ok),
            Tuple.Create(new Regex(@"^(Stopped|Stopping) ", RegexOptions.IgnoreCase), "Service stopped", Level.Notice),
        };
        public static List<LogRow> Service(IEnumerable<string> lines)
        {
            var rows = new List<LogRow>();
            foreach (var raw in lines ?? new string[0])
            {
                var line = Masker.Mask((raw ?? "").TrimEnd());
                if (line.Length == 0 || line.StartsWith("-- ", StringComparison.Ordinal)) continue;
                var r = new LogRow { Raw = { line } };
                var m = Journal.Match(line); var msg = line;
                if (m.Success)
                {
                    DateTime t; if (DateTime.TryParse(m.Groups[1].Value, Inv, DateTimeStyles.AdjustToUniversal, out t)) r.TimeUtc = t;
                    msg = m.Groups[3].Value;
                }
                // (the program's own time and level in front of its message)
                var inner = Regex.Match(msg, @"^(?:\d{4}[-/]\d{2}[-/]\d{2}[T ][\d:.]+Z? )?(?:(INF|WRN|ERR|DBG|FTL) )?(.*)$");
                var lvl = inner.Groups[1].Value; var text = inner.Groups[2].Value.Trim();
                // (the AI engine's lines: time=... level=WARN source=... msg="...")
                var om = Regex.Match(msg, @"level=(\w+).*?msg=(""(?:[^""\\]|\\.)*""|\S+)");
                if (om.Success) { lvl = om.Groups[1].Value.ToUpperInvariant(); text = (MiniJson.Parse(om.Groups[2].Value) as string) ?? om.Groups[2].Value; }
                var known = Known.FirstOrDefault(k => k.Item1.IsMatch(text));
                if (known != null) { r.What = known.Item2; r.Level = known.Item3; r.Details = text.Length > 300 ? text.Substring(0, 300) + "..." : text; }
                else
                {
                    r.Level = lvl == "ERR" || lvl == "FTL" || lvl == "ERROR" ? Level.Problem : lvl == "WRN" || lvl == "WARN" ? Level.Notice : Bad.IsMatch(text) ? Level.Notice : Level.Ok;
                    r.What = r.Level == Level.Problem ? "Error" : r.Level == Level.Notice ? "Notice" : "Message";
                    r.Details = text.Length > 300 ? text.Substring(0, 300) + "..." : text;
                }
                rows.Add(r);
            }
            return rows;
        }
        public static IEnumerable<LogRow> Filter(IEnumerable<LogRow> rows, bool problemsOnly, string search)
        {
            var q = (search ?? "").Trim();
            return rows.Where(r => (!problemsOnly || r.Level != Level.Ok)
                && (q.Length == 0 || (r.What + " " + r.Details + " " + r.User).IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0 || r.Raw.Any(x => x.IndexOf(q, StringComparison.OrdinalIgnoreCase) >= 0)));
        }
        public static string LevelName(Level l) { return l == Level.Problem ? "Problem" : l == Level.Notice ? "Notice" : "OK"; }
    }

    // ------------------------------------------------------------------------------------------------ users
    public sealed class UserRow
    {
        public string User = ""; public int SignIns, Questions, Answered, NotAnswered, Failed, Other; public double TotalMs; public DateTime? Last;
        public string Average { get { return Questions > 0 && TotalMs > 0 ? Words.Seconds(TotalMs / Questions) : "-"; } }
    }
    public sealed class UsageDay { public string Date = ""; public int Users, Questions, Answered, NotAnswered, Failed; }
    public static class Usage
    {
        static DateTime? When(string iso) { DateTime t; return DateTime.TryParse(iso ?? "", CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out t) ? t : (DateTime?)null; }
        static int I(object o, string k) { var n = MiniJson.Num(o, k); return double.IsNaN(n) ? 0 : (int)n; }
        static UserRow Row(object u)
        {
            return new UserRow { User = MiniJson.Str(u, "user") ?? "", SignIns = I(u, "signIns"), Questions = I(u, "questions"), Answered = I(u, "answered"), NotAnswered = I(u, "notAnswered"), Failed = I(u, "failed"), Other = I(u, "other"), TotalMs = Math.Max(0, MiniJson.Num(u, "totalMs")), Last = When(MiniJson.Str(u, "last")) };
        }
        // the usage reply of a server on 2.2.29 or newer; null when the reply is not one (an older server)
        public static List<UserRow> FromReply(string json, out List<UsageDay> days)
        {
            days = new List<UsageDay>();
            var root = MiniJson.Parse(json);
            if (!(MiniJson.Get(root, "users") is List<object>)) return null;
            foreach (var d in MiniJson.List(root, "days"))
            {
                var t = MiniJson.Get(d, "totals");
                days.Add(new UsageDay { Date = MiniJson.Str(d, "date") ?? "", Users = MiniJson.List(d, "users").Count, Questions = I(t, "questions"), Answered = I(t, "answered"), NotAnswered = I(t, "notAnswered"), Failed = I(t, "failed") });
            }
            return MiniJson.List(root, "users").Select(Row).Where(r => r.User.Length > 0).OrderByDescending(r => r.Questions).ThenBy(r => r.User, StringComparer.OrdinalIgnoreCase).ToList();
        }
        // an older server: what the last log lines show (sign-ins and questions asked, per user)
        public static List<UserRow> FromLog(IEnumerable<LogRow> rows, out DateTime? since)
        {
            since = null;
            var d = new Dictionary<string, UserRow>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in rows ?? new LogRow[0])
            {
                if (r.TimeUtc != null && (since == null || r.TimeUtc < since)) since = r.TimeUtc;
                var question = r.What == "Question asked" || (r.Id.Length >= 6 && (r.What.StartsWith("Question", StringComparison.Ordinal) || r.What == "Small talk"));
                if (r.User.Length == 0 || (r.What != "User signed in" && !question)) continue;
                UserRow u; if (!d.TryGetValue(r.User, out u)) d[r.User] = u = new UserRow { User = r.User };
                if (r.What == "User signed in") u.SignIns++;
                else
                {
                    u.Questions++;
                    if (r.What == "Question answered") u.Answered++; else if (r.What == "Question not answered") u.NotAnswered++; else if (r.What == "Question failed") u.Failed++; else if (r.What == "Small talk") u.Other++;
                    if (!double.IsNaN(r.Ms)) u.TotalMs += r.Ms;
                }
                if (r.TimeUtc != null && (u.Last == null || r.TimeUtc > u.Last)) u.Last = r.TimeUtc;
            }
            return d.Values.OrderByDescending(r => r.Questions).ThenBy(r => r.User, StringComparer.OrdinalIgnoreCase).ToList();
        }
        public static string Csv(IEnumerable<UserRow> rows, TimeZoneInfo tz)
        {
            var sb = new StringBuilder("User,Sign-ins,Questions,Answered,Not answered,Failed,Other,Average answer,Last active\r\n");
            foreach (var r in rows)
                sb.Append(Cell(r.User)).Append(',').Append(r.SignIns).Append(',').Append(r.Questions).Append(',').Append(r.Answered).Append(',').Append(r.NotAnswered).Append(',').Append(r.Failed).Append(',').Append(r.Other).Append(',')
                  .Append(Cell(r.Average)).Append(',').Append(Cell(r.Last == null ? "" : TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(r.Last.Value, DateTimeKind.Utc), tz).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture))).Append("\r\n");
            return sb.ToString();
        }
        // (a value starting with = + - @ would be run as a formula by a spreadsheet)
        public static string Cell(string s)
        {
            s = s ?? "";
            if (s.Length > 0 && s != "-" && "=+-@\t\r".IndexOf(s[0]) >= 0) s = "'" + s;
            return "\"" + s.Replace("\"", "\"\"").Replace("\r", " ").Replace("\n", " ") + "\"";
        }
    }

    // ------------------------------------------------------------------------------------------------ report
    // (1.1.31, the owner's manager asked: "how much RAM and disk is the AI using?") The whole server and Ask My Model's
    // own share side by side, in words: for the window's card, the report and a text to paste in a chat.
    public static class AiUse
    {
        public sealed class Line { public string Label, Value; public double Fill = double.NaN; public Line(string l, string v, double f = double.NaN) { Label = l; Value = v; Fill = f; } }
        static string Pct(double part, double whole) { return part > 0 && whole > 0 && part / whole < 0.005 ? "under 1%" : Words.Percent(part, whole); }
        static string Cpu(Health h, double ms) { var s = h.CpuShare(ms); return double.IsNaN(s) ? "-" : (s < 0.005 && ms > 0 ? "under 1%" : Math.Round(s * 100).ToString("0", CultureInfo.InvariantCulture) + "%"); }
        // Ask My Model's own lines (null when the server is older than 2.2.30 and gives no such numbers)
        public static List<Line> Own(Health h)
        {
            if (!h.HasAiUse)
            {
                if (double.IsNaN(h.ModelInMemory) && double.IsNaN(h.BridgeMemory)) return null;
                var o = new List<Line>();
                if (!double.IsNaN(h.ModelInMemory)) o.Add(new Line("AI model in memory", Words.Size(h.ModelInMemory)));
                if (!double.IsNaN(h.BridgeMemory)) o.Add(new Line("AI bridge memory", Words.Size(h.BridgeMemory)));
                return o;
            }
            var l = new List<Line>();
            double mem = h.AiMemory, disk = h.AiDisk, cpu = h.AiCpuMs;
            l.Add(new Line("Memory", Words.Size(mem) + " (" + Pct(mem, h.MemTotal) + " of the server)", h.MemTotal > 0 ? mem / h.MemTotal : double.NaN));
            l.Add(new Line("  AI engine (model loaded)", Words.Size(h.Of("ollama").Mem)));
            l.Add(new Line("  AI bridge", Words.Size(h.Of("ask-my-model").Mem)));
            var tun = Sum(h.Of("ask-my-model-quicktunnel").Mem, h.Of("ask-my-model-namedtunnel").Mem, h.Of("cloudflared").Mem);
            if (!double.IsNaN(tun)) l.Add(new Line("  Internet tunnel", Words.Size(tun)));
            // (each part's own highest, added: they may not have been at their highest at the same moment)
            if (!double.IsNaN(h.AiPeak)) l.Add(new Line("  Peak since the last start", Words.Size(h.AiPeak)));
            l.Add(new Line("Processor (last second)", Cpu(h, cpu) + " of the server", h.CpuShare(cpu)));
            l.Add(new Line("Disk", Words.Size(disk) + " (" + Pct(disk, h.DiskTotal) + " of " + ServerPlatform.DataDisk(h) + ")", h.DiskTotal > 0 ? disk / h.DiskTotal : double.NaN));
            l.Add(new Line("  AI models", Words.Size(h.ModelsDisk)));
            double v;
            var app = Sum(h.AppDisk.TryGetValue("releases", out v) ? v : double.NaN, h.AppDisk.TryGetValue("state", out v) ? v : double.NaN, h.AppDisk.TryGetValue("models", out v) ? v : double.NaN);
            if (!double.IsNaN(app)) l.Add(new Line("  Program and settings", Words.Size(app)));
            if (h.AppDisk.TryGetValue("logs", out v)) l.Add(new Line("  Logs and usage history", Words.Size(v)));
            if (h.AppDisk.TryGetValue("backups", out v)) l.Add(new Line("  Backups", Words.Size(v)));
            return l;
        }
        static double Sum(params double[] v) { var l = v.Where(x => !double.IsNaN(x)).ToList(); return l.Count == 0 ? double.NaN : l.Sum(); }
        // the whole server's lines
        public static List<Line> Server(Health h)
        {
            double used = h.MemTotal - h.MemAvailable, fill;
            var cpu = h.Processor(out fill);
            return new List<Line>
            {
                new Line("Memory", Words.Size(used) + " used of " + Words.Size(h.MemTotal) + " (" + Pct(used, h.MemTotal) + ")", h.MemTotal > 0 ? used / h.MemTotal : double.NaN),
                new Line("Processor", cpu, fill),
                new Line("Data disk (" + ServerPlatform.DataDisk(h) + ")", Words.Size(h.DiskTotal - h.DiskFree) + " used of " + Words.Size(h.DiskTotal) + ", " + Words.Size(h.DiskFree) + " free", h.DiskTotal > 0 ? 1 - h.DiskFree / h.DiskTotal : double.NaN),
                new Line("Running for", Words.Duration(h.UptimeSeconds)),
            };
        }
        // plain text for a chat or an e-mail
        public static string Text(string server, Health h, DateTime checkedUtc, TimeZoneInfo tz, DateTime nowUtc)
        {
            var sb = new StringBuilder();
            sb.Append("Ask My Model on ").Append(server).Append(", checked ").Append(Words.Stamp(checkedUtc, tz, nowUtc)).Append("\r\n\r\nServer resources:\r\n");
            foreach (var x in Server(h)) sb.Append("- ").Append(x.Label).Append(": ").Append(x.Value).Append("\r\n");
            var own = Own(h);
            sb.Append("\r\nAsk My Model resources (AI engine with model, AI service, internet link):\r\n");
            if (own == null) sb.Append("- not available from this server's release\r\n");
            else foreach (var x in own) sb.Append(x.Label.StartsWith("  ", StringComparison.Ordinal) ? "    - " + x.Label.Trim() : "- " + x.Label).Append(": ").Append(x.Value).Append("\r\n");
            return sb.ToString();
        }
    }

    public static class ServerReport
    {
        public static string Html(string name, string host, Health h, IList<Warning> warnings, IEnumerable<LogRow> problems, IEnumerable<HistoryEntry> actions, DateTime checkedUtc, DateTime nowUtc, TimeZoneInfo tz)
        {
            Func<string, string> e = Words.Html;
            var sb = new StringBuilder();
            sb.Append("<!doctype html><html><head><meta charset=\"utf-8\"><title>Ask My Model server health - ").Append(e(name)).Append("</title><style>")
              .Append("body{font-family:Segoe UI,Arial,sans-serif;font-size:13px;color:#222;max-width:820px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px}")
              .Append("table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:5px 8px;border-bottom:1px solid #ddd;vertical-align:top}th{color:#555;font-weight:600}")
              .Append(".ok{color:#107c10}.notice{color:#9d5d00}.problem{color:#c42b1c}.muted{color:#666}</style></head><body>");
            var worst = Warnings.Worst(warnings);
            sb.Append("<h1>Ask My Model server health: ").Append(e(name)).Append("</h1><p class=\"muted\">").Append(e(host)).Append(" &middot; checked ").Append(e(Words.Stamp(checkedUtc, tz, nowUtc)))
              .Append(" &middot; report made ").Append(e(Words.Stamp(nowUtc, tz, nowUtc))).Append("</p>");
            sb.Append("<p class=\"").Append(worst == Level.Problem ? "problem" : worst == Level.Notice ? "notice" : "ok").Append("\"><b>")
              .Append(worst == Level.Problem ? "Needs attention" : worst == Level.Notice ? "Operational, with recommendations" : "Healthy").Append("</b></p>");
            sb.Append("<h2>Services</h2><table>");
            Action<string, string> row = (a, b) => sb.Append("<tr><th style=\"width:220px\">").Append(e(a)).Append("</th><td>").Append(e(b)).Append("</td></tr>");
            row("AI service", Health.Name(h.Bridge) + (h.BridgeVersion.Length > 0 ? ", version " + h.BridgeVersion : "") + (h.Bridge == Svc.Running && !h.BridgeAnswers ? " (not answering)" : ""));
            row("AI engine (Ollama)", Health.Name(h.Engine) + (string.IsNullOrEmpty(h.EngineVersion) ? "" : ", version " + h.EngineVersion) + (string.IsNullOrEmpty(h.Model) ? "" : ", model " + h.Model));
            row(h.IsWeb ? "Connection" : "Internet link", h.IsWeb ? "Your own web server" : Health.Name(h.Tunnel));
            if (h.SignedIn >= 0) row("Signed-in users", h.SignedIn.ToString(CultureInfo.InvariantCulture));
            row("Release", (Words.ReleaseVersion(h.Release) ?? "-") + (Words.ReleaseDay(h.Release) != null ? ", installed " + Words.ReleaseDay(h.Release) : ""));
            row("Public address", string.IsNullOrEmpty(h.PublicUrl) ? "none" : h.PublicUrl);
            sb.Append("</table><h2>Server resources</h2><table>");
            foreach (var x in AiUse.Server(h)) row(x.Label, x.Value);
            sb.Append("</table><h2>Ask My Model resources</h2><table>");
            var own = AiUse.Own(h);
            if (own == null) row("Not available", "this server's release gives no such numbers (2.2.30 and newer do)");
            else foreach (var x in own) row(x.Label.Trim().Length < x.Label.Length ? " " + x.Label.Trim() : x.Label, x.Value);
            sb.Append("</table><h2>Needs attention</h2>");
            if (warnings.Count == 0) sb.Append("<p class=\"ok\">Nothing.</p>");
            else
            {
                sb.Append("<table>");
                foreach (var w in warnings) sb.Append("<tr><td class=\"").Append(w.Level == Level.Problem ? "problem" : "notice").Append("\" style=\"width:70px\">").Append(ServerLogs.LevelName(w.Level)).Append("</td><td>").Append(e(w.Text)).Append("<br><span class=\"muted\">").Append(e(w.Fix)).Append("</span></td></tr>");
                sb.Append("</table>");
            }
            var pr = (problems ?? new LogRow[0]).ToList();
            if (pr.Count > 0)
            {
                sb.Append("<h2>Latest problems in the logs</h2><table><tr><th style=\"width:110px\">Time</th><th style=\"width:190px\">What happened</th><th>Details</th></tr>");
                foreach (var r in pr) sb.Append("<tr><td>").Append(e(r.TimeUtc == null ? "" : Words.Stamp(r.TimeUtc.Value, tz, nowUtc))).Append("</td><td>").Append(e(r.What)).Append("</td><td>").Append(e(r.Details)).Append("</td></tr>");
                sb.Append("</table>");
            }
            var ac = (actions ?? new HistoryEntry[0]).ToList();
            if (ac.Count > 0)
            {
                sb.Append("<h2>Latest actions from the Server Panel</h2><table><tr><th style=\"width:110px\">Time</th><th style=\"width:130px\">By</th><th style=\"width:170px\">Action</th><th>Result</th></tr>");
                foreach (var a in ac) sb.Append("<tr><td>").Append(e(Words.Stamp(a.TimeUtc, tz, nowUtc))).Append("</td><td>").Append(e(a.WindowsUser)).Append("</td><td>").Append(e(a.Action + (a.Given.Length > 0 ? " " + a.Given : ""))).Append("</td><td>").Append(e((a.Ok ? "Done" : "Failed") + (a.Note.Length > 0 ? ": " + a.Note : ""))).Append("</td></tr>");
                sb.Append("</table>");
            }
            sb.Append("<p class=\"muted\" style=\"margin-top:24px\">Made by the Ask My Model Server Panel. No keys, no questions and no report data are in this page.</p></body></html>");
            return sb.ToString();
        }
    }

    // ------------------------------------------------------------------------------------------------ snapshot
    // The last status of a server, kept on this PC: opening the window shows it without contacting anything.
    public sealed class Snapshot
    {
        public DateTime CheckedUtc; public bool Reached; public string Problem = "", StatusText = "", Api = "";
        static string B(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s ?? "")); }
        static string U(string s) { try { return Encoding.UTF8.GetString(Convert.FromBase64String(s ?? "")); } catch { return ""; } }
        public string Serialize()
        {
            return "checked=" + CheckedUtc.ToString("o", CultureInfo.InvariantCulture) + "\nreached=" + (Reached ? "1" : "0") + "\nproblem=" + B(Problem) + "\nstatus=" + B(StatusText) + "\napi=" + B(Api) + "\n";
        }
        public static Snapshot Parse(string text)
        {
            var s = new Snapshot(); var seen = false;
            foreach (var line in (text ?? "").Replace("\r", "").Split('\n'))
            {
                var i = line.IndexOf('='); if (i <= 0) continue;
                var k = line.Substring(0, i); var v = line.Substring(i + 1);
                DateTime t;
                if (k == "checked" && DateTime.TryParse(v, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out t)) { s.CheckedUtc = t.ToUniversalTime(); seen = true; }
                else if (k == "reached") s.Reached = v == "1";
                else if (k == "problem") s.Problem = U(v);
                else if (k == "status") s.StatusText = U(v);
                else if (k == "api") s.Api = U(v);
            }
            return seen ? s : null;
        }
        public Health Health() { return AskMyModel.Health.From(ServerStatus.Parse(StatusText), Api); }
        // a file name for a server's name (letters and digits only; two names never share one)
        public static string FileName(string serverName)
        {
            var safe = new string((serverName ?? "").Where(char.IsLetterOrDigit).Take(24).ToArray());
            using (var sha = System.Security.Cryptography.SHA256.Create())
                return "status-" + safe + "-" + string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(serverName ?? "")).Take(4).Select(b => b.ToString("x2", CultureInfo.InvariantCulture))) + ".txt";
        }
    }
    // (1.2.5) the AI models on a server against the model library (askmymodel-admin models, kit 2.2.38): what each is for,
    // whether it is approved at its tested version, and the approved ones not downloaded. Only words the server sent.
    public class AiModel
    {
        public string Name, Use = "-", Approval = "not-approved", Role = "-", Licence = "", Tested = "";
        public long SizeBytes;
        public bool Installed;
        public bool InUse { get { return Use == "in-use"; } }
        public bool IsSearch { get { return Use == "search"; } }
        public bool IsPrevious { get { return Use == "previous"; } }
        public bool Approved { get { return Approval == "approved"; } }
        // what the admin may do with it (the server checks all of it again)
        public bool CanSwitchTo { get { return Installed && Approved && Role == "chat" && !InUse; } }
        public bool CanRemove { get { return Installed && !InUse && !IsSearch; } }
        public bool CanDownload { get { return !Installed; } }
        public string StatusText
        {
            get
            {
                if (!Installed) return "Approved, not downloaded";
                var use = InUse ? "Active model" : IsSearch ? "Search model (required)" : IsPrevious ? "Switch-back model" : "Not in use";
                return use;
            }
        }
        public string ApprovalText { get { return !Installed ? "Approved" : Approved ? "Approved" : Approval == "other-version" ? "Unsupported version" : "Not approved"; } }
    }
    public class AiModels
    {
        public List<AiModel> Items = new List<AiModel>();
        public string ChatModel = "", SearchModel = "", PreviousModel = "", EngineTested = "", Library = "", Ollama = "";
        public AiModel Previous { get { return Items.FirstOrDefault(m => m.Installed && !string.IsNullOrEmpty(PreviousModel) && m.Name == PreviousModel); } }
        public static AiModels Parse(string text)
        {
            var r = new AiModels();
            foreach (var raw in (text ?? "").Replace("\r", "").Split('\n'))
            {
                var line = raw.TrimEnd();
                int c = line.IndexOf(": ", StringComparison.Ordinal); if (c <= 0) continue;
                var key = line.Substring(0, c); var val = line.Substring(c + 2);
                var f = val.Split('\t');
                long size;
                if (key == "model" && f.Length >= 5 && ServerRules.ModelRe.IsMatch(f[0]))
                    r.Items.Add(new AiModel { Name = f[0], SizeBytes = long.TryParse(f[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out size) ? size : 0, Use = f[3], Approval = f[4],
                        Role = f.Length > 5 ? f[5] : "-", Licence = f.Length > 6 ? f[6] : "", Tested = f.Length > 7 ? f[7] : "", Installed = true });
                else if (key == "available" && f.Length >= 3 && ServerRules.ModelRe.IsMatch(f[0]))
                    r.Items.Add(new AiModel { Name = f[0], SizeBytes = long.TryParse(f[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out size) ? size : 0, Role = f[2], Approval = "approved",
                        Licence = f.Length > 3 ? f[3] : "", Tested = f.Length > 4 ? f[4] : "", Installed = false });
                else if (key == "chat_model") r.ChatModel = val.Trim();
                else if (key == "search_model") r.SearchModel = val.Trim();
                else if (key == "previous_model") r.PreviousModel = val.Trim();
                else if (key == "engine_tested") r.EngineTested = val.Trim();
                else if (key == "library") r.Library = val.Trim();
                else if (key == "ollama") r.Ollama = val.Trim();
            }
            return r;
        }
    }

    // (1.3.0) The server's output made readable for a person: see Msg (ServerUi.cs), which shows it.
    // The words a person reads instead of the server's own (the AI service, the AI engine, the internet link).
    public static class Wording
    {
        static readonly KeyValuePair<Regex, string>[] Map = {
            // the panel's own two-word names first, so they don't double up ("AI AI service", "internet internet link")
            new KeyValuePair<Regex, string>(new Regex(@"\s{0,8}\(Ollama\)"), ""),
            new KeyValuePair<Regex, string>(new Regex(@"\bAI bridge\b", RegexOptions.IgnoreCase), "AI service"),
            new KeyValuePair<Regex, string>(new Regex(@"\bOllama\s+(?=\d)"), "AI engine "),
            new KeyValuePair<Regex, string>(new Regex(@"\binternet tunnel\b", RegexOptions.IgnoreCase), "internet link"),
            new KeyValuePair<Regex, string>(new Regex(@"\bthe bridge\b", RegexOptions.IgnoreCase), "the AI service"),
            new KeyValuePair<Regex, string>(new Regex(@"\bbridge\b", RegexOptions.IgnoreCase), "AI service"),
            new KeyValuePair<Regex, string>(new Regex(@"\bOllama\b"), "the AI engine"),
            new KeyValuePair<Regex, string>(new Regex(@"\bquick tunnel\b|\bnamed tunnel\b|\bcloudflared\b", RegexOptions.IgnoreCase), "internet link"),
            new KeyValuePair<Regex, string>(new Regex(@"\btunnel\b", RegexOptions.IgnoreCase), "internet link"),
            new KeyValuePair<Regex, string>(new Regex(@"\b(systemctl|journalctl)\b[^.;]*"), "the server's service log"),
            new KeyValuePair<Regex, string>(new Regex(@"\bASKMYMODEL_[A-Z_]+\b"), "a server setting"),
            new KeyValuePair<Regex, string>(new Regex(@"\.env\b"), "the server's settings"),
            new KeyValuePair<Regex, string>(new Regex(@"\bsha256\b(?!:)", RegexOptions.IgnoreCase), "checksum"),   // ("SHA256:..." is a key's fingerprint: two people compare it, letter by letter)
        };
        // capital: a sentence or a title (first letter upper case); a value such as an address or a model name keeps its own case
        public static string Plain(string text, bool capital = true)
        {
            var t = text ?? "";
            if (t.Length == 0) return t;
            var lead = t.Length - t.TrimStart().Length;
            var first = lead < t.Length && char.IsUpper(t[lead]);
            foreach (var kv in Map) t = kv.Key.Replace(t, kv.Value);
            t = Regex.Replace(t, @"\bthe the\b", "the", RegexOptions.IgnoreCase);
            if (t.Length == 0) return t;
            // (1.4.1) the first letter after any leading spaces (an indented row such as "  Internet link")
            lead = t.Length - t.TrimStart().Length;
            if (lead >= t.Length) return t;
            return capital || first ? t.Substring(0, lead) + char.ToUpperInvariant(t[lead]) + t.Substring(lead + 1) : t;
        }
    }

    // (1.3.0) the AI settings in words, and the values the server accepts (askmymodel-admin ai-settings)
    // (1.4.3, kit 2.2.45) the cloud AI by API key: the providers, the same checks the server makes (askmymodel-admin
    // ai-provider / ai-key), and the test result in plain words. The key is only ever checked here, never kept.
    public static class CloudAi
    {
        public sealed class Provider { public string Id, Label, Example; public bool NeedsAddress; }
        // (example model names as each provider's own documentation shows them, 21 Dec 2026; Groq: a production model
        // open to every account: llama-3.3-70b-versatile is "Contact Sales" there now)
        public static readonly Provider[] All =
        {
            new Provider { Id = "groq", Label = "Groq", Example = "openai/gpt-oss-20b" },
            new Provider { Id = "gemini", Label = "Google Gemini", Example = "gemini-3.8-flash" },
            new Provider { Id = "grok", Label = "xAI Grok", Example = "grok-4.7" },
            new Provider { Id = "openai-compatible", Label = "Other (OpenAI-compatible)", Example = "the provider's model name", NeedsAddress = true },
        };
        public static bool Known(string id) { return All.Any(p => p.Id == id); }
        public static Provider Of(string id) { return All.FirstOrDefault(p => p.Id == id) ?? All[0]; }
        public static string Label(string id) { return Known(id) ? Of(id).Label : "a cloud AI"; }
        static readonly Regex Model = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$", RegexOptions.CultureInvariant);
        static readonly Regex Key = new Regex(@"^[A-Za-z0-9._~+/=:-]{8,300}$", RegexOptions.CultureInvariant);
        static readonly Regex Address = new Regex(@"^https://[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+(:[0-9]{2,5})?(/[A-Za-z0-9._-]+)*/?$", RegexOptions.CultureInvariant);
        public static bool ModelOk(string m) { return Model.IsMatch(m ?? ""); }
        public static bool KeyOk(string k) { return Key.IsMatch(k ?? ""); }
        public static bool AddressOk(string a) { return Address.IsMatch(a ?? ""); }
        // (1.4.6) the table of saved cloud AIs: one in use at a time; the server keeps the keys, the panel sees their IDs
        public sealed class Saved { public string Id, Name, Provider, Model, Address, KeyId, When, By; public bool InUse; }
        static readonly Regex SavedName = new Regex(@"^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,39}$", RegexOptions.CultureInvariant);
        public static bool NameOk(string n) { return SavedName.IsMatch(n ?? ""); }
        // askmymodel-admin ai-profiles -> the rows (only lines of the exact shape; anything else is left out)
        public static List<Saved> ParseSaved(string output)
        {
            var list = new List<Saved>();
            foreach (var raw in (output ?? "").Split('\n'))
            {
                var line = raw.TrimEnd('\r'); if (!line.StartsWith("profile: ", StringComparison.Ordinal)) continue;
                var c = line.Substring(9).Split('\t'); if (c.Length != 9) continue;
                if (!Regex.IsMatch(c[0], "^p[0-9a-f]{6}$") || !NameOk(c[1]) || !Known(c[2]) || !ModelOk(c[3]) || !(c[4] == "-" || AddressOk(c[4]))
                    || !Regex.IsMatch(c[5], "^[0-9a-f]{8}$") || (c[6] != "0" && c[6] != "1")) continue;
                list.Add(new Saved { Id = c[0], Name = c[1], Provider = c[2], Model = c[3], Address = c[4] == "-" ? "" : c[4], KeyId = c[5], InUse = c[6] == "1",
                    When = Regex.IsMatch(c[7], "^[0-9T:Z-]{20}$") ? c[7] : "", By = Regex.IsMatch(c[8], "^[A-Za-z0-9._@-]{1,40}$") ? c[8] : "" });
            }
            if (list.Count(x => x.InUse) > 1) foreach (var x in list) x.InUse = false;   // never two shown in use
            return list;
        }
        // (review) the engine the server says it uses, from the same answer as the table: "api", "local" or "" (unknown)
        public static string ParseEngine(string output)
        {
            var m = Regex.Match(output ?? "", "^engine: (api|local)\\r?$", RegexOptions.Multiline);
            return m.Success ? m.Groups[1].Value : "";
        }
        // the add / edit window's check: null = fine. keyKept: editing, the key may stay (same AI and address)
        public static string SavedProblem(string name, string provider, string model, string address, string key, bool keyKept, IEnumerable<Saved> others)
        {
            if (!NameOk((name ?? "").Trim())) return "Give it a name: letters, digits, spaces and . _ ( ) - (at most 40).";
            if ((others ?? Enumerable.Empty<Saved>()).Any(x => string.Equals(x.Name, name.Trim(), StringComparison.Ordinal))) return "Another saved cloud AI already has this name.";
            return Problem(provider, model, address, key, keyKept);
        }
        // what the server reads on standard input (the key only there, never a word): name, AI, model, address, key
        public static string SavedInput(string name, string provider, string model, string address, string key)
        {
            return (name ?? "").Trim() + "\n" + provider + "\n" + (model ?? "").Trim() + "\n" + (address ?? "").Trim().TrimEnd('/') + "\n" + (key ?? "").Trim() + "\n";
        }
        // the provider's own address counts as no address (as on the server: the key stays for the same AI)
        public static bool SameTarget(string p1, string a1, string p2, string a2)
        {
            Func<string, string, string> t = (p, a) =>
            {
                var h = (a ?? "").Trim().TrimEnd('/'); h = h.StartsWith("https://", StringComparison.Ordinal) ? h.Substring(8).Split('/')[0].ToLowerInvariant() : "";
                if (h.EndsWith(":443", StringComparison.Ordinal)) h = h.Substring(0, h.Length - 4);
                var own = p == "groq" ? "api.groq.com" : p == "gemini" ? "generativelanguage.googleapis.com" : p == "grok" ? "api.grok.com" : null;
                return p + "|" + (h.Length == 0 || h == own ? "default" : h);
            };
            return t(p1, a1) == t(p2, a2);
        }
        // the AI in use, in words
        public static string InUse(Health h)
        {
            if (h == null || !h.UsesCloudAi) return "Local AI (on this server)";
            return "Cloud AI: " + Label(h.AiProvider) + (h.AiCloudModel.Length > 0 ? ", " + h.AiCloudModel : "");
        }
        // one change in words: "Key 3f9a12bc saved (replaced 77e0c4d1)", "Key 3f9a12bc removed", "Switched to the cloud AI (groq
        // openai/gpt-oss-20b)", "Switched to the local AI", "Cloud AI set: groq openai/gpt-oss-20b"
        public static string ChangeWords(string what, string detail)
        {
            var d = detail ?? "";
            if (what == "key set") { var m = Regex.Match(d, "^id ([0-9a-f]{8})(?: replaced ([0-9a-f]{8}))?$"); return m.Success ? "Key " + m.Groups[1].Value + " saved" + (m.Groups[2].Success ? " (the old key " + m.Groups[2].Value + " was removed)" : "") : "Key saved"; }
            if (what == "key removed") { var m = Regex.Match(d, "^id ([0-9a-f]{8})$"); return m.Success ? "Key " + m.Groups[1].Value + " removed" : "Key removed"; }
            if (what == "switched") return d.StartsWith("cloud", StringComparison.Ordinal) ? "Switched to the cloud AI" + d.Substring(5) : "Switched to the local AI" + (d.Length > 5 ? d.Substring(5) : "");
            if (what == "provider") return "Cloud AI set: " + d;
            // (1.4.6) the table of saved cloud AIs: "groq openai/gpt-oss-120b key e60769dc"
            var pm = Regex.Match(d, "^(?:(\\S+) (\\S+) )?key ([0-9a-f]{8})$");
            var who = pm.Success && pm.Groups[1].Success ? Label(pm.Groups[1].Value) + ", " + pm.Groups[2].Value + ", " : "";
            if (what == "profile added") return "Cloud AI saved (" + who + "key " + (pm.Success ? pm.Groups[3].Value : "?") + ")";
            if (what == "profile changed") return "Cloud AI changed (" + who + "key " + (pm.Success ? pm.Groups[3].Value : "?") + ")";
            if (what == "profile removed") return "Cloud AI deleted (key " + (pm.Success ? pm.Groups[3].Value : "?") + ")";
            return what;
        }
        // (1.4.4) the server steps a Save needs, in order: { action, args..., } with "<key>" standing for the typed key
        // (sent on standard input, never as a word); empty = nothing to do. Kept here so the rehearsal and the tests run
        // exactly what the dialog runs.
        //   local chosen: switch to local (nothing when already local)
        //   cloud chosen, nothing changed and in use: only a test
        //   cloud chosen otherwise: (local first when the cloud is in use) -> provider when it changed -> key when typed
        //   -> switch on (the server tests before switching; a failed test leaves the local AI)
        public static List<string[]> Steps(Health h, bool cloud, string provider, string model, string address, bool keyTyped)
        {
            var s = new List<string[]>();
            if (!cloud) { if (h.UsesCloudAi) s.Add(new[] { "ai-engine", "local" }); return s; }
            var changed = provider != h.AiProvider || model != h.AiCloudModel || address != h.AiCloudAddress || keyTyped;
            if (h.UsesCloudAi && !changed) { s.Add(new[] { "ai-test" }); return s; }
            if (h.UsesCloudAi) s.Add(new[] { "ai-engine", "local" });
            if (provider != h.AiProvider || model != h.AiCloudModel || address != h.AiCloudAddress)
                s.Add(address.Length > 0 ? new[] { "ai-provider", provider, model, address } : new[] { "ai-provider", provider, model });
            if (keyTyped) s.Add(new[] { "ai-key", "set", "<key>" });
            s.Add(new[] { "ai-engine", "api" });
            return s;
        }
        // what is wrong with the entries before anything is sent, or null
        public static string Problem(string provider, string model, string address, string key, bool keySaved)
        {
            if (!Known(provider)) return "Choose the cloud AI.";
            if (!ModelOk(model)) return "Type the model name exactly as the provider's model list writes it (letters, digits and . _ : / - only).";
            if (Of(provider).NeedsAddress && !AddressOk(address)) return "Type the provider's https address (its API root, for example https://host/v1).";
            if (!Of(provider).NeedsAddress && (address ?? "").Length > 0 && !AddressOk(address)) return "The address must be https://host[/path].";
            if ((key ?? "").Length == 0 && !keySaved) return "Paste the API key from the provider's console.";
            if ((key ?? "").Length > 0 && !KeyOk(key)) return "That does not look like an API key: one line of 8 to 300 letters, digits or . _ ~ + / = : - (no spaces).";
            return null;
        }
        // askmymodel-admin ai-test's JSON line -> (works, words)
        public static Tuple<bool, string> TestWords(string output)
        {
            // (the JSON may follow other words: "ERROR: the cloud AI did not work, so the local AI stays: {...}")
            var o = output ?? ""; int i0 = o.IndexOf('{'), i1 = o.LastIndexOf('}');
            object j = null; if (i0 >= 0 && i1 > i0) { try { j = MiniJson.Parse(o.Substring(i0, i1 - i0 + 1)); } catch { j = null; } }
            var ok = MiniJson.Str(j, "ok") == "true";
            var who = Label(MiniJson.Str(j, "provider") ?? "");
            if (ok)
            {
                double ms = MiniJson.Num(j, "ms");
                return Tuple.Create(true, who + " answered" + (double.IsNaN(ms) ? "" : " in " + (ms / 1000).ToString("0.0", CultureInfo.InvariantCulture) + " s") + ": the cloud AI works with this key and model.");
            }
            var why = MiniJson.Str(j, "why") ?? "";
            var words = Why(why);
            return Tuple.Create(false, "The cloud AI did not work: " + words + ".");
        }
        // (1.4.8) the same reason in a few words, for a card or a notice
        public const string Unknown = "last call failed";
        public static string Short(string why)
        {
            return why == "api_unauthorized" ? "the key was refused" : why == "api_rate_limited" ? "too many requests" : why == "api_unavailable" ? "not reachable" : why == "api_timeout" ? "too slow"
                : why == "api_model_not_found" ? "unknown model name" : why == "api_rejected" ? "request refused" : why == "api_bad_reply" ? "unusable reply" : why == "api_not_set" ? "not set up" : Unknown;
        }
        public static string Why(string why)
        {
            return why == "api_unauthorized" ? "the provider refused the key: check it, or make a new one in the provider's console"
                : why == "api_rate_limited" ? "the provider says too many requests (free plans have low limits): wait a minute, or use a paid plan"
                : why == "api_unavailable" ? "the server could not reach the provider: check the server's internet and the company firewall (it must allow the provider's address)"
                : why == "api_timeout" ? "the provider did not answer in time"
                : why == "api_model_not_found" ? "the provider does not have that model: choose a name from its model list"
                : why == "api_rejected" ? "the provider refused the request: check the model name (it must be one the provider lists for your key)"
                : why == "api_bad_reply" ? "the provider's reply had no text: check the model name"
                : why == "api_not_set" ? "the server's cloud AI settings are not complete (provider, model and key): save them again"
                : why == "key has invalid characters" ? "the saved key has a space or another character keys never have: paste it again"
                : why == "settings not valid" ? "the server's settings file has a mistake: check the AI service's log"
                : why == "no API key" ? "no API key is saved on the server"
                : why == "no model named" ? "no model is named"
                : why == "no valid https address" ? "the provider's address is missing or not https"
                : string.IsNullOrEmpty(why) ? "the test did not run" : why;
        }
    }

    // (1.4.5, owner: "a switch for live and manual refresh: near real-time with proper debouncing, not much load") when
    // the next live check runs. Never two at once (the next is planned only after the last finished), never while an
    // action runs, a dialog is open or the window is minimised; every 30 s while the panel is in front, 2 minutes behind
    // other windows; after failures 1, 2, then 5 minutes, back to normal after one that works; up to 10% earlier or
    // later at random, so panels on several PCs don't ask the server in the same second.
    // (1.6.4) counted from the last check, not from now: changing windows put it off again and again, and an old state waited 30 s
    public sealed class LiveSchedule
    {
        public const int FrontS = 30, BehindS = 120;
        static readonly int[] AfterFailS = { 60, 120, 300 };
        public int Failures;
        public DateTime LastUtc;   // the last check that ended, or the state on the screen; never: overdue
        readonly Random rnd;
        public LiveSchedule(int seed = 0) { rnd = seed == 0 ? new Random() : new Random(seed); }
        public int BaseSeconds(bool front) { return Failures == 0 ? (front ? FrontS : BehindS) : Math.Max(front ? FrontS : BehindS, AfterFailS[Math.Min(Failures, AfterFailS.Length) - 1]); }
        public int NextMs(bool front, DateTime nowUtc)
        {
            var b = BaseSeconds(front) * 1000 * (0.9 + rnd.NextDouble() * 0.2); var gone = (nowUtc - LastUtc).TotalMilliseconds;
            return (int)Math.Max(1000, gone < 0 ? b : b - gone);   // (below 0: this PC's clock was set back)
        }
        public static bool MayRun(bool live, bool minimised, bool busy, bool inFlight, bool dialogOpen, bool hasServer) { return live && hasServer && !minimised && !busy && !inFlight && !dialogOpen; }
        public void Done(bool ok, DateTime nowUtc) { Failures = ok ? 0 : Math.Min(Failures + 1, 10); LastUtc = nowUtc; }
    }

    public static class AiSettings
    {
        public static readonly string[] Waits = { "45", "75", "120" };
        public static readonly string[] Readies = { "60m", "4h", "24h", "always" };
        // (1.3.0) how many questions the AI engine works on side by side, and how many the AI service takes at once
        public static readonly string[] Togethers = { "1", "2", "3", "4", "6", "8" };
        public static readonly string[] Queues = { "2", "4", "6", "8", "10", "12", "16", "20" };
        public static string Together(string v) { int n; return int.TryParse(v ?? "", out n) && n > 0 ? n.ToString(CultureInfo.InvariantCulture) : "2"; }
        public static string Queue(string v) { int n; return int.TryParse(v ?? "", out n) && n > 0 ? n.ToString(CultureInfo.InvariantCulture) : "6"; }
        public static string TogetherWords(string t) { return t == "1" ? "1 at a time" : t == "2" ? "2 at a time (default)" : t + " at a time" + (Togethers.Contains(t) ? " (larger servers)" : " (custom)"); }
        public static string QueueWords(string q) { return q + " questions" + (q == "6" ? " (default)" : Queues.Contains(q) ? "" : " (custom)"); }
        public static string Wait(string ms)
        {
            int v; if (string.IsNullOrEmpty(ms) || !int.TryParse(ms, out v)) return "75";
            return (v / 1000).ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
        public static string Ready(string keep) { return string.IsNullOrEmpty(keep) ? "60m" : keep == "-1m" || keep == "-1" ? "always" : keep; }
        public static string WaitWords(string w) { return w == "45" ? "45 seconds (quicker give-up)" : w == "120" ? "2 minutes (slow server)" : w == "75" ? "75 seconds (default)" : w == "80" ? "80 seconds (default)" : w + " seconds (custom)"; }
        public static string ReadyWords(string r) { return r == "always" ? "Always (fastest; holds its memory)" : r == "4h" ? "4 hours after the last question" : r == "24h" ? "24 hours after the last question (default)" : r == "60m" ? "1 hour after the last question" : r + " (custom)"; }
        // the choices shown: the listed values, plus the server's own value when it was set by hand (kept unless changed)
        public static string[] Choices(string[] listed, string current) { return listed.Contains(current) ? listed : listed.Concat(new[] { current }).ToArray(); }
    }

    public static class Readable
    {
        // ---------------------------------------------------------------- the server's words, readable
        // What a person reads from the server's output: no progress bars (#### 45.2%), no installer lines (>>> ...), no
        // "would run:" or "ERROR:" prefixes, no escape codes; one sentence per line, at most a few lines. Empty when
        // nothing readable is left.
        public static string Friendly(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            var t = Regex.Replace(Masker.Mask(raw), @"\x1B\[[0-9;?]*[A-Za-z]", "").Replace("\r", "\n");
            var keep = new List<string>();
            foreach (var l0 in t.Split('\n'))
            {
                var l = l0.Trim();
                if (l.Length == 0) continue;
                if (Regex.IsMatch(l, @"^[#=\-*.\s\d%]+$") || Regex.IsMatch(l, @"#{3,}") || Regex.IsMatch(l, @"^\d{1,3}(\.\d+)?%")) continue;   // progress bars
                if (l.StartsWith(">>>", StringComparison.Ordinal) || l.StartsWith("would run:", StringComparison.Ordinal) || l.StartsWith("+ ", StringComparison.Ordinal)) continue;
                if (Regex.IsMatch(l, @"^(Warning: Permanently added|\*\*|debug\d?:|Connection to .* closed)", RegexOptions.IgnoreCase)) continue;
                l = Regex.Replace(l, @"^(ERROR|FAILED|failed|Error):\s*", "");
                l = Wording.Plain(l);
                if (l.Length > 0 && !keep.Contains(l)) keep.Add(l);
            }
            // (the last lines say how it ended; an installer's long story is cut to its end)
            if (keep.Count > 6) keep = keep.Skip(keep.Count - 6).ToList();
            var s = string.Join(Environment.NewLine, keep);
            return s.Length > 900 ? s.Substring(0, 900) + "..." : s;
        }

    }
}
