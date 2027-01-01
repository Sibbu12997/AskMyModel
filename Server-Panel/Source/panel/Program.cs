// Ask My Model Control Panel - entry point.
//   (no arguments)                 the control panel window (one at a time)
//   --stop-all                     stops what this install runs (used by Setup before an update and by Uninstall)
//   --create-env <client> <tenant> first install only: makes app\bridge\.env from the template (never replaces one)
//   --post-install <version>       records the version, keeps the last 3 update backups, writes logs\install.log
using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace AskMyModel
{
    static class Program
    {
        static string Root { get { return Path.GetDirectoryName(Path.GetFullPath(Application.ExecutablePath)); } }

        static void InstallLog(Paths p, string msg)
        {
            try { Directory.CreateDirectory(p.Logs); File.AppendAllText(p.InstallLog, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture) + "  " + Masker.Mask(msg) + Environment.NewLine); } catch { }
        }

        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length > 0) return Cli(args);
            bool first;
            using (var m = new Mutex(true, "Local\\Ask-My-Model-ControlPanel", out first))
            {
                if (!first) { MessageBox.Show("The Ask My Model Control Panel is already open.", "Ask My Model"); return 0; }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm(new Engine(Root)));
            }
            return 0;
        }

        static readonly Regex Guid = new Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");

        static int Cli(string[] a)
        {
            try { Native.AttachConsole(-1); } catch { }      // print to the console that started us (--start, --status)
            if (a[0] == "--start" || a[0] == "--prepare-visual" || a[0] == "--download-model")
            {
                bool free;
                using (var m = new Mutex(false, "Local\\Ask-My-Model-ControlPanel", out free)) { }
                if (!free) { Console.WriteLine("The Control Panel window is open: use it, or close it first."); return 4; }
            }
            var e = new Engine(Root); var p = e.P;
            try
            {
                switch (a[0])
                {
                    // the same Start / Check Status / Prepare visual as the window, without it (for support and tests)
                    case "--start":
                    {
                        e.Step += s => Console.WriteLine("step " + (s.Index + 1) + " " + s.State + ": " + s.Detail);
                        e.StartAll(CancellationToken.None, null);
                        Console.WriteLine("result: " + e.StateText + (e.PublicUrl != null ? " " + e.PublicUrl : ""));
                        return e.State == Overall.Ready ? 0 : 1;
                    }
                    case "--status":
                        if (e.Bridge != null && e.Tunnel != null && e.PublicUrl != null) { e.State = Overall.Ready; e.StateText = "Ready"; }
                        Console.WriteLine(StatusReport.Build(e));
                        return e.State == Overall.Ready ? 0 : 1;
                    case "--prepare-visual":
                    {
                        if (e.Bridge != null && e.Tunnel != null && e.PublicUrl != null) { e.State = Overall.Ready; e.StateText = "Ready"; e.QuickCheck(false); }
                        var r = e.PrepareVisual();
                        Console.WriteLine(r.Error != null ? "error: " + r.Error : "prepared " + r.Version + " for " + r.Url + ": " + r.File);
                        return r.Error == null ? 0 : 1;
                    }
                    case "--download-model":
                        
                        { var err = e.DownloadModel(Console.WriteLine, CancellationToken.None); Console.WriteLine(err ?? "model downloaded and verified"); return err == null ? 0 : 1; }
                    case "--stop-all":
                        e.StopAll();
                        // anything still running from THIS install's own programs (for example after a crash)
                        foreach (var exe in new[] { p.Cloudflared, p.Node })
                            foreach (var pid in Native.ProcessesRunning(exe)) { Native.Kill(pid); Log.Write("stopped leftover " + Path.GetFileName(exe) + " (pid " + pid + ")"); }
                        InstallLog(p, "stop-all: done");
                        return 0;
                    case "--create-env":
                        if (a.Length < 3 || !Guid.IsMatch(a[1]) || !Guid.IsMatch(a[2])) { InstallLog(p, "create-env: the client and tenant IDs must be GUIDs"); return 2; }
                        if (File.Exists(p.Env)) { InstallLog(p, "create-env: .env already exists; left unchanged"); return 0; }
                        EnvFile.CreateFromTemplate(p.EnvTemplate, p.Env, new System.Collections.Generic.Dictionary<string, string> {
                            { "ASKMYMODEL_SERVICE_CLIENT_ID", a[1].ToLowerInvariant() }, { "ASKMYMODEL_SERVICE_TENANT_ID", a[2].ToLowerInvariant() } });
                        InstallLog(p, "create-env: app\\bridge\\.env created from service.env.example (sign-in IDs set; the admin key is made by the bridge on first start)");
                        return 0;
                    case "--post-install":
                        Directory.CreateDirectory(p.Config);
                        File.WriteAllText(Path.Combine(p.Config, "install.txt"), "[install]\r\nversion=" + (a.Length > 1 ? a[1] : Approved.PackageVersion) + "\r\ninstalled=" + DateTime.Now.ToString("s", System.Globalization.CultureInfo.InvariantCulture) + "\r\n");
                        if (Directory.Exists(p.Backups))
                            foreach (var d in new DirectoryInfo(p.Backups).GetDirectories().Where(d => d.Name != "visual").OrderByDescending(d => d.Name).Skip(3))
                            { try { ClearReadOnly(d); d.Delete(true); InstallLog(p, "removed old update backup " + d.Name + " (the last 3 are kept)"); } catch { } }
                        InstallLog(p, "installed version " + (a.Length > 1 ? a[1] : Approved.PackageVersion) + "; .env " + (File.Exists(p.Env) ? "present (not changed by Setup)" : "missing"));
                        return 0;
                }
            }
            catch (Exception x) { InstallLog(p, a[0] + " failed: " + x.Message); return 1; }
            return 3;
        }

        static void ClearReadOnly(DirectoryInfo d)
        {
            foreach (var f in d.GetFiles("*", SearchOption.AllDirectories)) if (f.IsReadOnly) f.IsReadOnly = false;
        }
    }
}
