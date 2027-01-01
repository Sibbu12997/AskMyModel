// Ask My Model - the Windows server's service program (Windows server kit, first made 18 Dec 2026).
//
// One small program, three jobs (no other program is needed to run Ask My Model as Windows services):
//
//   AskMyModel-Host.exe service <Name>
//       Run as a Windows service (installed by install.ps1): starts the program named in
//       <base>\config\services\<Name>.json (the AI service, the AI engine, a tunnel), restarts it when it stops,
//       writes its output to <base>\logs\<Name>\service.log (10 MB x 5 files), and stops it with the service
//       (a Windows job object: nothing it started is left running). Runs as the service's own low-privilege
//       account (NT SERVICE\<Name>); it can read only what that account may read.
//
//   AskMyModel-Host.exe agent
//       The "AskMyModel-Admin" service (LocalSystem): the Windows counterpart of the Linux kit's sudo rule. It takes
//       requests on the named pipe \\.\pipe\AskMyModel-Admin, which only SYSTEM, Administrators and the Control
//       Panel's two accounts (askadmin, askview) may open. It asks Windows which account is calling (never the
//       request), checks the action and its words against the fixed list, and runs the admin tool
//       (<base>\kit\askmymodel-admin.js) with that account's role. Nothing else can be run through it.
//
//   AskMyModel-Host.exe ssh --account askadmin|askview --key <base64>
//       What the SSH server runs for a Control Panel key (the key's command= in its authorized keys file, written
//       by the admin tool; the panel's accounts have no shell). It reads the panel's request (SSH_ORIGINAL_COMMAND
//       and standard input) and passes it to the agent; the answer comes back on standard output.
//
// Built by the kit's build script with the C# compiler of the .NET Framework 4 (present on Windows 10 1809+ and
// Windows Server 2019+); it uses nothing else.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[assembly: System.Reflection.AssemblyTitle("Ask My Model service host")]
[assembly: System.Reflection.AssemblyProduct("Ask My Model")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]
[assembly: System.Reflection.AssemblyInformationalVersion("1.0.0")]

namespace AskMyModel.Host
{
    public static class Program
    {
        public const string Version = "1.0.0";
        public const string PipeName = "AskMyModel-Admin";

        // the folder Ask My Model is installed in: the one above bin\ (this program is in <base>\bin)
        public static string Base
        {
            get
            {
                var bin = Path.GetDirectoryName(Path.GetFullPath(System.Reflection.Assembly.GetExecutingAssembly().Location));
                return Path.GetDirectoryName(bin);
            }
        }

        public static int Main(string[] args)
        {
            try
            {
                if (args.Length >= 2 && args[0] == "service") { ServiceBase.Run(new ChildService(args[1])); return 0; }
                if (args.Length == 1 && args[0] == "agent") { ServiceBase.Run(new AgentService()); return 0; }
                if (args.Length >= 1 && args[0] == "ssh") return SshClient.Run(args);
                if (args.Length == 1 && args[0] == "--version") { Console.WriteLine(Version); return 0; }
                if (args.Length >= 1 && args[0] == "--self-test") return SelfTest.Run();
#if HOSTTEST
                // (the kit's end-to-end test only: this build is never shipped)
                if (args.Length == 1 && args[0] == "agent-console") { new AgentService().TestRun(); return 0; }
#endif
                Console.Error.WriteLine("AskMyModel-Host " + Version + ": run by Windows services and the SSH server only (see the kit's README).");
                return 2;
            }
            catch (Exception e)
            {
                try { Console.Error.WriteLine("AskMyModel-Host: " + e.Message); } catch { }
                return 1;
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ the rules
    // What may pass between the SSH side and the agent. Kept in one place so both sides (and the tests) use the same.
    public static class Rules
    {
        // every action of the admin tool (askmymodel-admin.js keeps its own list too and checks again)
        public static readonly HashSet<string> Actions = new HashSet<string>(new[] {
            "status", "models", "remove-model", "ai-settings", "receive-definition", "tunnel-address", "use-tunnel-address",
            "set-public-url", "restart", "logs", "admin-key", "set-model", "upgrade-ollama", "receive-kit", "receive-sig",
            "update", "rollback", "backup", "trust-kit-key", "set-fixed-address", "use-fixed-address", "use-temporary-address",
            "use-web-address", "web-settings", "view-key", "access-list", "access-add", "access-remove", "access-rebuild", "visual-mode",
            "ai-engine", "ai-provider", "ai-key", "ai-test", "ai-profiles", "ai-profile-add", "ai-profile-edit", "ai-profile-delete", "ai-profile-use", "help" });
        // one word of a request: letters, digits and . _ : / @ = + - only (addresses, checksums, names, numbers)
        static readonly Regex Word = new Regex(@"^[A-Za-z0-9._:/@=+-]{1,300}$", RegexOptions.CultureInvariant);
        public static readonly Regex KeyB64 = new Regex(@"^[A-Za-z0-9+/=]{20,800}$", RegexOptions.CultureInvariant);
        public const long MaxInput = 524288000;   // a server kit at most (500 MB), as on Linux

        // the words of a request, or null when it isn't one: at most 4 words (action and 3 more), each a plain word
        public static string[] Split(string command)
        {
            if (command == null) return null;
            if (command.Length > 1300 || command.IndexOfAny(new[] { '\0', '\r', '\n', '"', '\'', '`', '|', '&', '<', '>', '^', '%', '!', ';', '(', ')', '$', '\\' }) >= 0) return null;
            var words = command.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            if (words.Length == 0) words = new[] { "help" };
            if (words.Length > 4) return null;
            foreach (var w in words) if (!Word.IsMatch(w)) return null;
            if (!Actions.Contains(words[0])) return null;
            return words;
        }

        // the role of the account calling the agent: Windows says who it is
        public static string RoleOf(WindowsIdentity id)
        {
            if (id == null) return null;
#if HOSTTEST
            var test = Environment.GetEnvironmentVariable("ASKMYMODEL_TEST_ROLE");
            if (!string.IsNullOrEmpty(test)) return test == "none" ? null : test;
#endif
            var name = id.Name ?? "";
            var user = name.Contains("\\") ? name.Substring(name.LastIndexOf('\\') + 1) : name;
            if (string.Equals(user, "askadmin", StringComparison.OrdinalIgnoreCase) && SameMachine(name)) return "admin";
            if (string.Equals(user, "askview", StringComparison.OrdinalIgnoreCase) && SameMachine(name)) return "viewer";
            if (id.IsSystem) return "console";
            var p = new WindowsPrincipal(id);
            if (p.IsInRole(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null))) return "console";
            return null;
        }
        // (a domain account called askadmin is not the server's own one)
        static bool SameMachine(string name)
        {
            if (!name.Contains("\\")) return false;
            return string.Equals(name.Substring(0, name.IndexOf('\\')), Environment.MachineName, StringComparison.OrdinalIgnoreCase);
        }
    }

    // ------------------------------------------------------------------------------------------------ service host
    // <base>\config\services\<Name>.json: { "exe": "...", "args": ["..."], "cwd": "...", "env": {"K":"V"},
    //   "envFile": "<file of KEY=value lines>" (optional, e.g. the tunnel token), "restartSec": 5 }
    public sealed class ServiceConfig
    {
        public string Exe = "", Cwd = "", EnvFile = "";
        public List<string> Args = new List<string>();
        public Dictionary<string, string> Env = new Dictionary<string, string>();
        public int RestartSec = 5;

        public static ServiceConfig Load(string file)
        {
            var j = MiniJson.Parse(File.ReadAllText(file, Encoding.UTF8)) as Dictionary<string, object>;
            if (j == null) throw new InvalidDataException("not a settings object");
            var c = new ServiceConfig();
            c.Exe = Str(j, "exe"); c.Cwd = Str(j, "cwd"); c.EnvFile = Str(j, "envFile");
            object o;
            if (j.TryGetValue("args", out o) && o is List<object>) foreach (var a in (List<object>)o) c.Args.Add(Convert.ToString(a));
            if (j.TryGetValue("env", out o) && o is Dictionary<string, object>) foreach (var kv in (Dictionary<string, object>)o) c.Env[kv.Key] = Convert.ToString(kv.Value);
            if (j.TryGetValue("restartSec", out o) && o is double) c.RestartSec = Math.Max(1, Math.Min(600, (int)(double)o));
            if (!Path.IsPathRooted(c.Exe) || !File.Exists(c.Exe)) throw new FileNotFoundException("the program to run is missing: " + c.Exe);
            return c;
        }
        static string Str(Dictionary<string, object> j, string k) { object o; return j.TryGetValue(k, out o) && o != null ? Convert.ToString(o) : ""; }

        // a Windows command line from the words (the standard quoting rules programs read their arguments by)
        public static string Quote(string a)
        {
            if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
            var sb = new StringBuilder("\"");
            int bs = 0;
            foreach (var ch in a)
            {
                if (ch == '\\') { bs++; continue; }
                if (ch == '"') { sb.Append('\\', bs * 2 + 1); sb.Append('"'); bs = 0; continue; }
                sb.Append('\\', bs); bs = 0; sb.Append(ch);
            }
            sb.Append('\\', bs * 2); sb.Append('"');
            return sb.ToString();
        }
        public static Dictionary<string, string> ReadEnvFile(string file)
        {
            var d = new Dictionary<string, string>();
            foreach (var raw in File.ReadAllLines(file))
            {
                var line = raw.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                var i = line.IndexOf('=');
                if (i <= 0) continue;
                var k = line.Substring(0, i).Trim();
                if (Regex.IsMatch(k, "^[A-Z][A-Z0-9_]{0,63}$")) d[k] = line.Substring(i + 1).Trim();
            }
            return d;
        }
    }

    // A log file that rolls over at 10 MB (service.log, service.1.log ... service.4.log).
    public sealed class RollingLog
    {
        readonly string file; readonly object gate = new object();
        public const long MaxBytes = 10L * 1024 * 1024; public const int Keep = 5;
        public RollingLog(string file) { this.file = file; Directory.CreateDirectory(Path.GetDirectoryName(file)); }
        public void Line(string text)
        {
            lock (gate)
            {
                try
                {
                    var fi = new FileInfo(file);
                    if (fi.Exists && fi.Length > MaxBytes) Roll();
                    File.AppendAllText(file, DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") + " " + text + "\r\n", new UTF8Encoding(false));
                }
                catch { /* a full disk must not stop the service */ }
            }
        }
        void Roll()
        {
            var dir = Path.GetDirectoryName(file); var stem = Path.GetFileNameWithoutExtension(file);
            var last = Path.Combine(dir, stem + "." + (Keep - 1) + ".log");
            if (File.Exists(last)) File.Delete(last);
            for (int i = Keep - 2; i >= 1; i--)
            {
                var f = Path.Combine(dir, stem + "." + i + ".log");
                if (File.Exists(f)) File.Move(f, Path.Combine(dir, stem + "." + (i + 1) + ".log"));
            }
            File.Move(file, Path.Combine(dir, stem + ".1.log"));
        }
    }

    public sealed class ChildService : ServiceBase
    {
        readonly string name; Thread worker; volatile bool stopping; Process child; IntPtr job = IntPtr.Zero;
        volatile bool canAsk; RollingLog log; readonly ManualResetEvent stopped = new ManualResetEvent(false);

        public ChildService(string name)
        {
            if (!Regex.IsMatch(name ?? "", "^AskMyModel-[A-Za-z]{2,30}$")) throw new ArgumentException("not an Ask My Model service name");
            this.name = name; ServiceName = name; CanStop = true; CanShutdown = true; AutoLog = false;
        }

        protected override void OnStart(string[] args)
        {
            log = new RollingLog(Path.Combine(Program.Base, "logs", name, "service.log"));
            job = Native.KillOnCloseJob();
            worker = new Thread(Loop) { IsBackground = true, Name = "child" };
            worker.Start();
        }

        void Loop()
        {
            int quick = 0;
            while (!stopping)
            {
                var started = DateTime.UtcNow;
                try
                {
                    var cfg = ServiceConfig.Load(Path.Combine(Program.Base, "config", "services", name + ".json"));
                    var psi = new ProcessStartInfo(cfg.Exe, string.Join(" ", cfg.Args.Select(ServiceConfig.Quote)))
                    {
                        UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                        RedirectStandardInput = true, WorkingDirectory = string.IsNullOrEmpty(cfg.Cwd) ? Path.GetDirectoryName(cfg.Exe) : cfg.Cwd,
                        StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
                    };
                    foreach (var kv in cfg.Env) psi.EnvironmentVariables[kv.Key] = kv.Value;
                    // (a secret such as the tunnel token: read from its file by this service's own account, put only
                    // into the program's environment, never on its command line or in the log)
                    if (!string.IsNullOrEmpty(cfg.EnvFile)) foreach (var kv in ServiceConfig.ReadEnvFile(cfg.EnvFile)) psi.EnvironmentVariables[kv.Key] = kv.Value;
                    // the run marker: the admin tool reads a tunnel's address from its CURRENT run only
                    log.Line("=== AskMyModel-Host " + Program.Version + ": starting " + name + " (run " + Guid.NewGuid().ToString("N").Substring(0, 12) + ")");
                    // the AI service can be asked to stop, so it finishes the questions it is answering and saves its
                    // sign-ins: its input stays open, and it says when it listens (an older release never does: ended as before)
                    canAsk = false;
                    var asks = string.Equals(Path.GetFileName(cfg.Exe), "node.exe", StringComparison.OrdinalIgnoreCase);
                    if (asks) psi.EnvironmentVariables["ASKMYMODEL_HOST_STDIN"] = "1";
                    child = new Process { StartInfo = psi, EnableRaisingEvents = true };
                    child.OutputDataReceived += (s, e) => { if (e.Data != null) { if (asks && e.Data == "host_stop_ready") canAsk = true; log.Line(e.Data); } };
                    child.ErrorDataReceived += (s, e) => { if (e.Data != null) log.Line(e.Data); };
                    child.Start();
                    if (job != IntPtr.Zero) Native.AssignProcessToJobObject(job, child.Handle);
                    if (!asks) child.StandardInput.Close();
                    child.BeginOutputReadLine(); child.BeginErrorReadLine();
                    child.WaitForExit();
                    log.Line("=== " + name + " ended with " + child.ExitCode);
                }
                catch (Exception e) { log.Line("=== " + name + " could not start: " + e.Message); }
                if (stopping) break;
                // restarts: after its restart time; when it keeps failing within a minute, waiting longer each time
                quick = (DateTime.UtcNow - started).TotalSeconds < 60 ? Math.Min(quick + 1, 6) : 0;
                var cfgWait = 5;
                try { cfgWait = ServiceConfig.Load(Path.Combine(Program.Base, "config", "services", name + ".json")).RestartSec; } catch { }
                var wait = Math.Min(600, cfgWait * (1 << quick));
                if (stopped.WaitOne(TimeSpan.FromSeconds(wait))) break;
            }
        }

        protected override void OnStop() { try { RequestAdditionalTime(40000); } catch { } Halt(20000); }
        protected override void OnShutdown() { Halt(4000); }   // (Windows itself gives a shutdown only a few seconds)
        // Asks the program to stop on its input and waits for it; true when it ended
        public static bool Ask(Process p, int waitMs)
        {
            try { var word = Encoding.ASCII.GetBytes("stop\n"); p.StandardInput.BaseStream.Write(word, 0, word.Length); p.StandardInput.BaseStream.Flush(); return p.WaitForExit(waitMs); } catch { return false; }
        }
        void Halt(int askMs)
        {
            stopping = true; stopped.Set();
            if (canAsk) try { if (child != null && !child.HasExited) Ask(child, askMs); } catch { }
            try { if (child != null && !child.HasExited) { child.Kill(); child.WaitForExit(15000); } } catch { }
            if (job != IntPtr.Zero) { Native.CloseHandle(job); job = IntPtr.Zero; }   // anything it started goes too
            try { log.Line("=== " + name + " stopped"); } catch { }
        }
    }

    static class Native
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int len);
        [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
        [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_BASIC_LIMIT_INFORMATION { public long a, b; public uint LimitFlags; public UIntPtr c, d; public uint e; public UIntPtr f; public uint g, h; }
        [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong a, b, c, d, e, f; }
        [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION { public JOBOBJECT_BASIC_LIMIT_INFORMATION Basic; public IO_COUNTERS Io; public UIntPtr a, b, c, d; }
        public static IntPtr KillOnCloseJob()
        {
            var job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return IntPtr.Zero;
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.Basic.LimitFlags = 0x2000;   // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)));
            return job;
        }
    }

    // ------------------------------------------------------------------------------------------------ the pipe
    // Frames on the pipe: a 1-byte kind and a 4-byte length (little endian), then that many bytes.
    //   client -> agent:  'H' header (UTF-8 lines: "key <base64>", then one line per word), 'I' input bytes (any
    //                     number of frames), 'E' end of input (empty)
    //   agent -> client:  'O' standard output bytes, 'R' standard error bytes, 'X' the exit code (4 bytes) last
    public static class Frames
    {
        public static void Write(Stream s, char kind, byte[] data, int count)
        {
            var head = new byte[5]; head[0] = (byte)kind; BitConverter.GetBytes(count).CopyTo(head, 1);
            s.Write(head, 0, 5); if (count > 0) s.Write(data, 0, count); s.Flush();
        }
        // null at the end of the stream
        public static Tuple<char, byte[]> Read(Stream s, int maxLen)
        {
            var head = ReadExactly(s, 5); if (head == null) return null;
            var len = BitConverter.ToInt32(head, 1);
            if (len < 0 || len > maxLen) throw new InvalidDataException("frame too large");
            var body = len == 0 ? new byte[0] : ReadExactly(s, len);
            if (body == null) return null;
            return Tuple.Create((char)head[0], body);
        }
        static byte[] ReadExactly(Stream s, int n)
        {
            var b = new byte[n]; int got = 0;
            while (got < n) { var r = s.Read(b, got, n - got); if (r <= 0) return null; got += r; }
            return b;
        }
    }

    public sealed class AgentService : ServiceBase
    {
        volatile bool stopping; Thread listener; RollingLog log;
        public AgentService() { ServiceName = "AskMyModel-Admin"; CanStop = true; CanShutdown = true; AutoLog = false; }

        protected override void OnStart(string[] args)
        {
            log = new RollingLog(Path.Combine(Program.Base, "secure", "agent.log"));
            listener = new Thread(Listen) { IsBackground = true, Name = "pipe" };
            listener.Start();
        }
        protected override void OnStop() { stopping = true; Poke(); }
#if HOSTTEST
        public void TestRun() { log = new RollingLog(Path.Combine(Program.Base, "secure", "agent.log")); Listen(); }
#endif
        protected override void OnShutdown() { stopping = true; Poke(); }
        static void Poke() { try { using (var c = new NamedPipeClientStream(".", Program.PipeName, PipeDirection.InOut)) c.Connect(500); } catch { } }

        // who may open the pipe: SYSTEM, Administrators and the panel's two accounts (when they exist); nobody else
        public static PipeSecurity Security()
        {
            var ps = new PipeSecurity();
            ps.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
            ps.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
            foreach (var acct in new[] { "askadmin", "askview" })
            {
                try
                {
                    var sid = (SecurityIdentifier)new NTAccount(Environment.MachineName, acct).Translate(typeof(SecurityIdentifier));
                    ps.AddAccessRule(new PipeAccessRule(sid, PipeAccessRights.ReadWrite, AccessControlType.Allow));
                }
                catch (IdentityNotMappedException) { /* not made yet: only the console */ }
            }
#if HOSTTEST
            ps.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.ReadWrite, AccessControlType.Allow));
#endif
            return ps;
        }

        void Listen()
        {
            while (!stopping)
            {
                NamedPipeServerStream pipe = null;
                try
                {
                    // (the security is made again for every connection: a panel account made after the agent started
                    // is let in without a restart)
                    pipe = new NamedPipeServerStream(Program.PipeName, PipeDirection.InOut, 16, PipeTransmissionMode.Byte,
                        PipeOptions.Asynchronous, 65536, 65536, Security());
                    pipe.WaitForConnection();
                    if (stopping) { pipe.Dispose(); break; }
                    var p = pipe; pipe = null;
                    new Thread(() => Serve(p)) { IsBackground = true, Name = "request" }.Start();
                }
                catch (Exception e)
                {
                    try { pipe?.Dispose(); } catch { }
                    log.Line("pipe: " + e.Message);
                    Thread.Sleep(1000);
                }
            }
        }

        void Serve(NamedPipeServerStream pipe)
        {
            using (pipe)
            {
                Process pr = null;
                try
                {
                    // who is calling, as Windows says (the request can't claim another account)
                    string role = null, account = "?";
                    pipe.RunAsClient(() =>
                    {
                        using (var id = WindowsIdentity.GetCurrent(TokenAccessLevels.Query))
                        { role = Rules.RoleOf(id); account = id.Name; }
                    });
                    if (role == null) { Refuse(pipe, "this account may not use Ask My Model's server actions"); return; }
                    var h = Frames.Read(pipe, 8192);
                    if (h == null || h.Item1 != 'H') { Refuse(pipe, "no request"); return; }
                    var lines = Encoding.UTF8.GetString(h.Item2).Split('\n');
                    string key = "-"; var words = new List<string>();
                    foreach (var l in lines)
                    {
                        if (l.StartsWith("key ")) { var k = l.Substring(4); key = Rules.KeyB64.IsMatch(k) ? k : "-"; }
                        else if (l.StartsWith("w ")) words.Add(l.Substring(2));
                    }
                    var checkedWords = Rules.Split(string.Join(" ", words));
                    if (checkedWords == null || checkedWords.Length != Math.Max(1, words.Count)) { Refuse(pipe, "not an action: " + (words.Count > 0 ? words[0] : "")); return; }
                    // (only the panel's accounts say which key signed in: the console is the server's own administrator)
                    if (role == "console") key = "-";
                    var node = Path.Combine(Program.Base, "bin", "node", "node.exe");
                    var tool = Path.Combine(Program.Base, "kit", "askmymodel-admin.js");
                    var argv = new List<string> { tool, "--role", role, "--key", key, "--account", account.Contains("\\") ? account.Substring(account.LastIndexOf('\\') + 1) : account, "--" };
                    argv.AddRange(checkedWords);
                    var psi = new ProcessStartInfo(node, string.Join(" ", argv.Select(ServiceConfig.Quote)))
                    {
                        UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true,
                        RedirectStandardError = true, WorkingDirectory = Path.Combine(Program.Base, "kit")
                    };
                    psi.EnvironmentVariables["ASKMYMODEL_BASE"] = Program.Base;
#if !HOSTTEST
                    psi.EnvironmentVariables.Remove("ASKMYMODEL_ADMIN_DRYRUN");
#endif
                    pr = Process.Start(psi);
                    var outLock = new object();
                    Action<Stream, char> pump = (src, kind) =>
                    {
                        var buf = new byte[65536]; int n;
                        try { while ((n = src.Read(buf, 0, buf.Length)) > 0) lock (outLock) { try { Frames.Write(pipe, kind, buf, n); } catch { } } } catch { }
                    };
                    var t1 = new Thread(() => pump(pr.StandardOutput.BaseStream, 'O')) { IsBackground = true }; t1.Start();
                    var t2 = new Thread(() => pump(pr.StandardError.BaseStream, 'R')) { IsBackground = true }; t2.Start();
                    // the input (a kit, a signature, report knowledge): at most 500 MB, passed on beside the answer (an
                    // action that reads none ends without waiting for it)
                    var input = new Thread(() =>
                    {
                        long total = 0;
                        try
                        {
                            while (true)
                            {
                                var f = Frames.Read(pipe, 1 << 20);
                                if (f == null || f.Item1 != 'I') break;
                                total += f.Item2.Length;
                                if (total > Rules.MaxInput) break;
                                pr.StandardInput.BaseStream.Write(f.Item2, 0, f.Item2.Length);
                            }
                        }
                        catch { /* the caller went away, or the action stopped reading: the action still finishes */ }
                        try { pr.StandardInput.Close(); } catch { }
                    }) { IsBackground = true };
                    input.Start();
                    pr.WaitForExit(); t1.Join(5000); t2.Join(5000);
                    lock (outLock) { try { Frames.Write(pipe, 'X', BitConverter.GetBytes(pr.ExitCode), 4); } catch { } }
                }
                catch (Exception e)
                {
                    try { log.Line("request: " + e.Message); } catch { }
                    try { Refuse(pipe, "the request failed"); } catch { }
                }
                finally { try { pr?.Dispose(); } catch { } }
            }
        }
        static void Refuse(Stream pipe, string why)
        {
            var b = Encoding.UTF8.GetBytes("ERROR: " + why + "\n");
            Frames.Write(pipe, 'R', b, b.Length);
            Frames.Write(pipe, 'X', BitConverter.GetBytes(2), 4);
        }
    }

    // ------------------------------------------------------------------------------------------------ the SSH side
    public static class SshClient
    {
        public static int Run(string[] args)
        {
            string account = null, key = "-";
            for (int i = 1; i + 1 < args.Length; i += 2)
            {
                if (args[i] == "--account") account = args[i + 1];
                else if (args[i] == "--key") key = args[i + 1];
            }
            if (account != "askadmin" && account != "askview") { Console.Error.WriteLine("ERROR: not a panel account"); return 2; }
            if (!Rules.KeyB64.IsMatch(key ?? "")) key = "-";
            var words = Rules.Split(Environment.GetEnvironmentVariable("SSH_ORIGINAL_COMMAND") ?? "help");
            if (words == null) { Console.Error.WriteLine("ERROR: not an action (run: help)"); return 2; }
            // (overlapped: the input goes out while the answer comes in; a synchronous pipe would wait on itself)
            using (var pipe = new NamedPipeClientStream(".", Program.PipeName, PipeDirection.InOut, PipeOptions.Asynchronous, TokenImpersonationLevel.Identification))
            {
                try { pipe.Connect(15000); }
                catch (Exception) { Console.Error.WriteLine("ERROR: the AskMyModel-Admin service is not running on this server"); return 1; }
                var header = new StringBuilder("key " + key + "\n");
                foreach (var w in words) header.Append("w ").Append(w).Append('\n');
                var hb = Encoding.UTF8.GetBytes(header.ToString());
                Frames.Write(pipe, 'H', hb, hb.Length);
                var writeLock = new object();
                // the input goes on while the answer comes back (an update's output streams to the panel)
                var sender = new Thread(() =>
                {
                    try
                    {
                        var stdin = Console.OpenStandardInput(); var buf = new byte[1 << 20]; int n;
                        while ((n = stdin.Read(buf, 0, buf.Length)) > 0) lock (writeLock) Frames.Write(pipe, 'I', buf, n);
                    }
                    catch { }
                    try { lock (writeLock) Frames.Write(pipe, 'E', new byte[0], 0); } catch { }
                }) { IsBackground = true };
                sender.Start();
                var stdout = Console.OpenStandardOutput(); var stderr = Console.OpenStandardError();
                while (true)
                {
                    var f = Frames.Read(pipe, 1 << 20);
                    if (f == null) { Console.Error.WriteLine("ERROR: the server action ended without an answer"); return 1; }
                    if (f.Item1 == 'O') { stdout.Write(f.Item2, 0, f.Item2.Length); stdout.Flush(); }
                    else if (f.Item1 == 'R') { stderr.Write(f.Item2, 0, f.Item2.Length); stderr.Flush(); }
                    else if (f.Item1 == 'X') return f.Item2.Length == 4 ? BitConverter.ToInt32(f.Item2, 0) : 1;
                }
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ JSON (settings only)
    public static class MiniJson
    {
        public static object Parse(string s) { int i = 0; var v = Value(s, ref i); Ws(s, ref i); if (i != s.Length) throw new InvalidDataException("extra text after the settings"); return v; }
        static void Ws(string s, ref int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }
        static object Value(string s, ref int i)
        {
            Ws(s, ref i); if (i >= s.Length) throw new InvalidDataException("settings end early");
            var c = s[i];
            if (c == '{')
            {
                var d = new Dictionary<string, object>(); i++; Ws(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; return d; }
                while (true)
                {
                    Ws(s, ref i); var k = Str(s, ref i); Ws(s, ref i); Expect(s, ref i, ':'); d[k] = Value(s, ref i); Ws(s, ref i);
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    Expect(s, ref i, '}'); return d;
                }
            }
            if (c == '[')
            {
                var l = new List<object>(); i++; Ws(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; return l; }
                while (true)
                {
                    l.Add(Value(s, ref i)); Ws(s, ref i);
                    if (i < s.Length && s[i] == ',') { i++; continue; }
                    Expect(s, ref i, ']'); return l;
                }
            }
            if (c == '"') return Str(s, ref i);
            if (s.Substring(i).StartsWith("true")) { i += 4; return true; }
            if (s.Substring(i).StartsWith("false")) { i += 5; return false; }
            if (s.Substring(i).StartsWith("null")) { i += 4; return null; }
            var m = Regex.Match(s.Substring(i), @"^-?\d+(\.\d+)?([eE][+-]?\d+)?");
            if (!m.Success) throw new InvalidDataException("not a settings value");
            i += m.Length; return double.Parse(m.Value, System.Globalization.CultureInfo.InvariantCulture);
        }
        static void Expect(string s, ref int i, char c) { if (i >= s.Length || s[i] != c) throw new InvalidDataException("expected " + c); i++; }
        static string Str(string s, ref int i)
        {
            Expect(s, ref i, '"'); var sb = new StringBuilder();
            while (i < s.Length && s[i] != '"')
            {
                var c = s[i++];
                if (c != '\\') { sb.Append(c); continue; }
                var e = s[i++];
                switch (e)
                {
                    case 'n': sb.Append('\n'); break; case 't': sb.Append('\t'); break; case 'r': sb.Append('\r'); break;
                    case 'b': sb.Append('\b'); break; case 'f': sb.Append('\f'); break;
                    case 'u': sb.Append((char)Convert.ToInt32(s.Substring(i, 4), 16)); i += 4; break;
                    default: sb.Append(e); break;
                }
            }
            Expect(s, ref i, '"'); return sb.ToString();
        }
    }

    // ------------------------------------------------------------------------------------------------ self-test
    // AskMyModel-Host.exe --self-test: the rules and the helpers (run by the kit's build; no service is touched)
    public static class SelfTest
    {
        static int pass, fail;
        static void Is(bool ok, string what) { if (ok) pass++; else { fail++; Console.WriteLine("FAIL: " + what); } }
        public static int Run()
        {
            // requests: actions and words only
            Is(Rules.Split("status") != null, "status");
            Is(Rules.Split("") != null && Rules.Split("")[0] == "help", "empty = help");
            Is(Rules.Split("logs bridge 200") != null, "logs with words");
            Is(Rules.Split("use-web-address https://ai.example.com local-check") != null, "an address");
            Is(Rules.Split("receive-kit " + new string('a', 64)) != null, "a checksum");
            Is(Rules.Split("access-add admin asha.k") != null, "a person");
            Is(Rules.Split("ai-provider openai-compatible some/model-1 https://api.example.com/v1") != null, "a cloud AI with its address");
            Is(Rules.Split("ai-key set") != null && Rules.Split("ai-engine api") != null && Rules.Split("ai-test") != null, "the cloud AI actions");
            Is(Rules.Split("ai-profiles") != null && Rules.Split("ai-profile-add") != null && Rules.Split("ai-profile-use p0a1b2c") != null && Rules.Split("ai-profile-edit p0a1b2c") != null && Rules.Split("ai-profile-delete p0a1b2c") != null && Rules.Split("ai-profile-use p0;rm") == null, "the saved cloud AI actions");
            Is(Rules.Split("ai-provider groq m~x") == null, "a model name with a strange character");
            Is(Rules.Split("shell") == null, "not an action");
            Is(Rules.Split("status & whoami") == null, "&");
            Is(Rules.Split("status | calc") == null, "|");
            Is(Rules.Split("status;calc") == null, ";");
            Is(Rules.Split("logs bridge `calc`") == null, "backtick");
            Is(Rules.Split("logs \"bridge\"") == null, "quote");
            Is(Rules.Split("logs %COMSPEC%") == null, "%");
            Is(Rules.Split("logs bridge\ncalc") == null, "new line");
            Is(Rules.Split("logs ..\\..\\x") == null, "backslash");
            Is(Rules.Split("logs $(calc)") == null, "$()");
            Is(Rules.Split("a b c d e") == null, "too many words");
            Is(Rules.Split("logs bridge 1 2 3") == null, "too many words for an action");
            Is(Rules.Split("status " + new string('x', 301)) == null, "too long a word");
            Is(Rules.Split("STATUS") == null, "actions are lower case");
            Is(Rules.KeyB64.IsMatch("AAAAC3NzaC1lZDI1NTE5AAAAIBj0"), "key");
            Is(!Rules.KeyB64.IsMatch("AAAA C3Nz"), "key with a space");
            // quoting for a command line
            Is(ServiceConfig.Quote("C:\\a b\\c.js") == "\"C:\\a b\\c.js\"", "quote spaces");
            Is(ServiceConfig.Quote("plain") == "plain", "no quote");
            Is(ServiceConfig.Quote("a\"b") == "\"a\\\"b\"", "quote a quote");
            Is(ServiceConfig.Quote("C:\\x y\\") == "\"C:\\x y\\\\\"", "trailing backslash");
            Is(ServiceConfig.Quote("") == "\"\"", "empty");
            // settings
            var j = MiniJson.Parse("{\"exe\":\"C:\\\\x\\\\n.exe\",\"args\":[\"a\",\"b c\"],\"env\":{\"K\":\"V\"},\"restartSec\":5}") as Dictionary<string, object>;
            Is(j != null && (string)j["exe"] == "C:\\x\\n.exe" && ((List<object>)j["args"]).Count == 2 && (double)j["restartSec"] == 5, "settings JSON");
            var threw = false; try { MiniJson.Parse("{\"a\":1} x"); } catch { threw = true; }
            Is(threw, "extra text refused");
            // frames
            var ms = new MemoryStream(); var data = Encoding.UTF8.GetBytes("hello");
            Frames.Write(ms, 'O', data, data.Length); Frames.Write(ms, 'X', BitConverter.GetBytes(3), 4); ms.Position = 0;
            var f1 = Frames.Read(ms, 100); var f2 = Frames.Read(ms, 100);
            Is(f1.Item1 == 'O' && Encoding.UTF8.GetString(f1.Item2) == "hello" && f2.Item1 == 'X' && BitConverter.ToInt32(f2.Item2, 0) == 3 && Frames.Read(ms, 100) == null, "frames");
            ms = new MemoryStream(); Frames.Write(ms, 'I', new byte[200], 200); ms.Position = 0; threw = false;
            try { Frames.Read(ms, 100); } catch { threw = true; }
            Is(threw, "a frame over the limit is refused");
            // the env file a secret comes from
            var tmp = Path.GetTempFileName();
            File.WriteAllText(tmp, "# c\nTUNNEL_TOKEN=abc=\nbad key=1\nlower=2\n");
            var env = ServiceConfig.ReadEnvFile(tmp); File.Delete(tmp);
            Is(env.Count == 1 && env["TUNNEL_TOKEN"] == "abc=", "env file");
            // the log rolls over
            var dir = Path.Combine(Path.GetTempPath(), "rphost-" + Guid.NewGuid().ToString("N"));
            var lg = new RollingLog(Path.Combine(dir, "service.log"));
            File.WriteAllText(Path.Combine(dir, "service.log"), new string('x', (int)RollingLog.MaxBytes + 10));
            lg.Line("after");
            Is(File.Exists(Path.Combine(dir, "service.1.log")) && new FileInfo(Path.Combine(dir, "service.log")).Length < 200, "log rolls over");
            Directory.Delete(dir, true);
            // the pipe lets in only SYSTEM, Administrators and the panel accounts
            var rules = Security().GetAccessRules(true, false, typeof(SecurityIdentifier)).Cast<PipeAccessRule>().ToList();
            Is(rules.All(r => r.AccessControlType == AccessControlType.Allow) && rules.Count >= 2 && rules.Count <= 4, "pipe access list");
            Is(!rules.Any(r => ((SecurityIdentifier)r.IdentityReference).IsWellKnown(WellKnownSidType.WorldSid) || ((SecurityIdentifier)r.IdentityReference).IsWellKnown(WellKnownSidType.BuiltinUsersSid) || ((SecurityIdentifier)r.IdentityReference).IsWellKnown(WellKnownSidType.AuthenticatedUserSid)), "no Everyone / Users on the pipe");
            Is(Rules.RoleOf(null) == null, "no identity, no role");
            // a program that reads its input ends when asked; one that doesn't is reported, to be ended as before
            foreach (var reads in new[] { true, false })
                using (var p = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, reads ? "cmd.exe" : "ping.exe"), reads ? "/d /c set /p x=" : "-n 30 127.0.0.1") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true }))
                {
                    Is(ChildService.Ask(p, reads ? 8000 : 700) == reads, "asked to stop: " + (reads ? "ends" : "does not listen"));
                    if (!p.HasExited) p.Kill();
                }
            Console.WriteLine("host self-test: " + pass + " passed, " + fail + " failed");
            return fail == 0 ? 0 : 1;
        }
        static PipeSecurity Security() { return AgentService.Security(); }
    }
}
