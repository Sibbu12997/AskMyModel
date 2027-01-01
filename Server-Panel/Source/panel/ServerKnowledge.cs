// Ask My Model Server Panel - "Update report knowledge" (1.3.0, 17 Dec 2026).
// Power BI gives a measure's formula (DAX) only to an account with Write permission on the semantic model; the AI
// service reads every report as the person asking, so it gets the formulas empty. Here an ADMIN signs in on THIS PC
// (Microsoft's device sign-in, in their own browser), the panel reads the model's four INFO.VIEW lists (tables,
// columns, measures with formulas, relationships) as that admin, and sends only those lists to the server over the
// panel's SSH link (askmymodel-admin receive-definition). The sign-in never leaves this PC: the access token is kept in
// memory only, never written to a file, a log or the server, and dropped when the window closes. Metadata only: no
// data row is ever read.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace AskMyModel
{
    // A small JSON writer (strings, numbers, booleans, null, lists, dictionaries): what MiniJson reads, the other way.
    public static class JsonText
    {
        public static string Write(object v) { var sb = new StringBuilder(); W(sb, v); return sb.ToString(); }
        static void W(StringBuilder sb, object v)
        {
            if (v == null) { sb.Append("null"); return; }
            if (v is string) { Str(sb, (string)v); return; }
            if (v is bool) { sb.Append((bool)v ? "true" : "false"); return; }
            if (v is double || v is float || v is int || v is long || v is decimal)
            {
                var d = Convert.ToDouble(v, CultureInfo.InvariantCulture);
                sb.Append(double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture)); return;
            }
            var dict = v as IDictionary<string, object>;
            if (dict != null)
            {
                sb.Append('{'); var first = true;
                foreach (var kv in dict) { if (!first) sb.Append(','); first = false; Str(sb, kv.Key); sb.Append(':'); W(sb, kv.Value); }
                sb.Append('}'); return;
            }
            var list = v as IEnumerable;
            if (list != null) { sb.Append('['); var first = true; foreach (var x in list) { if (!first) sb.Append(','); first = false; W(sb, x); } sb.Append(']'); return; }
            Str(sb, Convert.ToString(v, CultureInfo.InvariantCulture));
        }
        static void Str(StringBuilder sb, string s)
        {
            sb.Append('"');
            foreach (var c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default: if (c < 0x20 || c == 0x2028 || c == 0x2029) sb.Append("\\u").Append(((int)c).ToString("x4")); else sb.Append(c); break;
                }
            }
            sb.Append('"');
        }
    }

    public sealed class PbiModel
    {
        public string WorkspaceId = "", Workspace = "", Id = "", Name = "";
        public override string ToString() { return Workspace + "  —  " + Name; }
    }

    // What is sent to the server: the four lists, each row cut down to the fields the server keeps (nothing else the
    // Power BI reply holds goes along).
    public static class KnowledgePayload
    {
        public static readonly Dictionary<string, string[]> Keep = new Dictionary<string, string[]>
        {
            { "Tables", new[] { "[Name]", "[Description]", "[IsHidden]" } },
            { "Columns", new[] { "[Table]", "[Name]", "[DataType]", "[IsHidden]", "[Description]", "[IsKey]", "[Type]", "[FormatString]" } },
            { "Measures", new[] { "[Table]", "[Name]", "[Expression]", "[Description]", "[DisplayFolder]", "[FormatString]", "[IsHidden]" } },
            { "Relationships", new[] { "[FromTable]", "[FromColumn]", "[ToTable]", "[ToColumn]", "[FromCardinality]", "[ToCardinality]", "[IsActive]", "[CrossFilteringBehavior]" } },
        };
        public static string Build(PbiModel m, IDictionary<string, List<object>> lists, out int measures, out int withFormula)
        {
            var info = new Dictionary<string, object>();
            foreach (var kv in Keep)
            {
                List<object> rows; lists.TryGetValue(kv.Key, out rows);
                info[kv.Key] = (rows ?? new List<object>()).OfType<Dictionary<string, object>>().Select(r =>
                {
                    var o = new Dictionary<string, object>();
                    foreach (var k in kv.Value) { object x; if (r.TryGetValue(k, out x) && (x == null || x is string || x is bool || x is double)) o[k] = x; }
                    return (object)o;
                }).ToList();
            }
            var ms = (List<object>)info["Measures"];
            measures = ms.Count;
            withFormula = ms.Count(r => { object e; return ((Dictionary<string, object>)r).TryGetValue("[Expression]", out e) && e is string && ((string)e).Trim().Length > 0; });
            return JsonText.Write(new Dictionary<string, object> { { "datasetId", m.Id }, { "name", m.Name }, { "info", info } });
        }
        // (1.3.1) the model's own files (Fabric's "Get Semantic Model Definition", TMDL): only the table files and the
        // relationships go to the server, every Power Query block (a table's partition, with its data-source details)
        // taken out here on this PC first
        public static string BuildTmdl(PbiModel m, IDictionary<string, string> parts)
        {
            var files = new Dictionary<string, object>();
            foreach (var kv in parts)
            {
                var p = kv.Key.Replace('\\', '/');
                if (!p.StartsWith("definition/", StringComparison.Ordinal)) continue;
                var rel = p.Substring("definition/".Length);
                if (rel == "relationships.tmdl" || (rel.StartsWith("tables/", StringComparison.Ordinal) && rel.EndsWith(".tmdl", StringComparison.Ordinal) && rel.IndexOf("..", StringComparison.Ordinal) < 0 && rel.Count(ch => ch == '/') == 1))
                    files[rel] = rel == "relationships.tmdl" ? kv.Value : WithoutPowerQuery(kv.Value);
            }
            return JsonText.Write(new Dictionary<string, object> { { "datasetId", m.Id }, { "name", m.Name }, { "tmdl", files } });
        }
        // a table's partition blocks (its Power Query or source query) taken out: "<tab>partition ..." and every deeper line
        public static string WithoutPowerQuery(string tmdl)
        {
            var outp = new StringBuilder(); var skipping = false;
            foreach (var raw in (tmdl ?? "").Replace("\r\n", "\n").Split('\n'))
            {
                var tabs = 0; while (tabs < raw.Length && raw[tabs] == '\t') tabs++;
                var blank = raw.Trim().Length == 0;
                if (tabs == 1 && raw.Substring(1).StartsWith("partition ", StringComparison.Ordinal)) { skipping = true; continue; }
                if (skipping && (blank || tabs >= 2)) continue;
                skipping = false;
                outp.Append(raw).Append('\n');
            }
            return outp.ToString();
        }
        // a semantic model named like a report the server knows ("Merchandising" = "merchandising", spaces ignored)
        public static string Norm(string s) { return Regex.Replace((s ?? "").ToLowerInvariant(), "[^a-z0-9]+", ""); }
    }

    // Microsoft's device sign-in and the Power BI calls, as the admin signed in on this PC.
    public sealed class PowerBiAdmin : IDisposable
    {
        static readonly Regex Guid = new Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
        const string Scope = "https://analysis.windows.net/powerbi/api/.default";
        const string Api = "https://api.powerbi.com/v1.0/myorg";
        readonly string tenant, client;
        string token, refresh, fabricToken;
        const string Fabric = "https://api.fabric.microsoft.com/v1";
        public PowerBiAdmin(string tenantId, string clientId)
        {
            if (!Guid.IsMatch(tenantId ?? "") || !Guid.IsMatch(clientId ?? "")) throw new ArgumentException("The server did not give its sign-in ids.");
            tenant = tenantId; client = clientId;
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;   // TLS 1.2
        }
        public bool SignedIn { get { return token != null; } }
        public void Dispose() { token = null; refresh = null; fabricToken = null; }

        public sealed class DeviceCode { public string UserCode = "", Url = "", Code = ""; public int Interval = 5, ExpiresIn = 900; }
        public DeviceCode Start()
        {
            var r = Post("https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/devicecode", "client_id=" + client + "&scope=" + Uri.EscapeDataString(Scope + " offline_access"), null);
            var j = MiniJson.Parse(r.Item2);
            if (r.Item1 != 200 || MiniJson.Str(j, "user_code") == null) throw new InvalidOperationException(SignInProblem(j));
            var url = MiniJson.Str(j, "verification_uri") ?? "https://microsoft.com/devicelogin";
            if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) url = "https://microsoft.com/devicelogin";
            double iv = MiniJson.Num(j, "interval"), ex = MiniJson.Num(j, "expires_in");
            return new DeviceCode { UserCode = MiniJson.Str(j, "user_code"), Url = url, Code = MiniJson.Str(j, "device_code") ?? "", Interval = double.IsNaN(iv) ? 5 : (int)iv, ExpiresIn = double.IsNaN(ex) ? 900 : (int)ex };
        }
        // one look: true signed in, false still waiting; throws when declined, expired or refused
        public bool Poll(DeviceCode d)
        {
            var r = Post("https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/token",
                "grant_type=urn:ietf:params:oauth:grant-type:device_code&client_id=" + client + "&device_code=" + Uri.EscapeDataString(d.Code), null);
            var j = MiniJson.Parse(r.Item2);
            var at = MiniJson.Str(j, "access_token");
            if (r.Item1 == 200 && !string.IsNullOrEmpty(at)) { token = at; refresh = MiniJson.Str(j, "refresh_token"); return true; }
            var e = MiniJson.Str(j, "error") ?? "";
            if (e == "authorization_pending" || e == "slow_down") return false;
            if (e == "authorization_declined") throw new InvalidOperationException("The sign-in was cancelled in the browser.");
            if (e == "expired_token") throw new InvalidOperationException("The sign-in code expired. Start again.");
            throw new InvalidOperationException(SignInProblem(j));
        }
        static string SignInProblem(object j)
        {
            var d = MiniJson.Str(j, "error_description") ?? MiniJson.Str(j, "error") ?? "";
            if (d.Contains("AADSTS7000218") || d.Contains("AADSTS70002")) return "The app registration doesn't allow this sign-in yet. In Microsoft Entra: App registrations > the Ask My Model app > Authentication > Advanced settings > \"Allow public client flows\" = Yes, then Save, and try again.";
            if (d.Contains("AADSTS65001") || d.Contains("AADSTS650057") || d.Contains("consent")) return "The app registration needs a permission first: in Microsoft Entra, App registrations > the Ask My Model app > API permissions > Add a permission > Power BI Service > Delegated > SemanticModel.ReadWrite.All, then Grant admin consent (an Entra admin). Ask My Model only reads the model's definition with it.";
            return "Microsoft sign-in did not work" + (d.Length > 0 ? ": " + Masker.Mask(d.Split('\n')[0]) : ".");
        }

        // every semantic model the signed-in admin can see: their workspaces, and My workspace
        public List<PbiModel> Models()
        {
            var all = new List<PbiModel>();
            foreach (var m in MiniJson.List(Get(Api + "/datasets"), "value")) Add(all, "", "My workspace", m);
            foreach (var g in MiniJson.List(Get(Api + "/groups?$top=1000"), "value"))
            {
                var gid = MiniJson.Str(g, "id"); if (!Guid.IsMatch(gid ?? "")) continue;
                object ds; try { ds = Get(Api + "/groups/" + gid + "/datasets"); } catch (WebException) { continue; }
                foreach (var m in MiniJson.List(ds, "value")) Add(all, gid, MiniJson.Str(g, "name") ?? "", m);
            }
            return all;
        }
        static void Add(List<PbiModel> all, string gid, string ws, object m)
        {
            var id = MiniJson.Str(m, "id"); var name = MiniJson.Str(m, "name") ?? "";
            if (Guid.IsMatch(id ?? "") && name.Length > 0 && name.Length <= 200) all.Add(new PbiModel { WorkspaceId = gid, Workspace = ws, Id = id, Name = name });
        }
        // the four INFO.VIEW lists of one model, as the admin
        public Dictionary<string, List<object>> Lists(PbiModel m)
        {
            var path = (m.WorkspaceId.Length > 0 ? Api + "/groups/" + m.WorkspaceId : Api) + "/datasets/" + m.Id + "/executeQueries";
            var outp = new Dictionary<string, List<object>>();
            foreach (var k in new[] { "Tables", "Columns", "Measures", "Relationships" })
            {
                var body = "{\"queries\":[{\"query\":\"EVALUATE INFO.VIEW." + k.ToUpperInvariant() + "()\"}],\"serializerSettings\":{\"includeNulls\":true}}";
                var r = Post(path, body, "application/json");
                var j = MiniJson.Parse(r.Item2);
                if (r.Item1 != 200) throw new InvalidOperationException(r.Item1 == 401 || r.Item1 == 403 ? "your account can't read this model (it needs Build or Write permission)" : "Power BI said: " + Masker.Mask(MiniJson.Str(j, "error", "message") ?? ("error " + r.Item1)));
                var tables = MiniJson.List(MiniJson.List(j, "results").FirstOrDefault(), "tables");
                outp[k] = MiniJson.List(tables.FirstOrDefault(), "rows");
            }
            return outp;
        }

        // (1.3.1) the model's own definition (TMDL), as Fabric gives it to an account with read and write on it: Power BI's
        // query endpoint gives the measures' formulas empty, even to a workspace Admin. Returns path -> text.
        public Dictionary<string, string> ExportTmdl(PbiModel m)
        {
            if (m.WorkspaceId.Length == 0) throw new InvalidOperationException("a model in My workspace can't be exported this way: publish it to a workspace");
            var ft = FabricBearer();
            var r = SendFull("POST", Fabric + "/workspaces/" + m.WorkspaceId + "/semanticModels/" + m.Id + "/getDefinition?format=TMDL", "", "application/json", ft);
            if (r.Item1 == 202)
            {
                var loc = r.Item3;
                if (string.IsNullOrEmpty(loc) || !loc.StartsWith(Fabric + "/operations/", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Fabric did not say where to wait for the export.");
                var until = DateTime.UtcNow.AddMinutes(4);
                while (true)
                {
                    System.Threading.Thread.Sleep(3000);
                    var st = SendFull("GET", loc, null, null, ft);
                    var state = MiniJson.Str(MiniJson.Parse(st.Item2), "status") ?? "";
                    if (state == "Succeeded") { r = SendFull("GET", loc + "/result", null, null, ft); break; }
                    if (state == "Failed" || st.Item1 >= 400) throw new InvalidOperationException("the export did not work: " + Masker.Mask(MiniJson.Str(MiniJson.Parse(st.Item2), "error", "message") ?? state));
                    if (DateTime.UtcNow > until) throw new InvalidOperationException("the export took longer than 4 minutes; try again later");
                }
            }
            var j = MiniJson.Parse(r.Item2);
            if (r.Item1 != 200)
            {
                var code = MiniJson.Str(j, "errorCode") ?? "";
                if (r.Item1 == 401 || r.Item1 == 403 || code.Contains("Scope") || code.Contains("Unauthorized")) throw new InvalidOperationException(SignInProblem(new Dictionary<string, object> { { "error_description", "consent" } }));
                if (code == "OperationNotSupportedForItem") throw new InvalidOperationException("Power BI can't export this model (for example one with an encrypted sensitivity label)");
                throw new InvalidOperationException("Fabric said: " + Masker.Mask(MiniJson.Str(j, "message") ?? ("error " + r.Item1)));
            }
            var outp = new Dictionary<string, string>();
            foreach (var part in MiniJson.List(j, "definition", "parts"))
            {
                var path = MiniJson.Str(part, "path") ?? ""; var payload = MiniJson.Str(part, "payload") ?? "";
                if (!path.StartsWith("definition/", StringComparison.Ordinal) || !path.EndsWith(".tmdl", StringComparison.Ordinal)) continue;
                try { outp[path] = Encoding.UTF8.GetString(Convert.FromBase64String(payload)); } catch (FormatException) { }
            }
            if (outp.Count == 0) throw new InvalidOperationException("the export held no model files");
            return outp;
        }
        // a token for Fabric from the same sign-in (no second code): Power BI's own first, Fabric's audience if refused
        string FabricBearer()
        {
            if (fabricToken != null) return fabricToken;
            if (string.IsNullOrEmpty(refresh)) return fabricToken = token;
            var r = Post("https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/token",
                "grant_type=refresh_token&client_id=" + client + "&refresh_token=" + Uri.EscapeDataString(refresh) + "&scope=" + Uri.EscapeDataString("https://api.fabric.microsoft.com/SemanticModel.ReadWrite.All"), null);
            var j = MiniJson.Parse(r.Item2);
            var at = MiniJson.Str(j, "access_token");
            if (r.Item1 == 200 && !string.IsNullOrEmpty(at)) return fabricToken = at;
            throw new InvalidOperationException(SignInProblem(j));
        }
        Tuple<int, string, string> SendFull(string method, string url, string body, string type, string bearer)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = method; req.Timeout = 60000; req.ReadWriteTimeout = 120000; req.AllowAutoRedirect = false;
            req.UserAgent = "Ask-My-Model-ControlPanel/" + Approved.PackageVersion;
            if (req.Proxy != null) req.Proxy.Credentials = CredentialCache.DefaultCredentials;
            if (bearer != null && url.StartsWith(Fabric, StringComparison.Ordinal)) req.Headers[HttpRequestHeader.Authorization] = "Bearer " + bearer;
            if (body != null)
            {
                var bytes = Encoding.UTF8.GetBytes(body);
                req.ContentType = type ?? "application/json"; req.ContentLength = bytes.Length;
                using (var s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
            }
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) return Tuple.Create((int)resp.StatusCode, sr.ReadToEnd(), resp.Headers["Location"] ?? "");
            }
            catch (WebException e)
            {
                var resp = e.Response as HttpWebResponse;
                if (resp == null) throw new InvalidOperationException("Couldn't reach Microsoft Fabric from this PC (" + e.Status + ").");
                using (resp) using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) return Tuple.Create((int)resp.StatusCode, sr.ReadToEnd(), resp.Headers["Location"] ?? "");
            }
        }

        object Get(string url) { var r = Send("GET", url, null, null); if (r.Item1 != 200) throw new WebException("Power BI said " + r.Item1); return MiniJson.Parse(r.Item2); }
        Tuple<int, string> Post(string url, string body, string type) { return Send("POST", url, body, type ?? "application/x-www-form-urlencoded"); }
        Tuple<int, string> Send(string method, string url, string body, string type)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = method; req.Timeout = 60000; req.ReadWriteTimeout = 120000; req.AllowAutoRedirect = false;
            req.UserAgent = "Ask-My-Model-ControlPanel/" + Approved.PackageVersion;
            if (req.Proxy != null) req.Proxy.Credentials = CredentialCache.DefaultCredentials;
            if (token != null && url.StartsWith(Api, StringComparison.Ordinal)) req.Headers[HttpRequestHeader.Authorization] = "Bearer " + token;
            if (body != null)
            {
                var bytes = Encoding.UTF8.GetBytes(body);
                req.ContentType = type; req.ContentLength = bytes.Length;
                using (var s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
            }
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) return Tuple.Create((int)resp.StatusCode, sr.ReadToEnd());
            }
            catch (WebException e)
            {
                var resp = e.Response as HttpWebResponse;
                if (resp == null) throw new InvalidOperationException("Couldn't reach Microsoft from this PC (" + e.Status + "). Check the internet connection.");
                using (resp) using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) return Tuple.Create((int)resp.StatusCode, sr.ReadToEnd());
            }
        }
    }
}
