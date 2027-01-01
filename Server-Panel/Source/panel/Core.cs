// Ask My Model Control Panel - core logic with no UI (unit-tested on its own).
//   EnvEditor  : line-level edit of ONE variable in a .env text; every other line stays byte-identical.
//   EnvFile    : the safe file wrapper (backup, temp file, verify, replace).
//   TunnelLog  : reads the quick-tunnel address and connection state from cloudflared's log.
//   Masker     : hides secret-looking values before a log line is shown.
//   ModelCheck : compares an Ollama model manifest with the approved one.
//   StampCheck : checks a stamped .pbiviz (address, GUID, placeholder gone).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace AskMyModel
{
    public static class Approved
    {
        public const string PackageVersion = "1.0.0";
        // (1.2.0) the Ask My Model Server Panel: the Servers window on its own (tools/build-server-panel.sh). The full
        // package above (PackageVersion) is archived, not continued.
        public const string ServerPanelVersion = "1.7.4";
        public const string PcServiceVersion = "2.2.70-service";   // (the service inside the PC edition)
        public const string BridgeVersion = "2.2.41-service";
        public const string VisualGuid = "askMyModelServiceB7E41C2A9D3F4E68A1C5";
        public const string ModelName = "qwen3:4b-instruct";
        // the approved model (its Ollama manifest): weights, template, licence, parameters, config
        public static readonly string[][] ModelLayers = {
            new[] { "application/vnd.ollama.image.model",    "sha256:85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9" },
            new[] { "application/vnd.ollama.image.template", "sha256:eade0a07cac7712787bbce23d12f9306adb4781d873d1df6e16f7840fa37afec" },
            new[] { "application/vnd.ollama.image.license",  "sha256:d18a5cc71b84bc4af394a31116bd3932b42241de70c77d2b76d69a314ec8aa12" },
            new[] { "application/vnd.ollama.image.params",   "sha256:0914c7781e001948488d937994217538375b4fd8c1466c5e7a625221abd3ea7a" },
        };
        public const string ModelConfigDigest = "sha256:b72accf9724e93698c57cbd3b1af2d3341b3d05ec2089d86d273d97964853cd2";
        public const long ModelWeightsBytes = 2497280480;
        // the search model (finds the figures a question means): without it every question still works, some less well
        public const string SearchModel = "nomic-embed-text:latest", SearchModelDigest = "0a109f422b47e3a30ba2b10eca18548e944e8a23073ee3f3e947efcf3c45e59f";
        public const string PublicUrlKey = "ASKMYMODEL_PUBLIC_URL";
    }

    // ------------------------------------------------------------------------------------------------ .env text
    public sealed class EnvEditResult
    {
        public string Text;          // the new file text
        public bool Changed;         // false = the value was already right
        public int Replaced;         // active lines whose value was replaced (0 or 1)
        public int Appended;         // 1 when the variable was missing and a line was added
        public int Duplicates;       // extra active lines commented out
        public string OldValue;      // the previous value (the address, not a secret), or null
    }

    public static class EnvEditor
    {
        // the bridge's and stamp-visual.js's own rule for an active line
        static Regex LineFor(string key)
        {
            return new Regex(@"^\s*(?:export\s+)?" + Regex.Escape(key) + @"\s*=", RegexOptions.CultureInvariant);
        }

        // Splits text into lines that KEEP their own terminator ("\r\n", "\n", "\r" or "" for the last).
        public static List<string> SplitKeep(string text)
        {
            var lines = new List<string>();
            int start = 0;
            for (int i = 0; i < text.Length; i++)
            {
                if (text[i] == '\n' || text[i] == '\r')
                {
                    int end = i + 1;
                    if (text[i] == '\r' && i + 1 < text.Length && text[i + 1] == '\n') end = i + 2;
                    lines.Add(text.Substring(start, end - start));
                    start = end; i = end - 1;
                }
            }
            if (start < text.Length) lines.Add(text.Substring(start));
            return lines;
        }

        static string Body(string line) { return line.TrimEnd('\r', '\n'); }
        static string Terminator(string line) { return line.Substring(Body(line).Length); }

        // the file's own line ending: the first one used, else CRLF (Windows)
        public static string NewlineOf(List<string> lines)
        {
            foreach (var l in lines) { var t = Terminator(l); if (t.Length > 0) return t; }
            return "\r\n";
        }

        // Value of KEY as the bridge reads it (last active line wins, like stamp-visual.js); null when absent.
        public static string ValueOf(string text, string key)
        {
            var re = new Regex(@"^\s*(?:export\s+)?" + Regex.Escape(key) + @"\s*=\s*(.*)$", RegexOptions.CultureInvariant);
            string value = null;
            foreach (var raw in SplitKeep(text.TrimStart('\uFEFF')))
            {
                var m = re.Match(Body(raw));
                if (!m.Success) continue;
                var v = m.Groups[1].Value.Trim();
                if (v.Length > 0 && v[0] == (char)34) { var q = Regex.Match(v, "^\"([^\"]*)\""); v = q.Success ? q.Groups[1].Value : ""; }
                else if (v.StartsWith("'", StringComparison.Ordinal)) { var q = Regex.Match(v, "^'([^']*)'"); v = q.Success ? q.Groups[1].Value : ""; }
                else v = Regex.Replace(v, @"\s+#.*$", "").Trim();
                value = v;
            }
            return value;
        }

        public static int ActiveCount(string text, string key)
        {
            var re = LineFor(key);
            return SplitKeep(text.TrimStart('\uFEFF')).Count(l => re.IsMatch(Body(l)));
        }

        // Sets KEY=value: the first active line's value is replaced (its "KEY =" part and line ending kept); any
        // further active lines are commented out; if there is none, one line is added at the end. Nothing else changes.
        public static EnvEditResult SetValue(string text, string key, string value)
        {
            if (value.IndexOfAny(new[] { '\r', '\n', '"', '\'', '#', ' ' }) >= 0) throw new ArgumentException("value must be a single plain token");
            bool bom = text.StartsWith("\uFEFF", StringComparison.Ordinal);
            var lines = SplitKeep(bom ? text.Substring(1) : text);
            var re = LineFor(key);
            var res = new EnvEditResult { OldValue = ValueOf(text, key) };
            bool done = false;
            for (int i = 0; i < lines.Count; i++)
            {
                var body = Body(lines[i]);
                var m = re.Match(body);
                if (!m.Success) continue;
                if (!done)
                {
                    var newLine = m.Value + value + Terminator(lines[i]);
                    if (newLine != lines[i]) { lines[i] = newLine; res.Changed = true; }
                    res.Replaced = 1; done = true;
                }
                else
                {
                    lines[i] = "# (duplicate removed by Ask My Model) " + body + Terminator(lines[i]);
                    res.Duplicates++; res.Changed = true;
                }
            }
            if (!done)
            {
                var nl = NewlineOf(lines);
                if (lines.Count > 0 && Terminator(lines[lines.Count - 1]).Length == 0) lines[lines.Count - 1] += nl;
                lines.Add(key + "=" + value + nl);
                res.Appended = 1; res.Changed = true;
            }
            res.Text = (bom ? "\uFEFF" : "") + string.Concat(lines);
            return res;
        }

        // Proof for the safe write: every line that is not KEY's is byte-identical (a missing final line ending may be
        // added when a line is appended), and the result has exactly one active KEY line with the wanted value.
        public static string Verify(string before, string after, string key, string value)
        {
            var re = LineFor(key);
            Func<string, List<string>> others = t => SplitKeep(t.TrimStart('\uFEFF'))
                .Where(l => !re.IsMatch(Body(l)) && !Body(l).StartsWith("# (duplicate removed by Ask My Model) ", StringComparison.Ordinal))
                .ToList();
            var a = others(before); var b = others(after);
            // lines commented out as duplicates were KEY lines before: they are compared by the KEY rule above
            if (a.Count != b.Count) return "the number of other lines changed";
            for (int i = 0; i < a.Count; i++)
            {
                if (a[i] == b[i]) continue;
                if (i == a.Count - 1 && Body(a[i]) == Body(b[i]) && Terminator(a[i]).Length == 0) continue;
                return "line " + (i + 1) + " of the other settings changed";
            }
            if (before.StartsWith("\uFEFF", StringComparison.Ordinal) != after.StartsWith("\uFEFF", StringComparison.Ordinal)) return "the file encoding mark changed";
            if (ActiveCount(after, key) != 1) return key + " is not on exactly one line";
            if (ValueOf(after, key) != value) return key + " does not read back as the new value";
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ .env file
    public static class EnvFile
    {
        static readonly UTF8Encoding Utf8Strict = new UTF8Encoding(false, true);

        public static string ReadText(string path)
        {
            var bytes = File.ReadAllBytes(path);
            bool bom = bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF;
            var text = Utf8Strict.GetString(bytes, bom ? 3 : 0, bytes.Length - (bom ? 3 : 0));   // throws if not UTF-8
            return (bom ? "\uFEFF" : "") + text;
        }

        public static void WriteText(string path, string text)
        {
            bool bom = text.StartsWith("\uFEFF", StringComparison.Ordinal);
            var body = Utf8Strict.GetBytes(bom ? text.Substring(1) : text);
            var bytes = bom ? new byte[] { 0xEF, 0xBB, 0xBF }.Concat(body).ToArray() : body;
            File.WriteAllBytes(path, bytes);
        }

        public static string Backup(string envPath, string backupDir, int keep)
        {
            Directory.CreateDirectory(backupDir);
            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss-fff", CultureInfo.InvariantCulture);
            var name = Path.Combine(backupDir, "env-" + stamp + ".bak");
            // (two backups in the same millisecond: a number after it, never an overwrite; 1.2.0: a flaky test met it)
            for (var n = 2; File.Exists(name); n++) name = Path.Combine(backupDir, "env-" + stamp + "-" + n.ToString(CultureInfo.InvariantCulture) + ".bak");
            File.Copy(envPath, name, false);
            var old = new DirectoryInfo(backupDir).GetFiles("env-*.bak").OrderByDescending(f => f.Name).Skip(keep).ToList();
            foreach (var f in old) { try { f.Delete(); } catch { } }
            return name;
        }

        // The one write path for a value: backup, edit, temp file, read back + verify, replace. On any problem
        // the original file is left exactly as it was and an exception says why.
        public static EnvEditResult SetValue(string envPath, string key, string value, string backupDir, int keep)
        {
            var before = ReadText(envPath);
            var res = EnvEditor.SetValue(before, key, value);
            if (!res.Changed) return res;
            var problem = EnvEditor.Verify(before, res.Text, key, value);
            if (problem != null) throw new InvalidOperationException("not saved: " + problem);
            Backup(envPath, backupDir, keep);
            var tmp = envPath + ".tmp";
            WriteText(tmp, res.Text);
            var check = ReadText(tmp);
            problem = check == res.Text ? EnvEditor.Verify(before, check, key, value) : "the temporary file did not read back";
            if (problem != null) { try { File.Delete(tmp); } catch { } throw new InvalidOperationException("not saved: " + problem); }
            try
            {
                for (int attempt = 1; ; attempt++)
                {
                    try { File.Replace(tmp, envPath, null); break; }
                    catch (IOException) { if (attempt >= 5) throw; System.Threading.Thread.Sleep(300); }   // a short lock (antivirus, indexer)
                    catch (UnauthorizedAccessException) { if (attempt >= 5) throw; System.Threading.Thread.Sleep(300); }
                }
            }
            finally
            {
                try
                {
                    // never lose the file: if a failed replace left no .env, the verified new copy becomes .env
                    if (!File.Exists(envPath) && File.Exists(tmp)) File.Move(tmp, envPath);
                    else if (File.Exists(envPath) && File.Exists(tmp)) File.Delete(tmp);
                }
                catch { }
            }
            if (ReadText(envPath) != res.Text) throw new InvalidOperationException("saved, but it did not read back as expected");
            return res;
        }

        // First install only: the colleague's .env made from the template, with the given values set.
        public static void CreateFromTemplate(string template, string envPath, IDictionary<string, string> values)
        {
            if (File.Exists(envPath)) throw new InvalidOperationException(".env already exists; it is never replaced");
            var text = ReadText(template);
            foreach (var kv in values) text = EnvEditor.SetValue(text, kv.Key, kv.Value).Text;
            WriteText(envPath + ".tmp", text);
            File.Move(envPath + ".tmp", envPath);
        }
    }

    // ------------------------------------------------------------------------------------------------ tunnel
    public static class TunnelLog
    {
        static readonly Regex Strict = new Regex(@"^https://[a-z0-9-]+\.trycloudflare\.com$", RegexOptions.CultureInvariant);
        static readonly Regex InBox = new Regex(@"\|\s+(https://[a-z0-9-]+\.trycloudflare\.com)\s+\|", RegexOptions.CultureInvariant);

        public static bool IsQuickTunnelUrl(string url)
        {
            return url != null && Strict.IsMatch(url) && !url.StartsWith("https://api.", StringComparison.Ordinal);
        }

        // The address cloudflared prints inside its box ("|  https://xxx.trycloudflare.com  |"): the first valid one.
        public static string FindUrl(string logText)
        {
            foreach (Match m in InBox.Matches(logText ?? ""))
            {
                var u = m.Groups[1].Value;
                if (IsQuickTunnelUrl(u)) return u;
            }
            return null;
        }

        public static bool HasConnection(string logText)
        {
            return (logText ?? "").IndexOf("Registered tunnel connection", StringComparison.Ordinal) >= 0;
        }

        public static string LastError(string logText)
        {
            string last = null;
            foreach (var l in (logText ?? "").Split('\n'))
                if (l.Contains(" ERR ") || l.Contains("\"level\":\"error\"") || l.Contains("failed to")) last = l.Trim();
            return last;
        }
    }

    // ------------------------------------------------------------------------------------------------ masking
    public static class Masker
    {
        const RegexOptions O = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
        static readonly Regex[] Rules = {
            // (1.4.7: a name is read once, from its start, so a very long line is masked in a moment)
            new Regex(@"(?<![A-Z0-9_])(?=[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD|PASSWD|PWD))((?>[A-Z0-9_]+))((?>\s*)[=:](?>\s*))((?:bearer|basic)(?>\s+)(?![\w\-]{0,64}(?:token|key|secret|password)[\w\-]{0,64}[ \t]{0,64}[=:][ \t]{0,64}[^=\s])\S+|""[^""]*""|'[^']*'|\S+)", O),
            new Regex(@"\b((?:bearer|basic)(?>\s+))([A-Za-z0-9\-_\.=+/]+)", O),
            new Regex(@"(""(?=[A-Za-z0-9_]*(token|key|secret|password))(?>[A-Za-z0-9_]+)""(?>\s*):(?>\s*)"")([^""]*)("")", O),
            new Regex(@"\beyJ(?:[A-Za-z0-9_\-+/=]{20,}(?:\.[A-Za-z0-9_\-]{4,}){0,4}|[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]*)", RegexOptions.CultureInvariant),   // a JWT, or a Cloudflare tunnel token
            new Regex(@"(--?[a-z\-]{0,32}(?:token|key|secret|password)(?>\s+))(\S+)", O),   // on a command line: --token abc
            new Regex(@"\b(?:gsk_|sk-|xai-|AIza)[A-Za-z0-9_\-]{8,}", RegexOptions.CultureInvariant),   // the cloud AIs' own keys, wherever they stand
        };

        public static string Mask(string line)
        {
            if (string.IsNullOrEmpty(line)) return line;
            // (not the name of the next secret, "token_type: Bearer" then "access_token: ...")
            // (1.4.7) the named rule takes "Bearer abc" whole: "TOKEN: Bearer abc" hid only the word Bearer
            var s = Rules[0].Replace(line, m => m.Groups[2].Value + m.Groups[3].Value + "<hidden>");
            s = Rules[1].Replace(s, m => m.Groups[1].Value + "<hidden>");
            s = Rules[4].Replace(s, m => m.Groups[1].Value + "<hidden>");
            s = Rules[2].Replace(s, m => m.Groups[1].Value + "<hidden>" + m.Groups[4].Value);
            s = Rules[3].Replace(s, "<hidden token>");
            s = Rules[5].Replace(s, "<hidden key>");
            return s;
        }
    }

    // ------------------------------------------------------------------------------------------------ model
    public static class ModelCheck
    {
        // Compares an Ollama manifest's text with the approved layers; returns null when it matches.
        public static string Compare(string manifestJson)
        {
            if (string.IsNullOrEmpty(manifestJson)) return "the model is not downloaded";
            var cfg = Regex.Match(manifestJson, "\"config\"\\s*:\\s*\\{[^}]*\"digest\"\\s*:\\s*\"(sha256:[0-9a-f]{64})\"");
            if (!cfg.Success || cfg.Groups[1].Value != Approved.ModelConfigDigest) return "its settings layer differs from the approved model";
            var layers = new Dictionary<string, List<string>>();
            foreach (Match m in Regex.Matches(manifestJson, "\\{[^{}]*\"mediaType\"\\s*:\\s*\"([^\"]+)\"[^{}]*\"digest\"\\s*:\\s*\"(sha256:[0-9a-f]{64})\"[^{}]*\\}"))
            {
                List<string> l; if (!layers.TryGetValue(m.Groups[1].Value, out l)) layers[m.Groups[1].Value] = l = new List<string>();
                l.Add(m.Groups[2].Value);
            }
            foreach (var want in Approved.ModelLayers)
            {
                List<string> got;
                if (!layers.TryGetValue(want[0], out got) || !got.Contains(want[1]))
                    return "its " + want[0].Replace("application/vnd.ollama.image.", "") + " layer differs from the approved model";
            }
            return null;
        }

        public static string ManifestPath(string modelsDir)
        {
            return Path.Combine(modelsDir, "manifests", "registry.ollama.ai", "library", "qwen3", "4b-instruct");
        }

        public static string SearchManifestPath(string modelsDir)
        {
            return Path.Combine(modelsDir, "manifests", "registry.ollama.ai", "library", "nomic-embed-text", "latest");
        }

        public static string BlobPath(string modelsDir)
        {
            return Path.Combine(modelsDir, "blobs", Approved.ModelLayers[0][1].Replace(':', '-'));
        }
    }

    // ------------------------------------------------------------------------------------------------ stamped visual
    public static class StampCheck
    {
        // resJson = resources/<guid>.pbiviz.json from the stamped package. Returns null when it is right for url.
        public static string Check(string resJson, string url)
        {
            if (resJson.IndexOf("__ASKMYMODEL_PUBLIC_URL__", StringComparison.Ordinal) >= 0) return "the address placeholder is still in the package";
            if (resJson.IndexOf("askmymodel-public-url.invalid", StringComparison.Ordinal) >= 0) return "the WebAccess placeholder is still in the package";
            var g = Regex.Match(resJson, "\"guid\"\\s*:\\s*\"([^\"]+)\"");
            if (!g.Success || g.Groups[1].Value != Approved.VisualGuid) return "the visual GUID is not the approved one";
            var w = Regex.Match(resJson, "\"name\"\\s*:\\s*\"WebAccess\"[^\\]]*\"parameters\"\\s*:\\s*\\[([^\\]]*)\\]");
            if (!w.Success) return "the package has no WebAccess privilege";
            if (w.Groups[1].Value.Trim() != "\"" + url + "\"") return "the WebAccess privilege does not list exactly the current address";
            if (resJson.IndexOf("\"" + url + "\"", StringComparison.Ordinal) < 0) return "the visual's code does not call the current address";
            return null;
        }
    }
}
