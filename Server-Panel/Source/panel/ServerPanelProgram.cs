// Ask My Model Server Panel - entry point (1.2.0, the owner's decision of 27 Nov 2026: Ask My Model now runs on the
// server; colleagues install only this). The Servers window on its own: watch (viewers) or manage (admins) Ask My Model
// AI servers over the encrypted SSH link, and (admins) prepare the Power BI visual on this PC. No AI, no Ollama, no
// local bridge, no tunnel program: of the full Ask My Model package (archived, not continued) it keeps only the
// stamping tool, the original visual and the Node runtime that tool needs.
using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace AskMyModel
{
    static class ServerPanelProgram
    {
        static string Root { get { return Path.GetDirectoryName(Path.GetFullPath(Application.ExecutablePath)); } }

        [STAThread]
        static int Main(string[] args)
        {
            Dpi.Aware();   // (1.6.0) before the first window: words and boxes grow together at 110%, 125%, 150%..., drawn sharp
            bool first;
            using (var m = new Mutex(true, "Local\\Ask-My-Model-ServerPanel", out first))
            {
                if (!first) { MessageBox.Show("The Ask My Model Server Panel is already open.", "Ask My Model"); return 0; }
                // (1.4.7) a problem on this PC (a file or the clipboard held by another program) is said, and the panel stays open
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += (s, a) =>
                {
                    try { Log.Write("problem: " + a.Exception); } catch { }
                    try { Msg.Problem(Form.ActiveForm, "The panel could not finish that", a.Exception.GetBaseException().Message + Environment.NewLine + Environment.NewLine + "If it was a change on the server, Refresh before trying again."); } catch { }
                };
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                var root = Root;
                Directory.CreateDirectory(Path.Combine(root, "config")); Directory.CreateDirectory(Path.Combine(root, "logs"));
                var eng = new Engine(root);
                ImportFromFullPanel(eng.P);
                using (var f = new ServersForm(eng) { StartPosition = FormStartPosition.CenterScreen, Text = "Ask My Model Server Panel" })
                    Application.Run(f);
            }
            return 0;
        }

        // The servers, the panel's keys, the approval key, the history and the last statuses set up in the full
        // Ask My Model Control Panel (1.1.27 to 1.1.31) on this Windows account: copied once, so nothing is set up again
        // (they are encrypted for this Windows account, which is the same one). The full app's folder is not changed.
        static void ImportFromFullPanel(Paths p)
        {
            try
            {
                var dst = ServerLink.Dir(p);
                if (File.Exists(Path.Combine(dst, "servers.txt"))) return;
                var full = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Ask-My-Model");
                var src = Path.Combine(full, "config", "servers");
                if (!File.Exists(Path.Combine(src, "servers.txt"))) return;
                Directory.CreateDirectory(dst); ServerLink.SecureDir(p);
                foreach (var file in Directory.GetFiles(src)) File.Copy(file, Path.Combine(dst, Path.GetFileName(file)), false);
                // (the visual's version counter too: a visual prepared here always gets a higher version than before)
                var stamp = Path.Combine(full, "visual", "stamped", "last-stamp.json");
                if (File.Exists(stamp) && !File.Exists(Path.Combine(p.StampedDir, "last-stamp.json")))
                {
                    Directory.CreateDirectory(p.StampedDir);
                    File.Copy(stamp, Path.Combine(p.StampedDir, "last-stamp.json"), false);
                }
                Log.Write("server panel: servers, keys and history copied from " + src);
            }
            catch (Exception e) { Log.Write("server panel: copying from the full panel failed: " + e.Message); }
        }
    }
}
