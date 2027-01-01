// Check Status report, the log viewer (masked) and the About box (versions, licences, roll back).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace AskMyModel
{
    public static class StatusReport
    {
        [StructLayout(LayoutKind.Sequential)]
        class MEMSTATUS { public uint dwLength = 64; public uint dwMemoryLoad; public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual; }
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool GlobalMemoryStatusEx([In, Out] MEMSTATUS m);

        public static double RamGb() { try { var m = new MEMSTATUS(); return GlobalMemoryStatusEx(m) ? m.ullTotalPhys / 1073741824.0 : 0; } catch { return 0; } }

        public static string Build(Engine e)
        {
            var sb = new StringBuilder();
            Action<string, string> row = (k, v) => sb.AppendLine(k.PadRight(22) + v);
            row("Checked", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture));
            var problem = e.QuickCheck(true);
            row("Overall", e.StateText);
            sb.AppendLine();
            var ov = e.OllamaVersion();
            row("Local AI (Ollama)", ov != null ? "running, version " + ov + (e.OllamaStartedByPanel ? " (started by this panel)" : "") : "NOT running" + (Engine.FindOllamaExe() == null ? " and not installed (ollama.com/download)" : ""));
            var mp = e.ModelProblem();
            row("AI model", mp == null ? Approved.ModelName + ", matches the approved model" : mp);
            var br = e.Bridge; var tu = e.Tunnel;            // read once: Stop may clear them meanwhile
            var bridgeUp = br != null && br.Alive;
            row("Service", bridgeUp ? "running (pid " + br.Pid + "), port " + e.Port + ", local check " + (Engine.PingOk(Try("http://127.0.0.1:" + e.Port + "/ping")) ? "OK" : "NO ANSWER") : "not running");
            var tunUp = tu != null && tu.Alive; var pub = e.PublicUrl;
            row("Tunnel", tunUp ? "running (pid " + tu.Pid + ")" : "not running");
            row("Public address", pub ?? "(none)");
            if (tunUp && pub != null) row("End-to-end check", Engine.PingOk(Try(pub + "/ping")) ? "OK (answered from the internet)" : "NO ANSWER");
            var envUrl = e.ReadEnv(Approved.PublicUrlKey, null);
            row("Settings (.env)", string.IsNullOrEmpty(envUrl) ? "ASKMYMODEL_PUBLIC_URL is empty" : "ASKMYMODEL_PUBLIC_URL = " + envUrl + (e.PublicUrl != null && envUrl == e.PublicUrl ? "  (current)" : e.PublicUrl != null ? "  (OLD: select Start)" : ""));
            var lu = Engine.LastStampUrl(e.P.StampedDir);
            row("Power BI visual", lu == null ? "not prepared yet" : Engine.LastStampVersion(e.P.StampedDir) + " for " + lu + (e.PublicUrl == null ? "" : lu == e.PublicUrl ? "  (current)" : "  (OLD: select Prepare visual and import it again)"));
            sb.AppendLine();
            List<string> changed; try { changed = e.ChangedFiles(); } catch (Exception x) { changed = new List<string> { "(could not check: " + x.Message + ")" }; }
            row("Program files", changed.Count == 0 ? "unchanged since install" : changed.Count + " file(s) changed since install: " + string.Join(", ", changed.Take(5)) + (changed.Count > 5 ? ", ..." : "") + "  (run Setup again to repair)");
            var ram = RamGb();
            row("This PC", "memory " + ram.ToString("0.0") + " GB" + (ram > 0 && ram < 15 ? "  (below 16 GB: answers may be slow or time out)" : "") + ", free disk " + FreeGb(e.P.Root));
            row("Install folder", e.P.Root);
            if (problem != null) { sb.AppendLine(); sb.AppendLine("Problem: " + problem + ". Select Start to recover."); }
            return Masker.Mask(sb.ToString());
        }

        static string FreeGb(string path) { try { return (new DriveInfo(Path.GetPathRoot(path)).AvailableFreeSpace / 1073741824.0).ToString("0.0") + " GB"; } catch { return "?"; } }
        static string Try(string url) { try { return Engine.Http(url, 10000); } catch { return null; } }

        public static void Show(IWin32Window owner, string text)
        {
            using (var f = new Form { Text = "Ask My Model - status", ClientSize = new Size(760, 420), StartPosition = FormStartPosition.CenterParent, Font = new Font("Segoe UI", 9.5f), BackColor = Color.White })
            {
                var tb = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill, Font = new Font("Consolas", 9.5f), Text = text, BackColor = Color.White };
                var flow = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 44, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(6) };
                var close = new Button { Text = "Close", Width = 90, Height = 30, DialogResult = DialogResult.OK };
                var copy = new Button { Text = "Copy", Width = 90, Height = 30 }; copy.Click += (s, e) => Clipboard.SetText(text);
                flow.Controls.Add(close); flow.Controls.Add(copy);
                f.Controls.Add(tb); f.Controls.Add(flow); f.AcceptButton = close;
                f.Shown += (s, e) => { tb.SelectionStart = 0; tb.SelectionLength = 0; close.Focus(); };   // open with nothing selected
                f.ShowDialog(owner);
            }
        }
    }

    public sealed class LogForm : Form
    {
        readonly Paths p; readonly ComboBox which = new ComboBox(); readonly TextBox box = new TextBox();
        readonly string[][] logs;
        public LogForm(Paths paths, string tunnelLog)
        {
            p = paths;
            logs = new[] {
                new[] { "Control panel", p.PanelLog }, new[] { "Service", Path.Combine(p.BridgeLogDir, "bridge.log") }, new[] { "Service console", p.BridgeConsoleLog },
                new[] { "Tunnel", tunnelLog ?? p.TunnelLog }, new[] { "Model download", p.PullLog }, new[] { "Install and updates", p.InstallLog } };
            Text = "Ask My Model - logs (secret values are hidden)"; ClientSize = new Size(900, 560); StartPosition = FormStartPosition.CenterParent; Font = new Font("Segoe UI", 9.5f);
            var top = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 42, Padding = new Padding(6), WrapContents = false };
            which.DropDownStyle = ComboBoxStyle.DropDownList; which.Width = 220; foreach (var l in logs) which.Items.Add(l[0]); which.SelectedIndex = 0;
            which.SelectedIndexChanged += (s, e) => Load2();
            var refresh = new Button { Text = "Refresh", Width = 90, Height = 28 }; refresh.Click += (s, e) => Load2();
            var folder = new Button { Text = "Open logs folder", Width = 140, Height = 28 }; folder.Click += (s, e) => { try { Process.Start("explorer.exe", "\"" + p.Logs + "\""); } catch { } };
            top.Controls.AddRange(new Control[] { which, refresh, folder });
            box.Multiline = true; box.ReadOnly = true; box.ScrollBars = ScrollBars.Both; box.WordWrap = false; box.Dock = DockStyle.Fill; box.Font = new Font("Consolas", 9f); box.BackColor = Color.White;
            Controls.Add(box); Controls.Add(top);
            Load2();
        }
        void Load2()
        {
            var f = logs[which.SelectedIndex][1];
            if (!File.Exists(f)) { box.Text = "(no log yet: " + f + ")"; return; }
            var lines = Engine.ReadShared(f).Split(new[] { "\r\n", "\n" }, StringSplitOptions.None);
            box.Text = string.Join("\r\n", lines.Skip(Math.Max(0, lines.Length - 800)).Select(Masker.Mask));
            box.SelectionStart = box.TextLength; box.ScrollToCaret();
        }
    }

    public sealed class AboutForm : Form
    {
        public AboutForm(Engine e, bool idle)
        {
            Text = "About Ask My Model"; ClientSize = new Size(620, 400); BackColor = Color.White; Padding = new Padding(14, 12, 14, 0); StartPosition = FormStartPosition.CenterParent; Font = new Font("Segoe UI", 9.5f);
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
            var sb = new StringBuilder();
            sb.AppendLine("Ask My Model PC edition " + e.InstalledVersion());
            sb.AppendLine("Service " + Approved.PcServiceVersion + ", Power BI visual 1.24 (" + Approved.VisualGuid + ")");
            sb.AppendLine("Install folder: " + e.P.Root);
            sb.AppendLine();
            sb.AppendLine("Included third-party software (licence texts in the licenses folder):");
            sb.AppendLine("  Node.js 26 (MIT), cloudflared 2026.10.1 (Apache-2.0),");
            sb.AppendLine("  express 5 and its 64 dependencies (MIT, ISC, BSD-3-Clause), SCOWL word list.");
            sb.AppendLine("Installed separately: Ollama (MIT) and the AI models qwen3:4b-instruct");
            sb.AppendLine("  and nomic-embed-text (both Apache License 2.0).");
            sb.AppendLine();
            sb.AppendLine("No automatic updates: a new version comes as a new Ask-My-Model-PC-Setup.exe.");
            var backups = Directory.Exists(e.P.Backups) ? new DirectoryInfo(e.P.Backups).GetDirectories().Where(d => File.Exists(Path.Combine(d.FullName, "config", "install.txt"))).OrderByDescending(d => d.Name).ToList() : new List<DirectoryInfo>();
            sb.AppendLine(backups.Count == 0 ? "Previous version for roll back: none." : "Previous version for roll back: " + backups[0].Name);
            var tb = new TextBox { Multiline = true, ReadOnly = true, Dock = DockStyle.Fill, Text = sb.ToString(), BorderStyle = BorderStyle.None, BackColor = Color.White };
            var flow = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(8) };
            var close = new Button { Text = "Close", Width = 90, Height = 30, DialogResult = DialogResult.OK };
            var lic = new Button { Text = "Licences", Width = 100, Height = 30 }; lic.Click += (s, a) => { try { Process.Start("explorer.exe", "\"" + e.P.Licenses + "\""); } catch { } };
            var rb = new Button { Text = "Roll back", Width = 100, Height = 30, Enabled = backups.Count > 0 && idle };
            rb.Click += (s, a) => Rollback.Ask(this, e, backups[0].FullName);
            flow.Controls.Add(close); flow.Controls.Add(lic); flow.Controls.Add(rb);
            Controls.Add(tb); Controls.Add(flow); AcceptButton = close;
            tb.TabStop = false; Shown += (s, a) => { tb.SelectionLength = 0; close.Focus(); };
        }
    }

    public static class Rollback
    {
        // Restores the previous version's program files from backups\<version-date>\ (settings, data, logs and the
        // prepared visuals stay as they are). Runs from a small script after this panel closes.
        public static void Ask(IWin32Window owner, Engine e, string backup)
        {
            if (MessageBox.Show(owner, "Roll back to the previous version (" + Path.GetFileName(backup) + ")?\r\n\r\nAsk My Model will be stopped and this window will close. Your settings (.env), data, logs and prepared visuals are kept.",
                "Roll back", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            e.StopAll();
            var root = e.P.Root; var exe = Application.ExecutablePath;
            var script = Path.Combine(Path.GetTempPath(), "ask-my-model-rollback-" + Guid.NewGuid().ToString("N") + ".cmd");
            var log = e.P.InstallLog;
            var cmd = new StringBuilder();
            cmd.AppendLine("@chcp 65001 >nul");                    // this script is UTF-8: paths with any letters work
            cmd.AppendLine("@echo off");
            cmd.AppendLine("timeout /t 3 /nobreak >nul");
            cmd.AppendLine("echo %date% %time% roll back from \"" + backup + "\" started>>\"" + log + "\"");
            cmd.AppendLine("attrib -R \"" + root + "\\*\" /S /D >nul 2>&1");
            cmd.AppendLine("robocopy \"" + backup + "\" \"" + root + "\" /E /R:2 /W:1 /NP /NFL /NDL /XD logs models data stamped backups /XF .env running.txt >>\"" + log + "\"");
            cmd.AppendLine("if errorlevel 8 goto failed");
            cmd.AppendLine("echo %date% %time% roll back finished>>\"" + log + "\"");
            cmd.AppendLine("attrib +R \"" + root + "\\app\\bridge\\*.js\" /S >nul 2>&1");
            cmd.AppendLine("attrib +R \"" + root + "\\tools\\*\" /S >nul 2>&1");
            cmd.AppendLine("attrib +R \"" + root + "\\runtime\\*\" /S >nul 2>&1");
            cmd.AppendLine("attrib +R \"" + root + "\\visual\\original\\*\" /S >nul 2>&1");
            cmd.AppendLine("start \"\" \"" + exe + "\"");
            cmd.AppendLine("goto end");
            cmd.AppendLine(":failed");
            cmd.AppendLine("echo %date% %time% roll back FAILED: run Ask-My-Model-PC-Setup.exe again to repair>>\"" + log + "\"");
            cmd.AppendLine(":end");
            cmd.AppendLine("del \"%~f0\"");
            File.WriteAllText(script, cmd.ToString(), new UTF8Encoding(false));
            Process.Start(new ProcessStartInfo("cmd.exe", "/c \"" + script + "\"") { CreateNoWindow = true, UseShellExecute = false });
            Environment.Exit(0);
        }
    }
}
