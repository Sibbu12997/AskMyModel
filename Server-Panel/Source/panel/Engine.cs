// Ask My Model Control Panel - what Start, Stop, Check Status and Prepare visual do (no UI here).
// Runs the EXISTING Service bridge (node server.js), the EXISTING quick tunnel command and the EXISTING stamping
// tool from this install folder only. It never opens any other folder's .env.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace AskMyModel
{
    public sealed class Paths
    {
        // (1.4.0) AddressDir: the Ask My Model visual (the address typed in its Format pane), shipped as it is
        public readonly string AddressDir;
        public readonly string Root, Bridge, Env, EnvTemplate, Node, Cloudflared, StampTool, OriginalDir, StampedDir,
            Config, EnvBackups, Logs, BridgeLogDir, BridgeConsoleLog, TunnelLog, PanelLog, PullLog, InstallLog, StateFile,
            Manifest, ModelVerified, Backups, Docs, Licenses;
        public Paths(string root)
        {
            Root = root;
            Bridge = Path.Combine(root, "app", "bridge");
            Env = Path.Combine(Bridge, ".env");
            EnvTemplate = Path.Combine(Bridge, "service.env.example");
            Node = Path.Combine(root, "runtime", "node", "node.exe");
            Cloudflared = Path.Combine(root, "runtime", "cloudflared", "cloudflared.exe");
            StampTool = Path.Combine(root, "tools", "stamp-visual.js");
            OriginalDir = Path.Combine(root, "visual", "original");
            StampedDir = Path.Combine(root, "visual", "stamped");
            AddressDir = Path.Combine(root, "visual", "address");
            Config = Path.Combine(root, "config");
            EnvBackups = Path.Combine(Config, "backups");
            Logs = Path.Combine(root, "logs");
            BridgeLogDir = Path.Combine(Logs, "bridge");
            BridgeConsoleLog = Path.Combine(Logs, "bridge-console.log");
            TunnelLog = Path.Combine(Logs, "tunnel.log");
            PanelLog = Path.Combine(Logs, "panel.log");
            PullLog = Path.Combine(Logs, "model-download.log");
            InstallLog = Path.Combine(Logs, "install.log");
            StateFile = Path.Combine(Config, "running.txt");
            Manifest = Path.Combine(Config, "install-manifest.txt");
            ModelVerified = Path.Combine(Config, "model-verified.txt");
            Backups = Path.Combine(root, "backups");
            Docs = Path.Combine(root, "docs");
            Licenses = Path.Combine(root, "licenses");
        }
        public string OriginalPackage
        {
            get { return Directory.Exists(OriginalDir) ? Directory.GetFiles(OriginalDir, Approved.VisualGuid + ".1.24.0.0.pbiviz").FirstOrDefault() : null; }
        }
    }

    public static class Log
    {
        static readonly object Gate = new object();
        public static string File;
        public static void Write(string msg)
        {
            if (File == null) return;
            lock (Gate)
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(File));
                    var fi = new FileInfo(File);
                    if (fi.Exists && fi.Length > 2 * 1024 * 1024) { var old = File + ".1"; if (System.IO.File.Exists(old)) System.IO.File.Delete(old); System.IO.File.Move(File, old); }
                    System.IO.File.AppendAllText(File, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture) + "  " + Masker.Mask(msg) + Environment.NewLine);
                }
                catch { }
            }
        }
    }

    // A process this panel started: matched by PID + exact program path + start time, so a reused PID is never ours.
    public sealed class Tracked
    {
        public int Pid; public string Exe; public long StartTicks;
        public bool Alive
        {
            get
            {
                if (Pid <= 0) return false;
                var path = Native.ImagePath(Pid);
                if (path == null || !string.Equals(path, Exe, StringComparison.OrdinalIgnoreCase)) return false;
                var st = Native.StartTime(Pid);
                return st.HasValue && Math.Abs(st.Value.Ticks - StartTicks) < TimeSpan.TicksPerSecond;
            }
        }
        public static Tracked Of(Process p, string exe)
        {
            return new Tracked { Pid = p.Id, Exe = exe, StartTicks = p.StartTime.ToUniversalTime().Ticks };
        }
        public static Tracked OfPid(int pid, string exe)
        {
            var st = Native.StartTime(pid);
            return st.HasValue ? new Tracked { Pid = pid, Exe = exe, StartTicks = st.Value.Ticks } : null;
        }
        public override string ToString() { return Pid + "|" + Exe + "|" + StartTicks; }
        public static Tracked Parse(string s)
        {
            var p = s.Split('|'); if (p.Length != 3) return null;
            int pid; long t; if (!int.TryParse(p[0], out pid) || !long.TryParse(p[2], out t)) return null;
            return new Tracked { Pid = pid, Exe = p[1], StartTicks = t };
        }
    }

    public enum StepState { Waiting, Running, Ok, Failed, Skipped }
    public enum Overall { Stopped, Starting, Ready, Error, Failed, Stopping }

    public sealed class StepInfo { public int Index; public StepState State; public string Detail; }

    public sealed class Engine
    {
        public readonly Paths P;
        public Tracked Bridge, BridgeHost, Tunnel, Ollama;
        public bool OllamaStartedByPanel;
        public string PublicUrl;          // the address of the tunnel this panel runs (null when none)
        public string TunnelLogFile;      // this tunnel's own log file
        public int Port = 3220;
        public string OllamaUrl = "http://127.0.0.1:11434";
        public Overall State = Overall.Stopped;
        public string StateText = "Stopped";
        public event Action<StepInfo> Step;
        public event Action Changed;
        readonly object gate = new object();

        public static readonly string[] StepNames = {
            "Local AI (Ollama) is running",
            "AI model is the approved qwen3:4b-instruct",
            "The Ask My Model service is running on this PC",
            "Secure tunnel is running",
            "Public address received",
            "Address saved in the settings",
            "The public address answers",
        };

        public Engine(string root)
        {
            P = new Paths(root);
            Log.File = P.PanelLog;
            LoadState();
        }

        void Report(int i, StepState s, string d) { var h = Step; if (h != null) h(new StepInfo { Index = i, State = s, Detail = d }); }
        void SetState(Overall o, string text) { State = o; StateText = text; Log.Write("state: " + o + " - " + text); var h = Changed; if (h != null) h(); }

        // ------------------------------------------------------------------------------------------ state file
        void LoadState()
        {
            try
            {
                if (!File.Exists(P.StateFile)) return;
                foreach (var line in File.ReadAllLines(P.StateFile))
                {
                    var i = line.IndexOf('='); if (i < 0) continue;
                    var k = line.Substring(0, i); var v = line.Substring(i + 1);
                    if (k == "bridge") Bridge = Tracked.Parse(v);
                    else if (k == "bridgeHost") BridgeHost = Tracked.Parse(v);
                    else if (k == "tunnel") Tunnel = Tracked.Parse(v);
                    else if (k == "ollama") Ollama = Tracked.Parse(v);
                    else if (k == "ollamaStartedByPanel") OllamaStartedByPanel = v == "1";
                    else if (k == "url" && TunnelLog.IsQuickTunnelUrl(v)) PublicUrl = v;
                    else if (k == "port") { int pt; if (int.TryParse(v, out pt) && pt > 0 && pt < 65536) Port = pt; }
                    else if (k == "tunnelLog") TunnelLogFile = v;
                }
                if (Bridge != null && !Bridge.Alive) Bridge = null;
                if (BridgeHost != null && !BridgeHost.Alive) BridgeHost = null;
                if (Tunnel != null && !Tunnel.Alive) { Tunnel = null; PublicUrl = null; }
                if (Ollama != null && !Ollama.Alive) { Ollama = null; OllamaStartedByPanel = false; }
            }
            catch (Exception e) { Log.Write("state file not read: " + e.Message); }
        }

        void SaveState()
        {
            try
            {
                Directory.CreateDirectory(P.Config);
                var sb = new StringBuilder();
                if (Bridge != null) sb.AppendLine("bridge=" + Bridge);
                if (BridgeHost != null) sb.AppendLine("bridgeHost=" + BridgeHost);
                if (Tunnel != null) sb.AppendLine("tunnel=" + Tunnel);
                if (Ollama != null) sb.AppendLine("ollama=" + Ollama);
                sb.AppendLine("ollamaStartedByPanel=" + (OllamaStartedByPanel ? "1" : "0"));
                if (PublicUrl != null) sb.AppendLine("url=" + PublicUrl);
                sb.AppendLine("port=" + Port);
                if (TunnelLogFile != null) sb.AppendLine("tunnelLog=" + TunnelLogFile);
                File.WriteAllText(P.StateFile, sb.ToString());
            }
            catch (Exception e) { Log.Write("state file not saved: " + e.Message); }
        }

        // ------------------------------------------------------------------------------------------ helpers
        public static string Http(string url, int timeoutMs)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Timeout = timeoutMs; req.ReadWriteTimeout = timeoutMs; req.UserAgent = "Ask-My-Model-ControlPanel/" + Approved.PackageVersion;
            req.AllowAutoRedirect = false;
            // this PC's own services never go through a proxy; the public address uses the PC's normal proxy settings
            if (req.RequestUri.IsLoopback) req.Proxy = null;
            else if (req.Proxy != null) req.Proxy.Credentials = CredentialCache.DefaultCredentials;   // a company proxy that needs sign-in
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                return sr.ReadToEnd();
        }

        public static bool PingOk(string body)
        {
            return body != null && Regex.IsMatch(body, "\"ok\"\\s*:\\s*true") && body.Contains("\"version\":\"" + Approved.PcServiceVersion + "\"");
        }

        string TryHttp(string url, int timeoutMs) { try { return Http(url, timeoutMs); } catch { return null; } }

        // runs a short program and returns (exit code, output); used for the bridge's own check-config.js
        public static Tuple<int, string> Run(string exe, string args, string cwd, int timeoutMs) { return Run(exe, args, cwd, timeoutMs, true); }
        public static Tuple<int, string> Run(string exe, string args, string cwd, int timeoutMs, bool withErrors)
        {
            var psi = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = cwd,
                RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            using (var p = Process.Start(psi))
            {
                var o = p.StandardOutput.ReadToEndAsync(); var e = p.StandardError.ReadToEndAsync();
                if (!p.WaitForExit(timeoutMs)) { try { p.Kill(); } catch { } return Tuple.Create(-1, "timed out"); }
                p.WaitForExit();
                return Tuple.Create(p.ExitCode, (withErrors ? o.Result + e.Result : o.Result).Trim());
            }
        }

        static string Q(string s) { return "\"" + s + "\""; }

        public string ReadEnv(string key, string fallback)
        {
            try { var v = EnvEditor.ValueOf(EnvFile.ReadText(P.Env), key); return string.IsNullOrEmpty(v) ? fallback : v; }
            catch { return fallback; }
        }

        public static string OllamaModelsDir()
        {
            var d = Environment.GetEnvironmentVariable("OLLAMA_MODELS")
                ?? Environment.GetEnvironmentVariable("OLLAMA_MODELS", EnvironmentVariableTarget.User)
                ?? Environment.GetEnvironmentVariable("OLLAMA_MODELS", EnvironmentVariableTarget.Machine);
            return string.IsNullOrEmpty(d) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".ollama", "models") : d;
        }

        public static string FindOllamaExe()
        {
            var c = new List<string> { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Ollama", "ollama.exe") };
            foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
                if (dir.Trim().Length > 0) { try { c.Add(Path.Combine(dir.Trim(), "ollama.exe")); } catch { } }
            return c.FirstOrDefault(File.Exists);
        }

        public string OllamaVersion()
        {
            var b = TryHttp(OllamaUrl.TrimEnd('/') + "/api/version", 3000);
            if (b == null) return null;
            var m = Regex.Match(b, "\"version\"\\s*:\\s*\"([^\"]+)\"");
            return m.Success ? m.Groups[1].Value : "unknown";
        }

        // ------------------------------------------------------------------------------------------ model
        // what the RUNNING Ollama serves for the model name: null = not there; else its details (they include the weights blob)
        // what the RUNNING Ollama serves for the model: (404 -> "missing"), (other failure -> null), else its details
        public string OllamaShow()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(OllamaUrl.TrimEnd('/') + "/api/show");
                req.Method = "POST"; req.ContentType = "application/json"; req.Timeout = 20000; req.Proxy = null;
                var body = Encoding.UTF8.GetBytes("{\"model\":\"" + Approved.ModelName + "\",\"name\":\"" + Approved.ModelName + "\"}");
                using (var rs = req.GetRequestStream()) rs.Write(body, 0, body.Length);
                using (var resp = (HttpWebResponse)req.GetResponse()) using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) return sr.ReadToEnd();
            }
            catch (WebException w)
            {
                var r = w.Response as HttpWebResponse;
                return r != null && r.StatusCode == HttpStatusCode.NotFound ? "missing" : null;
            }
            catch { return null; }
        }

        string showBlob;   // the weights file the running Ollama uses (from its Modelfile FROM line), when shown

        public string ModelProblem()
        {
            showBlob = null;
            bool confirmedByOllama = false;
            // 1. the running Ollama must serve exactly the approved weights under this name
            if (OllamaVersion() != null)
            {
                var show = OllamaShow();
                if (show == "missing") return "The AI model qwen3:4b-instruct is not downloaded yet. Select Download AI model.";
                if (show != null)
                {
                    // its Modelfile names the weights blob (FROM ...sha256-<digest>); when this Ollama version shows none, step 2 decides
                    var digests = Regex.Matches(show, "sha256[-:]([0-9a-f]{64})").Cast<Match>().Select(m => m.Groups[1].Value).ToList();
                    if (digests.Count > 0 && !digests.Contains(Approved.ModelLayers[0][1].Substring(7)))
                        return "The installed qwen3:4b-instruct is not the approved version (its weights differ). Contact your administrator.";
                    confirmedByOllama = digests.Count > 0;
                    var from = Regex.Match(show, "FROM ([^\\r\\n\"]+sha256-" + Approved.ModelLayers[0][1].Substring(7) + ")");
                    if (from.Success) { var f = from.Groups[1].Value.Replace("\\\\", "\\").Trim(); if (File.Exists(f)) showBlob = f; }
                }
            }
            // 2. its files: every layer of the manifest, and the weights file's size
            var dir = OllamaModelsDir(); var mf = ModelCheck.ManifestPath(dir);
            if (!File.Exists(mf))
            {
                if (confirmedByOllama && showBlob != null) return BlobSizeProblem(showBlob);   // Ollama keeps its models elsewhere: its own answer decides
                return "The AI model qwen3:4b-instruct is not downloaded yet. Select Download AI model.";
            }
            var diff = ModelCheck.Compare(File.ReadAllText(mf));
            if (diff != null) return "The installed qwen3:4b-instruct is not the approved version (" + diff + "). Contact your administrator.";
            return BlobSizeProblem(showBlob ?? ModelCheck.BlobPath(dir));
        }

        static string BlobSizeProblem(string blobPath)
        {
            var blob = new FileInfo(blobPath);
            return !blob.Exists || blob.Length != Approved.ModelWeightsBytes ? "The AI model file is missing or incomplete. Select Download AI model." : null;
        }

        // full SHA-256 of the weights file, once (remembered by size and date)
        public string VerifyModelFile(Action<int> percent)
        {
            var blob = new FileInfo(showBlob ?? ModelCheck.BlobPath(OllamaModelsDir()));
            var stamp = blob.Length + "|" + blob.LastWriteTimeUtc.Ticks + "|ok";
            try { if (File.Exists(P.ModelVerified) && File.ReadAllText(P.ModelVerified).Trim() == stamp) return null; } catch { }
            using (var sha = SHA256.Create())
            using (var fs = new FileStream(blob.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 20))
            {
                var buf = new byte[1 << 20]; long done = 0; int n, last = -1;
                while ((n = fs.Read(buf, 0, buf.Length)) > 0)
                {
                    sha.TransformBlock(buf, 0, n, null, 0); done += n;
                    var pc = (int)(done * 100 / blob.Length); if (pc != last && percent != null) { percent(pc); last = pc; }
                }
                sha.TransformFinalBlock(buf, 0, 0);
                var hex = "sha256:" + BitConverter.ToString(sha.Hash).Replace("-", "").ToLowerInvariant();
                if (hex != Approved.ModelLayers[0][1]) return "The AI model file does not match the approved model (its checksum differs). Download it again.";
            }
            try { Directory.CreateDirectory(P.Config); File.WriteAllText(P.ModelVerified, stamp); } catch { }
            return null;
        }

        // ollama pull, with its output in logs\model-download.log; percent from its progress lines
        public string DownloadModel(Action<string> progress, CancellationToken ct)
        {
            var exe = FindOllamaExe();
            if (exe == null) return "Ollama is not installed. Install it from ollama.com/download, then try again.";
            if (OllamaVersion() == null) { var s = StartOllama(); if (s != null) return s; }
            var failed = Pull(exe, Approved.ModelName, progress, ct);
            if (failed != null) return failed;
            // the search model: a failure here stops nothing (the service works without it), it is only said in the log
            failed = Pull(exe, Approved.SearchModel, progress, ct);
            var sm = ModelCheck.SearchManifestPath(OllamaModelsDir());
            if (failed != null) Log.Write("search model: " + failed);
            else if (File.Exists(sm) && Sha256File(sm) != Approved.SearchModelDigest) Log.Write("search model: not the tested version");
            if (ct.IsCancellationRequested) return "Download cancelled.";
            var problem = ModelProblem();
            if (problem != null) return problem;
            if (progress != null) progress("Checking the downloaded model file...");
            problem = VerifyModelFile(pc => { if (progress != null) progress("Checking the downloaded model file: " + pc + "%"); });
            Log.Write("model download finished: " + (problem ?? "verified"));
            return problem;
        }

        string Pull(string exe, string model, Action<string> progress, CancellationToken ct)
        {
            Log.Write("model download started: " + model);
            var psi = new ProcessStartInfo(exe, "pull " + model) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            using (var p = Process.Start(psi))
            using (var log = new StreamWriter(P.PullLog, model != Approved.ModelName, Encoding.UTF8))
            {
                Action<StreamReader> pump = sr => { try { Pump(sr, log, progress); } catch { } };
                var t1 = new Thread(() => pump(p.StandardOutput)) { IsBackground = true }; t1.Start();
                var t2 = new Thread(() => pump(p.StandardError)) { IsBackground = true }; t2.Start();
                bool cancelled = false;
                while (!p.WaitForExit(500)) if (ct.IsCancellationRequested) { try { p.Kill(); } catch { } cancelled = true; break; }
                t1.Join(5000); t2.Join(5000);                 // readers finish before the process and log are closed
                if (cancelled) return "Download cancelled.";
                return p.ExitCode != 0 ? "The model download did not finish (see Logs > Model download)." : null;
            }
        }

        // one reader of ollama pull's output: lines to the log, percentages to the progress text
        static void Pump(StreamReader sr, StreamWriter log, Action<string> progress)
        {
            int n; var sb = new StringBuilder(); var buf = new char[512];
            while ((n = sr.Read(buf, 0, buf.Length)) > 0)
            {
                sb.Append(buf, 0, n);
                var t = sb.ToString(); var cut = Math.Max(t.LastIndexOf('\r'), t.LastIndexOf('\n'));
                if (cut < 0) continue;
                var chunk = Regex.Replace(t.Substring(0, cut), "\u001b\\[[0-9;?]*[A-Za-z]", "");
                sb.Remove(0, cut + 1);
                foreach (var line in chunk.Split('\r', '\n').Where(l => l.Trim().Length > 0))
                {
                    lock (log) log.WriteLine(line.Trim());
                    var m = Regex.Match(line, @"(\d{1,3})%");
                    if (m.Success && progress != null) progress("Downloading AI model: " + m.Groups[1].Value + "%");
                }
            }
        }

        string StartOllama()
        {
            var exe = FindOllamaExe();
            if (exe == null) return "Ollama is not installed. Install it from ollama.com/download (the panel's Help has the link), then select Start again.";
            var p = Process.Start(new ProcessStartInfo(exe, "serve") { UseShellExecute = false, CreateNoWindow = true });
            Ollama = Tracked.Of(p, exe); OllamaStartedByPanel = true; SaveState();
            Log.Write("Ollama started by the panel (pid " + p.Id + ")");
            for (int i = 0; i < 60; i++) { if (OllamaVersion() != null) return null; Thread.Sleep(500); }
            return "Ollama did not start within 30 seconds.";
        }

        // ------------------------------------------------------------------------------------------ Start
        public void StartAll(CancellationToken ct, Action<string> progress)
        {
            lock (gate)
            {
                SetState(Overall.Starting, "Starting...");
                for (int i = 0; i < StepNames.Length; i++) Report(i, StepState.Waiting, "");
                try
                {
                    if (!File.Exists(P.Env)) { Fail(2, "This install has no settings file (.env). Run Ask-My-Model-PC-Setup.exe again."); return; }
                    OllamaUrl = ReadEnv("ASKMYMODEL_OLLAMA_URL", OllamaUrl);
                    // 1. Ollama
                    Report(0, StepState.Running, "Checking...");
                    var ver = OllamaVersion();
                    if (ver == null) { var s = StartOllama(); if (s != null) { Fail(0, s); return; } ver = OllamaVersion(); }
                    Report(0, StepState.Ok, "Ollama " + ver + (OllamaStartedByPanel ? " (started by this panel)" : ""));
                    if (ct.IsCancellationRequested) return;
                    // 2. model
                    Report(1, StepState.Running, "Checking...");
                    var mp = ModelProblem();
                    if (mp != null) { Fail(1, mp); return; }
                    var vp = VerifyModelFile(pc => Report(1, StepState.Running, "Checking the model file (first time only): " + pc + "%"));
                    if (vp != null) { Fail(1, vp); return; }
                    Report(1, StepState.Ok, Approved.ModelName + " - matches the approved model");
                    if (ct.IsCancellationRequested) return;
                    // 3. bridge
                    Report(2, StepState.Running, "Starting...");
                    var b = StartBridge(ct); if (b != null) { Fail(2, b); return; }
                    Report(2, StepState.Ok, "Version " + Approved.PcServiceVersion + " on port " + Port + " (only this PC can reach it)");
                    if (ct.IsCancellationRequested) return;
                    // 4-5. tunnel and its address
                    var t = StartTunnel(ct); if (t != null) return;          // StartTunnel reports its own failure
                    if (ct.IsCancellationRequested) return;
                    // 6. .env
                    Report(5, StepState.Running, "Saving...");
                    try
                    {
                        var r = EnvFile.SetValue(P.Env, Approved.PublicUrlKey, PublicUrl, P.EnvBackups, 20);
                        Log.Write(Approved.PublicUrlKey + (r.Changed ? " updated (" + (string.IsNullOrEmpty(r.OldValue) ? "empty" : r.OldValue) + " -> " + PublicUrl + "), backup in config\\backups" : " already " + PublicUrl));
                        Report(5, StepState.Ok, r.Changed ? "Updated (backup kept in config\\backups)" : "Already up to date");
                    }
                    catch (Exception e) { Fail(5, "The address was NOT saved; your settings file is unchanged (" + e.Message + ")."); return; }
                    // 7. end to end
                    Report(6, StepState.Running, "Checking " + PublicUrl + " ...");
                    string body = null;
                    for (int i = 0; i < 30 && !ct.IsCancellationRequested; i++)
                    {
                        body = TryHttp(PublicUrl + "/ping", 8000);
                        if (PingOk(body)) break;
                        Thread.Sleep(2000);
                    }
                    if (!PingOk(body)) { Fail(6, "The public address does not answer yet. The tunnel is still running: wait a minute and select Check Status, or Stop and Start again."); return; }
                    Report(6, StepState.Ok, "Answered from the internet");
                    SetState(Overall.Ready, "Ready");
                }
                catch (Exception e) { Log.Write("start error: " + e); SetState(Overall.Failed, "Failed: " + e.Message); }
            }
        }

        void Fail(int step, string msg) { Report(step, StepState.Failed, msg); Log.Write("step " + (step + 1) + " failed: " + msg); SetState(Overall.Failed, "Failed: " + msg); }

        string StartBridge(CancellationToken ct)
        {
            if (((Bridge != null && Bridge.Alive) || (BridgeHost != null && BridgeHost.Alive)) && PingOk(TryHttp("http://127.0.0.1:" + Port + "/ping", 3000))) return null;   // already ours and answering
            if (Bridge != null || BridgeHost != null) StopBridge();                                                        // ours but not answering
            if (!File.Exists(P.Node)) return "The Node.js runtime is missing from this install. Run Ask-My-Model-PC-Setup.exe again (Repair).";
            // the bridge's own settings check (its existing script); secrets are never printed by it
            var mode = Run(P.Node, Q(Path.Combine(P.Bridge, "scripts", "check-config.js")) + " --get mode", P.Bridge, 30000, false);
            if (mode.Item1 != 0 || mode.Item2.Trim() != "service")
            {
                var full = Run(P.Node, Q(Path.Combine(P.Bridge, "scripts", "check-config.js")), P.Bridge, 30000);
                return "The service's settings are not valid:\r\n" + Masker.Mask(full.Item2);
            }
            var port = Run(P.Node, Q(Path.Combine(P.Bridge, "scripts", "check-config.js")) + " --get port", P.Bridge, 30000, false);
            int pn; if (port.Item1 != 0 || !int.TryParse(port.Item2.Trim(), out pn) || pn < 1 || pn > 65535) return "The service's port setting could not be read.";
            Port = pn;
            // the port must be free: another program (for example another Ask My Model service) must never be taken over
            if (TryHttp("http://127.0.0.1:" + Port + "/ping", 2000) != null || PortBusy(Port))
                return "Port " + Port + " on this PC is already used by another program (perhaps another Ask My Model service). Close it, or restart the PC, then select Start.";
            Directory.CreateDirectory(P.BridgeLogDir);
            RotateIfLarge(P.BridgeConsoleLog, 5);
            var cmd = Path.Combine(Environment.SystemDirectory, "cmd.exe");
            var args = "/d /s /c \"" + Q(P.Node) + " server.js >> " + Q(P.BridgeConsoleLog) + " 2>&1\"";
            // logs go to this install's logs folder (a setting the bridge already reads from the environment); set on
            // this process so the child inherits it (ProcessStartInfo.EnvironmentVariables fails when PATH and Path both exist)
            Environment.SetEnvironmentVariable("ASKMYMODEL_LOG_DIR", P.BridgeLogDir);
            File.AppendAllText(P.BridgeConsoleLog, Environment.NewLine + "==== started " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + " ====" + Environment.NewLine);
            var host = Process.Start(new ProcessStartInfo(cmd, args) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = P.Bridge });
            BridgeHost = Tracked.Of(host, cmd); SaveState();          // recorded at once, so Stop can always find it
            Log.Write("bridge starting (host pid " + host.Id + ", port " + Port + ")");
            for (int i = 0; i < 90 && !ct.IsCancellationRequested; i++)
            {
                if (Bridge == null) FindBridgeNode(host.Id);
                if (PingOk(TryHttp("http://127.0.0.1:" + Port + "/ping", 2000)))
                {
                    // ready; if node was not identified, Stop still ends it through the host's process tree
                    Log.Write("bridge ready (node pid " + (Bridge != null ? Bridge.Pid.ToString() : "not identified; tracked through its host") + ")");
                    return null;
                }
                if (host.HasExited) break;
                Thread.Sleep(500);
            }
            var tail = Tail(P.BridgeConsoleLog, 6);
            StopBridge();
            return ct.IsCancellationRequested ? "Cancelled." : "The service did not start. Last lines of its log:\r\n" + tail;
        }

        void FindBridgeNode(int hostPid)
        {
            foreach (var c in Native.Descendants(hostPid))
                if (string.Equals(Native.ImagePath(c), P.Node, StringComparison.OrdinalIgnoreCase)) { Bridge = Tracked.OfPid(c, P.Node); SaveState(); return; }
        }

        static void RotateIfLarge(string file, int mb)
        {
            try { var fi = new FileInfo(file); if (fi.Exists && fi.Length > mb * 1024L * 1024L) { var old = file + ".1"; if (File.Exists(old)) File.Delete(old); File.Move(file, old); } } catch { }
        }

        static bool PortBusy(int port)
        {
            try { var l = new System.Net.Sockets.TcpListener(IPAddress.Loopback, port); l.Start(); l.Stop(); return false; }
            catch { return true; }
        }

        // a config file of our own: a user's %USERPROFILE%\.cloudflared\config.yml (from a named tunnel) must not
        // change this quick tunnel. It sets nothing but what the command line already says.
        string CloudflaredConfig()
        {
            var f = Path.Combine(P.Config, "cloudflared-quick-tunnel.yml");
            try { if (!File.Exists(f)) { Directory.CreateDirectory(P.Config); File.WriteAllText(f, "# Ask My Model quick tunnel: no named tunnel, no credentials\r\nno-autoupdate: true\r\n"); } } catch { }
            return f;
        }

        // returns null when the tunnel is up and PublicUrl is set; otherwise it has already reported the failure
        string StartTunnel(CancellationToken ct)
        {
            if (Tunnel != null && Tunnel.Alive && PublicUrl != null)
            {
                if (PingOk(TryHttp(PublicUrl + "/ping", 10000))) { Report(3, StepState.Ok, "Already running (one tunnel only)"); Report(4, StepState.Ok, PublicUrl); return null; }
                Log.Write("the running tunnel does not answer: replacing it"); StopTunnel();
            }
            Report(3, StepState.Running, "Starting...");
            if (!File.Exists(P.Cloudflared)) { Fail(3, "cloudflared.exe is missing from this install. Run Ask-My-Model-PC-Setup.exe again (Repair)."); return "x"; }
            // one tunnel only: any leftover tunnel started from THIS install is ended first (others are never touched)
            foreach (var pid in Native.ProcessesRunning(P.Cloudflared)) { Log.Write("ending a leftover tunnel of this install (pid " + pid + ")"); Native.Kill(pid); }
            Directory.CreateDirectory(P.Logs);
            // a fresh log for this tunnel only, so an older tunnel's address can never be read
            TunnelLogFile = P.TunnelLog;
            try { if (File.Exists(TunnelLogFile)) { var prev = TunnelLogFile + ".previous"; if (File.Exists(prev)) File.Delete(prev); File.Move(TunnelLogFile, prev); } }
            catch { }
            if (File.Exists(TunnelLogFile)) TunnelLogFile = Path.Combine(P.Logs, "tunnel-" + DateTime.UtcNow.Ticks + ".log");
            foreach (var old in new DirectoryInfo(P.Logs).GetFiles("tunnel-*.log").OrderByDescending(f => f.Name).Skip(3)) { try { old.Delete(); } catch { } }
            // the existing quick-tunnel command (start-tunnel.cmd), plus: no self-update, its own config, output to this install's log
            var args = "tunnel --no-autoupdate --config " + Q(CloudflaredConfig()) + " --loglevel info --logfile " + Q(TunnelLogFile) + " --url http://localhost:" + Port;
            var p = Process.Start(new ProcessStartInfo(P.Cloudflared, args) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = P.Logs });
            Tunnel = Tracked.Of(p, P.Cloudflared); PublicUrl = null; SaveState();
            Log.Write("tunnel started (pid " + p.Id + ")");
            Report(3, StepState.Ok, "Started");
            Report(4, StepState.Running, "Waiting for the address (up to 60 seconds)...");
            string url = null, text = "";
            var until = DateTime.UtcNow.AddSeconds(60);
            while (DateTime.UtcNow < until && !ct.IsCancellationRequested)
            {
                text = ReadShared(TunnelLogFile);
                url = TunnelLog.FindUrl(text);
                if (url != null || p.HasExited) break;
                Thread.Sleep(500);
            }
            if (url == null)
            {
                var err = TunnelLog.LastError(text);
                StopTunnel();
                if (ct.IsCancellationRequested) return "x";
                Fail(4, "No valid public address was received" + (p.HasExited ? " (the tunnel stopped)" : " within 60 seconds") + ". Your settings were not changed." + (err != null ? "\r\nTunnel said: " + Masker.Mask(err) : "") + "\r\nCheck the internet connection, then select Start again.");
                return "x";
            }
            // wait for the first live connection (up to 30 seconds more) so the end-to-end check is meaningful
            for (int i = 0; i < 60 && !TunnelLog.HasConnection(ReadShared(TunnelLogFile)) && !ct.IsCancellationRequested; i++) Thread.Sleep(500);
            PublicUrl = url; SaveState();
            Log.Write("tunnel address: " + url);
            Report(4, StepState.Ok, url);
            return null;
        }

        public static string ReadShared(string path)
        {
            try { using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var sr = new StreamReader(fs)) return sr.ReadToEnd(); }
            catch { return ""; }
        }

        public static string Tail(string path, int lines)
        {
            var all = ReadShared(path).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None);
            return string.Join("\r\n", all.Skip(Math.Max(0, all.Length - lines - 1)).Select(Masker.Mask)).Trim();
        }

        // ------------------------------------------------------------------------------------------ Stop
        void StopTunnel()
        {
            if (Tunnel != null && Tunnel.Alive) { Native.Kill(Tunnel.Pid); Log.Write("tunnel stopped (pid " + Tunnel.Pid + ")"); }
            Tunnel = null; PublicUrl = null; SaveState();
        }

        void StopBridge()
        {
            if (BridgeHost != null && BridgeHost.Alive && Bridge == null) FindBridgeNode(BridgeHost.Pid);
            if (Bridge != null && Bridge.Alive) { Native.Kill(Bridge.Pid); Log.Write("bridge stopped (pid " + Bridge.Pid + ")"); }
            if (BridgeHost != null && BridgeHost.Alive) Native.KillTree(BridgeHost.Pid, P.Root);   // and any node of this install under it
            Bridge = null; BridgeHost = null; SaveState();
        }

        public void StopAll()
        {
            lock (gate)
            {
                SetState(Overall.Stopping, "Stopping...");
                StopTunnel();
                StopBridge();
                if (OllamaStartedByPanel && Ollama != null && Ollama.Alive)
                {
                    // ollama serve and its model runner (same Ollama folder) - only because this panel started it
                    Native.KillTree(Ollama.Pid, Path.GetDirectoryName(Ollama.Exe));
                    Log.Write("Ollama stopped (it was started by this panel)");
                }
                Ollama = null; OllamaStartedByPanel = false; SaveState();
                for (int i = 0; i < StepNames.Length; i++) Report(i, StepState.Waiting, "");
                SetState(Overall.Stopped, "Stopped");
            }
        }

        // ------------------------------------------------------------------------------------------ periodic check
        // Quick health check (every 10 s while Ready, and on Check Status). Ready is only (re)given after the public
        // address itself has answered (remote = true); a local-only check can take Ready away but never give it.
        // (1.1.25, the owner's decision of 26 Nov 2026) The bridge alone stopped answering while everything else is up:
        // it is started again by itself, so viewers are back within seconds instead of waiting for someone to click
        // Start. The tunnel is not touched, so the public address (and every report's visual) stays as it is. At most
        // 3 times in 10 minutes: a bridge that keeps stopping is a fault to look at, not to hide.
        int autoRestarting;
        readonly List<DateTime> autoRestarts = new List<DateTime>();
        bool TryRestartBridge()
        {
            if (Interlocked.CompareExchange(ref autoRestarting, 1, 0) != 0) return true;   // one is running already
            try
            {
                var now = DateTime.UtcNow;
                autoRestarts.RemoveAll(t => (now - t).TotalMinutes > 10);
                if (autoRestarts.Count >= 3) { Log.Write("bridge not restarted by itself: it stopped 3 times in 10 minutes"); return false; }
                autoRestarts.Add(now);
                Log.Write("the bridge stopped answering: starting it again by itself (the tunnel and the address stay)");
                var failed = StartBridge(CancellationToken.None);
                if (failed != null) { Log.Write("automatic bridge restart failed: " + failed); return false; }
                Log.Write("bridge restarted by itself");
                return true;
            }
            catch (Exception x) { Log.Write("automatic bridge restart failed: " + x.Message); return false; }
            finally { Interlocked.Exchange(ref autoRestarting, 0); }
        }

        public string QuickCheck(bool remote)
        {
            if (State != Overall.Ready && State != Overall.Error) return null;
            if (Volatile.Read(ref autoRestarting) != 0) return null;   // (a restart is under way: nothing to judge yet)
            string problem = null;
            if (OllamaVersion() == null) problem = "Local AI (Ollama) stopped";
            else if (!((Bridge != null && Bridge.Alive) || (BridgeHost != null && BridgeHost.Alive)) || !PingOk(TryHttp("http://127.0.0.1:" + Port + "/ping", 3000)))
            {
                // (only from Ready, with the tunnel still up: after Stop, or with the tunnel gone, Start is the way back)
                var tunnelUp = Tunnel != null && Tunnel.Alive && PublicUrl != null;
                if (State == Overall.Ready && tunnelUp && TryRestartBridge() && PingOk(TryHttp("http://127.0.0.1:" + Port + "/ping", 3000))) problem = null;
                else problem = "The service stopped";
            }
            else if (Tunnel == null || !Tunnel.Alive || PublicUrl == null) problem = "The tunnel stopped (the public address no longer works)";
            else if (ReadEnv(Approved.PublicUrlKey, null) != PublicUrl) problem = "The settings file does not hold the current address";
            else if (remote && !PingOk(TryHttp(PublicUrl + "/ping", 10000))) problem = "The public address does not answer";
            if (problem != null && State == Overall.Ready) SetState(Overall.Error, "Error: " + problem + ". Select Start to recover.");
            else if (problem == null && remote && State == Overall.Error) SetState(Overall.Ready, "Ready");
            return problem;
        }

        // After the panel was closed with "keep running": take the running parts back, and say Ready only after a full check.
        public bool Adopt()
        {
            if ((Bridge == null && BridgeHost == null) || Tunnel == null || PublicUrl == null) return false;
            State = Overall.Error; StateText = "Checking the running Ask My Model...";
            var h = Changed; if (h != null) h();
            var problem = QuickCheck(true);
            if (problem != null) SetState(Overall.Error, "Error: " + problem + ". Select Start to recover.");
            return State == Overall.Ready;
        }

        // ------------------------------------------------------------------------------------------ visual
        public sealed class StampResult { public string Error, File, Version, Url; }

        public static string LastStampUrl(string stampedDir)
        {
            try { var m = Regex.Match(File.ReadAllText(Path.Combine(stampedDir, "last-stamp.json")), "\"url\"\\s*:\\s*\"([^\"]+)\""); return m.Success ? m.Groups[1].Value : null; }
            catch { return null; }
        }
        public static string LastStampVersion(string stampedDir)
        {
            try { var m = Regex.Match(File.ReadAllText(Path.Combine(stampedDir, "last-stamp.json")), "\"version\"\\s*:\\s*\"([^\"]+)\""); return m.Success ? m.Groups[1].Value : null; }
            catch { return null; }
        }

        public StampResult PrepareVisual()
        {
            var r = new StampResult();
            if (State != Overall.Ready || PublicUrl == null) { r.Error = "Start Ask My Model first: the visual is prepared for the current public address."; return r; }
            var envUrl = ReadEnv(Approved.PublicUrlKey, null);
            if (envUrl != PublicUrl) { r.Error = "The settings file does not hold the current address. Select Start again."; return r; }
            return Stamp(PublicUrl, "--env " + Q(P.Env));
        }

        // (1.1.27) the visual for an Ask My Model server's public address (the Servers window): made with the same tool and
        // the same checks, and kept here on this PC (visual\stamped); nothing of it goes to the server
        public StampResult PrepareVisualFor(string url)
        {
            if (string.IsNullOrEmpty(url) || !ServerRules.UrlRe.IsMatch(url)) return new StampResult { Error = "Not an https address: " + url };
            return Stamp(url.TrimEnd('/'), "--url " + Q(url.TrimEnd('/')));
        }

        // (the address the package is stamped with shadows the running bridge's own PublicUrl in here, on purpose)
        StampResult Stamp(string PublicUrl, string source)
        {
            var r = new StampResult();
            var orig = P.OriginalPackage;
            if (orig == null) { r.Error = "The original visual package is missing from this install. Run Ask-My-Model-PC-Setup.exe again (Repair)."; return r; }
            Directory.CreateDirectory(P.StampedDir);
            if (!File.Exists(P.Node) || !File.Exists(P.StampTool)) { r.Error = "Program files are missing from this install. Run Ask-My-Model-PC-Setup.exe again (Repair)."; return r; }
            var counter = Path.Combine(P.StampedDir, "last-stamp.json");
            var counterBefore = File.Exists(counter) ? File.ReadAllText(counter) : null;
            Action undoCounter = () => { try { if (counterBefore != null) File.WriteAllText(counter, counterBefore); else if (File.Exists(counter)) File.Delete(counter); } catch { } };
            var started = DateTime.UtcNow.AddSeconds(-2);
            // the existing stamping tool, with explicit paths (it never writes outside visual\stamped)
            var before = new HashSet<string>(Directory.GetFiles(P.StampedDir, "*.pbiviz"), StringComparer.OrdinalIgnoreCase);   // (what is new afterwards was made now: by its date an earlier one was taken for it, and deleted)
            var run = Run(P.Node, Q(P.StampTool) + " " + source + " --in " + Q(orig) + " --out " + Q(P.StampedDir), P.Root, 60000);
            Log.Write("stamp-visual: exit " + run.Item1 + ": " + run.Item2.Replace("\r", " ").Replace("\n", " "));
            var made = new DirectoryInfo(P.StampedDir).GetFiles("*.pbiviz").Select(f => f.FullName).Where(f => !before.Contains(f)).ToList();
            if (run.Item1 != 0 || made.Count != 1) { foreach (var f in made) TryDelete(f); undoCounter(); r.Error = "The visual could not be prepared: " + Masker.Mask(run.Item2); return r; }
            r.File = made[0];
            try
            {
                using (var zip = ZipFile.OpenRead(r.File))
                {
                    var res = zip.Entries.FirstOrDefault(e => Regex.IsMatch(e.FullName, @"^resources/[^/]+\.pbiviz\.json$"));
                    if (res == null) throw new InvalidDataException("the package has no visual description");
                    string json; using (var sr = new StreamReader(res.Open(), Encoding.UTF8)) json = sr.ReadToEnd();
                    var problem = StampCheck.Check(json, PublicUrl);
                    if (problem != null) throw new InvalidDataException(problem);
                    var v = Regex.Match(json, "\"version\"\\s*:\\s*\"(1\\.24\\.0\\.\\d+)\""); r.Version = v.Success ? v.Groups[1].Value : "?";
                }
            }
            catch (Exception e) { TryDelete(r.File); undoCounter(); r.Error = "The prepared visual failed its check and was removed: " + e.Message; r.File = null; return r; }
            r.Url = PublicUrl;
            // keep the last 10 packages here; older ones move to backups\visual (never deleted)
            var all = new DirectoryInfo(P.StampedDir).GetFiles("*.pbiviz").OrderByDescending(f => f.LastWriteTimeUtc).ToList();
            if (all.Count > 10)
            {
                var dest = Path.Combine(P.Backups, "visual"); Directory.CreateDirectory(dest);
                foreach (var f in all.Skip(10)) { try { var to = Path.Combine(dest, f.Name); if (File.Exists(to)) File.Delete(to); f.MoveTo(to); } catch { } }
            }
            Log.Write("visual prepared: " + Path.GetFileName(r.File) + " for " + PublicUrl);
            return r;
        }

        static void TryDelete(string f) { try { File.Delete(f); } catch { } }

        // ------------------------------------------------------------------------------------------ install integrity
        public static string Sha256File(string f)
        {
            using (var sha = SHA256.Create()) using (var fs = File.OpenRead(f)) return BitConverter.ToString(sha.ComputeHash(fs)).Replace("-", "").ToLowerInvariant();
        }

        // files changed since install (compared with config\install-manifest.txt): list of relative paths
        public List<string> ChangedFiles()
        {
            var changed = new List<string>();
            if (!File.Exists(P.Manifest)) { changed.Add("(install manifest missing)"); return changed; }
            foreach (var line in File.ReadAllLines(P.Manifest))
            {
                var i = line.IndexOf("  ", StringComparison.Ordinal); if (i != 64) continue;
                var hash = line.Substring(0, 64); var rel = line.Substring(66);
                var f = Path.Combine(P.Root, rel.Replace('/', '\\'));
                try { if (!File.Exists(f) || Sha256File(f) != hash) changed.Add(rel); } catch { changed.Add(rel); }
            }
            return changed;
        }

        public string InstalledVersion()
        {
            try { foreach (var l in File.ReadAllLines(Path.Combine(P.Config, "install.txt"))) if (l.StartsWith("version=", StringComparison.Ordinal)) return l.Substring(8); }
            catch { }
            return Approved.PackageVersion;
        }
    }
}
