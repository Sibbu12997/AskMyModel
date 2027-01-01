using System; using System.Collections.Generic; using System.Drawing; using System.Drawing.Imaging; using System.Globalization; using System.IO; using System.Linq; using System.Reflection; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
namespace AskMyModel
{
    static class Ux
    {
    static readonly string Kit = Environment.GetEnvironmentVariable("RPKIT") ?? "2.2.64", Was = Environment.GetEnvironmentVariable("RPWAS") ?? "2.2.63";
        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktop(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
        [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr d);
        const BindingFlags F = BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Instance;
        static object G(object o, string n) { return o.GetType().GetField(n, F).GetValue(o); }
        static void C(object o, string n, params object[] a) { o.GetType().GetMethods(F).First(x => x.Name == n && x.GetParameters().Length == a.Length).Invoke(o, a); }
        static string dir, outd; static int port;
        static void Pump(int ms) { var t = DateTime.UtcNow.AddMilliseconds(ms); while (DateTime.UtcNow < t) { Application.DoEvents(); Thread.Sleep(10); } }
        static bool good; static string more_ = "";
        // where everything on a picture is, by its name: the documentation puts its numbers there (guides\steps.py, pictures.py)
        static void Where(Form f, string name)
        {
            var l = new List<string>(); Action<Rectangle, string, string> put = (r, kind, n) => { n = (n ?? "").Replace("\r", "").Replace("\n", " ").Trim(); if (n.Length > 0 && r.Width > 0 && r.Bottom > 0 && r.Y < f.ClientSize.Height) l.Add(kind + "\t" + r.X + "\t" + r.Y + "\t" + r.Width + "\t" + r.Height + "\t" + n); };
            foreach (var c in All(f).Where(x => x.Visible && !(x is Form)))
            {
                var o = f.PointToClient(c.PointToScreen(Point.Empty)); put(new Rectangle(o, c.Size), c.GetType().Name, c is ChoiceCard ? ((ChoiceCard)c).Title : c is TextBox || c is Drawn || c is ListView || c is ComboBox || string.IsNullOrEmpty(c.Text) ? c.AccessibleName : c.Text);
                var v = c as RowsView; if (v != null)
                {
                    var y = 0; var gs = (List<Rows>)G(v, "groups"); foreach (var g in gs)
                    {
                        var shut = gs.Count > 1 && v.Closed(g); if (gs.Count > 1) { put(new Rectangle(o.X, o.Y + y + Dpi.S(4), v.Width, Dpi.S(34)), "group", g.Title); y += Dpi.S(42); } if (shut) continue;
                        foreach (var r in (List<CardRow>)G(g, "rows")) { var h = (int)typeof(RowsView).GetMethod("H", BindingFlags.Instance | BindingFlags.NonPublic).Invoke(v, new object[] { r, v.Width }); put(new Rectangle(o.X, o.Y + y, v.Width, h), "row", r.Left); y += h; } if (gs.Count == 1 && g.Note.Length > 0) y += Dpi.S(38); y += Dpi.S(12);
                    }
                }
                else if (c is Drawn) { var a = c.AccessibilityObject; for (var i = 0; i < a.GetChildCount(); i++) { var k = a.GetChild(i); put(new Rectangle(f.PointToClient(k.Bounds.Location), k.Bounds.Size), "in " + c.GetType().Name, k.Name); } }
                var t = c as ListView; if (t != null) foreach (ListViewItem it in t.Items) { var r = it.Bounds; put(new Rectangle(o.X + r.X, o.Y + r.Y, r.Width, r.Height), "line", it.Text); }
            }
            File.WriteAllLines(Path.Combine(outd, name + ".txt"), l);
        }
        static void Shot(Form f, string name)
        {
            Where(f, name);
            foreach (var t in All(f).OfType<TextBox>()) t.SelectionLength = 0;   // (a text window opens with everything selected)
            // (1.6.0) the window as Windows shows it, with what lies on top of the page (a message, the shade); DrawToBitmap draws those underneath
            f.Update(); var real = Shade.Take(f); if (real != null) { using (real) real.Save(Path.Combine(outd, name + ".png"), ImageFormat.Png); File.AppendAllText(Path.Combine(outd, "titles.txt"), name + "\t" + f.Text + "\n"); return; }
            using (var b = new Bitmap(f.Width, f.Height))
            {
                f.DrawToBitmap(b, new Rectangle(0, 0, f.Width, f.Height));
                var o = f.PointToScreen(Point.Empty); var r = new Rectangle(o.X - f.Left, o.Y - f.Top, f.ClientSize.Width, f.ClientSize.Height); r.Intersect(new Rectangle(0, 0, b.Width, b.Height));
                using (var c = b.Clone(r, b.PixelFormat)) c.Save(Path.Combine(outd, name + ".png"), ImageFormat.Png);
            }
            File.AppendAllText(Path.Combine(outd, "titles.txt"), name + "\t" + f.Text + "\n");
        }
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
        static Form Last(Form f) { return Application.OpenForms.Cast<Form>().LastOrDefault(x => x != f && x.Visible); }
        // opens a window, clicks a button in it, and photographs what comes up
        static void Nested(ServersForm f, string method, string click, string name, int ms = 1500, object[] args = null)
        {
            var t = new System.Windows.Forms.Timer { Interval = ms }; var step = 0;
            t.Tick += (s, a) =>
            {
                var d = Last(f); if (d == null) { if (++step > 6) t.Stop(); return; }
                if (step == 0) { step = 10; var b = All(d).OfType<Button>().FirstOrDefault(x => x.Text.StartsWith(click)); if (b == null) { Console.WriteLine(name + ": no button " + click); t.Stop(); d.Close(); return; } b.PerformClick(); return; }
                t.Stop(); Shot(d, name); foreach (var x in Application.OpenForms.Cast<Form>().Where(x => x != f).Reverse().ToList()) x.Close();
            };
            t.Start(); try { C(f, method, args ?? new object[0]); } catch (Exception e) { Console.WriteLine(method + ": " + e.GetBaseException().Message); }
            Pump(ms * 2 + 500); t.Stop(); while ((bool)G(f, "busy")) Pump(100);
        }
        static string Q(string s) { return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\t", "\\t") + "\""; }
        const string M = "a1b2c3";
        static string Status(bool win, bool cloud, bool viewer, bool old, bool bad)
        {
            var now = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
            var s = "time: " + now + "\nbackup.last: " + DateTime.UtcNow.AddHours(-8).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'") + "\nrelease.previous: " + Was + "-20261229-091500\n" + (win ? "platform: windows\nbase: D:\\AskMyModel-Server\nos: Windows Server 2022 Standard 10.0.20348\n" : "")
              + "service.ask-my-model: active (enabled)\nservice.ollama: " + (bad ? "failed" : "active") + " (enabled)\n" + (win ? "" : "service.ask-my-model-namedtunnel: " + (bad ? "failed" : "active") + " (enabled)\n")
              + "release: " + Kit + "-20261229-161500\nbridge: {\"ok\":true,\"version\":\"" + Kit + "-service\"}\nollama.version: 0.40.22\nnode.version: v26.3.1\n" + (win ? "" : "node.approved: 26\n")
              + "ai.model: qwen3:4b-instruct\nai.wait_ms: 80000\nai.keep_ready: 24h\nai.queue: 6\nai.together: 2\nservice.client_id: 11111111-1111-1111-1111-111111111111\nservice.tenant_id: 22222222-2222-2222-2222-222222222222\n"
              + "memory: 67413606400 total, " + (bad ? "4013606400" : "41013606400") + " available\ndisk.data: 1901247307776 total, " + (bad ? "91247307776" : "1201247307776") + " free\n" + (win ? "load: \n" : "load: " + (bad ? "20.1 9 8" : "6.9 6.1 5.8") + "\n") + "uptime.seconds: 2107920\ncpus: 16\n"
              + "public_url: https://" + "ai.company.com\ntunnel_url: " + "\nkit_key: \nkit_keys: \n"
              + "role: " + (viewer ? "viewer" : "admin") + "\nwho: it.admin\npeople: 2 admin(s), 3 viewer(s)\n" + (win ? "tunnel_mode: web\nweb_address: https://ai.company.com\nweb_server: iis\n" : "tunnel_mode: fixed\nfixed_address: https://ai.company.com\nweb_server: none\n") + "visual_mode: " + (win ? "address" : "stamped") + "\n"
              + "ai.engine: " + (cloud ? "api" : "local") + "\nai.provider: groq\nai.cloud_model: openai/gpt-oss-120b\nai.cloud_address: \nai.key: set\nai.key_id: 3f9a12bc\nai.profiles: 3\nai.change1: " + (cloud ? "2026-12-22T08:12:00Z | it.admin | switched | cloud (groq openai/gpt-oss-120b)" : "2026-12-22T11:40:00Z | it.admin | switched | local") + "\nai.change2: 2026-12-21T09:00:00Z | it.admin | profile added | groq openai/gpt-oss-120b key 3f9a12bc\n"
              + "fixed_token: none\nlegacy_tunnel: none\nuse.ask-my-model: mem=312345678 peak=512345678 cpu_ms=40\nuse.ollama: mem=3112345678 peak=3512345678 cpu_ms=5200\n" + (win ? "" : "use.ask-my-model-namedtunnel: mem=31234567 peak=41234567 cpu_ms=3\n")
              + "disk.models: 2212345678\ndisk.app.releases: 612345678\ndisk.app.logs: 81234567\ndisk.app.backups: 12345678\ndisk.app.state: 2345678\ndisk.app.models: 1345678\n";
            return s;
        }
        // 26 invented people; today 23 of them asked 126 questions (117 answered, 7 not answered, 2 failed), 14 are signed in now
        static readonly string[] Who = { "Omar Haddad", "Lina Farouk", "Peter Novak", "Sara Aziz", "James Okoro", "Maria Lopez", "Karim Nasser", "Elena Petrova", "David Chen", "Huda Saleh", "Tom Becker", "Nadia Rahmani", "Ivan Kovac", "Grace Mwangi", "Yusuf Demir", "Anna Rossi", "Samir Khalil", "Julia Weber", "Hassan Bakri", "Emma Clarke", "Rana Shadid", "Luis Romero", "Mona Tawfik", "Paul Martin", "Dina Zaki", "Mark Jensen" };
        static readonly int[] Now_ = { 14, 12, 10, 9, 9, 8, 7, 7, 6, 5, 5, 4, 4, 3, 4, 3, 3, 3, 3, 2, 2, 2, 1, 0, 0, 0 };
        static string Mail(int i) { return Who[i].ToLowerInvariant().Replace(' ', '.') + "@company.com"; }
        static int NotA(int i, int d) { return d == 0 ? (i < 7 ? 1 : 0) : Asked(i, d) > 4 && (i + d) % 4 == 0 ? 1 : 0; }
        static int Bad_(int i, int d) { return d == 0 ? (i == 3 || i == 9 ? 1 : 0) : Asked(i, d) > 2 && (i * 5 + d * 3) % 41 == 0 ? 1 : 0; }
        static int Asked(int i, int d)
        {
            if (d == 0) return Now_[i]; var day = DateTime.UtcNow.AddDays(-d).DayOfWeek; if (day == DayOfWeek.Friday) return i % 6 == d % 6 ? 2 + i % 3 : 0;
            return Math.Max(0, 7 - i / 4 + (i * 7 + d * 13) % 5 - 2 - (day == DayOfWeek.Saturday ? 2 : 0) + (d % 4 == 1 ? -1 : 0));
        }
        static string Api(bool bad)
        {
            var signed = new[] { 95, 180, 62, 240, 150, 35, 205, 118, 81, 170, 54, 132, 27, 74 };
            var ppl = string.Join(",", Enumerable.Range(0, 14).Select(i => { var t = DateTime.UtcNow.AddMinutes(-signed[i]); return "{\"ref\":\"" + (0xa10000 + i * 977).ToString("x6") + "0000000000\",\"name\":\"" + Who[i] + "\",\"account\":\"" + Mail(i) + "\",\"since\":\"" + t.ToString("o") + "\",\"until\":\"" + t.AddHours(24).ToString("o") + "\",\"today\":{\"questions\":" + Now_[i] + ",\"answered\":" + (Now_[i] - NotA(i, 0) - Bad_(i, 0)) + ",\"notAnswered\":" + NotA(i, 0) + ",\"failed\":" + Bad_(i, 0) + ",\"last\":\"" + DateTime.UtcNow.AddMinutes(-2 - i * 5 % 23).ToString("o") + "\"}}"; }));
            return "{\"lastHour\":{\"questions\":31,\"halfWithinMs\":810,\"most95WithinMs\":3900,\"failed\":1,\"failedKinds\":{\"dax_timeout\":1}},\"today\":{\"questions\":126,\"answered\":117,\"notAnswered\":7,\"failed\":2,\"people\":23},\"activity\":{\"cloudOkAt\":\"" + DateTime.UtcNow.AddMinutes(-4).ToString("o") + "\"},\"server\":{\"cpus\":16},\"bridge\":{\"signedIn\":14,\"signedInPeople\":[" + ppl + "],\"memory\":{\"rssBytes\":212345678}},\"ai\":{\"reachable\":" + (bad ? "false" : "true") + ",\"configuredModelInstalled\":true,\"error\":" + (bad ? "\"fetch failed\"" : "null") + ",\"loaded\":[]},\"modelDownload\":null,\"knowledge\":{\"embedModel\":\"nomic-embed-text\",\"embedInstalled\":true,\"reports\":["
              + "{\"report\":\"Sales Dashboard\",\"definition\":\"file\",\"glossary\":\"g\",\"dashboard\":\"d\",\"measures\":220,\"withDax\":220,\"search\":\"ready\"},"
              + "{\"report\":\"Inventory Report\",\"definition\":\"live\",\"glossary\":null,\"dashboard\":\"d\",\"measures\":54,\"withDax\":0,\"search\":\"pending\"}]}}";
        }
        // the AI service's log as it writes it: who asked, then the question's own lines within the same second or so
        // the same server when every report is well known
        static string Good() { return Api(false).Replace("\"definition\":\"live\",\"glossary\":null,\"dashboard\":\"d\",\"measures\":54,\"withDax\":0,\"search\":\"pending\"", "\"definition\":\"file\",\"glossary\":\"g\",\"dashboard\":\"d\",\"measures\":54,\"withDax\":54,\"search\":\"ready\""); }
        static string Log()
        {
            var t = DateTime.UtcNow.AddMinutes(-52); var l = new List<string>();
            Action<double, string, string, string> a = (s, id, st, r) => { t = t.AddSeconds(s); l.Add(t.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") + " [" + id + "] " + st + " " + r); };
            var kinds = "raAradraoArraAmradrAarcrAraradrfaArarA".ToCharArray();   // r rules, a/A the local AI, d not matched, m asked back, o small talk, c sign-in ended, f failed
            for (var i = 0; i < kinds.Length; i++)
            {
                var id = (0xb1c200 + i * 1571).ToString("x6"); var u = "user=\"" + Mail(i * 5 % 14) + "\""; var k = kinds[i];
                if (k == 'c') { a(40, "auth", "refresh_failed", u); a(65, "auth", "signed_in", u); continue; }
                if (i % 9 == 0) a(20, "auth", "signed_in", u);
                a(35 + i * 17 % 50, "auth", "asked_by", u); a(0.02, id, "request_started", ""); if (k == 'a' || k == 'A' || k == 'd' || k == 'f') a(0.2, id, "shortlist", "n=9");
                var ms = k == 'r' ? 900 + i * 131 % 1700 : k == 'a' ? 9400 + i * 377 % 4000 : k == 'A' ? 12600 + i * 533 % 6000 : k == 'o' ? 40 : k == 'm' ? 1100 : 1400;
                if (k == 'f') { a(75, id, "request_failed", "kind=\"ollama_timeout\" totalMs=75000"); continue; }
                a(ms / 1000.0, id, "dax_result", "rows=" + (k == 'r' && i % 3 == 0 ? 1 : 5 + i % 8)); a(0.05, id, "request_completed", "mode=\"" + (k == 'd' ? "not_found" : k == 'm' ? "clarify" : k == 'o' ? "general" : "data") + "\" totalMs=" + ms);
            }
            return "{\"file\":\"bridge.log\",\"lines\":[" + string.Join(",", l.Select(Q)) + "]}";
        }
        static string Usage_()
        {
            var N = Enumerable.Range(0, Who.Length).ToArray(); var D = Enumerable.Range(0, 30).ToArray(); Func<int, int, int> ok = (i, d) => Asked(i, d) - NotA(i, d) - Bad_(i, d);
            var us = string.Join(",", N.Select(i => { var q = D.Sum(d => Asked(i, d)); return "{\"user\":\"" + Mail(i) + "\",\"signIns\":" + D.Count(d => Asked(i, d) > 0) + ",\"questions\":" + q + ",\"answered\":" + D.Sum(d => ok(i, d)) + ",\"notAnswered\":" + D.Sum(d => NotA(i, d)) + ",\"failed\":" + D.Sum(d => Bad_(i, d)) + ",\"other\":0,\"totalMs\":" + q * (2600 + i * 613 % 3900) + ",\"last\":\"" + DateTime.UtcNow.AddMinutes(Now_[i] > 0 ? -2 - i * 5 % 23 - (i > 13 ? 60 : 0) : -1500 - i * 11).ToString("o") + "\"}"; }));
            var ds = string.Join(",", D.Select(d => "{\"date\":\"" + DateTime.UtcNow.AddDays(-d).ToString("yyyy-MM-dd") + "\",\"users\":[" + string.Join(",", N.Where(i => Asked(i, d) > 0)) + "],\"totals\":{\"questions\":" + N.Sum(i => Asked(i, d)) + ",\"answered\":" + N.Sum(i => ok(i, d)) + ",\"notAnswered\":" + N.Sum(i => NotA(i, d)) + ",\"failed\":" + N.Sum(i => Bad_(i, d)) + "}}"));
            return "{\"users\":[" + us + "],\"days\":[" + ds + "]}";
        }
        // what was done from this PC (Activity > Change history)
        static void Past(ServersForm f)
        {
            var w = typeof(ServerLink).GetMethod("WriteHistory", BindingFlags.NonPublic | BindingFlags.Static); var p = ((Engine)G(f, "eng")).P;
            foreach (var x in new[] { "2026-12-02 14:30|access-add|it.night", "2026-12-03 13:00|access-add|helpdesk", "2026-12-08 15:35|access-add|sales.office", "2026-12-21 14:30|ai-profile-add|Groq", "2026-12-21 14:33|ai-test|", "2026-12-21 14:35|ai-profile-use|Groq", "2026-12-22 15:38|backup|", "2026-12-22 15:45|update|2.2.60", "2026-12-22 17:10|ai-engine|local", "2026-12-24 10:20|receive-definition|Sales Dashboard", "2026-12-27 09:12|restart|ollama", "2026-12-29 09:04|update|2.2.62" })
            { var c = x.Split('|'); w.Invoke(null, new object[] { p, new HistoryEntry { TimeUtc = DateTime.Parse(c[0], CultureInfo.InvariantCulture).ToUniversalTime(), WindowsUser = "it.admin", Server = "Production server", Host = "127.0.0.1", Action = c[1], Given = c[2], Ok = true } }); }
        }
        static void Beh(string status, string api, string more = "", string bridge = "up")
        {
            var j = "{\"bridge\":\"" + bridge + "\",\"bridgePort\":" + (port + 1) + ",\"http\":{\"/api/admin/status\":{\"code\":200,\"body\":" + Q(api) + "},\"/api/admin/logs\":{\"code\":200,\"body\":" + Q(Log()) + "},\"/api/admin/usage\":{\"code\":200,\"body\":" + Q(Usage_()) + "}},"
              + "\"act\":{\"status\":{\"out\":" + Q(status) + "},"
              + "\"models\":{\"out\":" + Q("model: qwen3:4b-instruct\t2497293803\tabc\tin-use\tapproved\tchat\tApache 2.0\t17 Dec 2026: the 29 questions that need the AI, 27 right, 0 wrong, 1 asked back, 1 stopped by low memory on the test PC; slower than qwen2.5:3b and needs about 1 GB more memory. 29 Dec 2026: 66 of 100 held-out questions right, 16 wrong. Standard for new installations from kit 2.2.63: its licence allows business use\nmodel: nomic-embed-text:latest\t274302450\tabc\tsearch\tapproved\tembed\tApache 2.0\tquestion search (figures and lists of a report): used since 3 Dec 2026\nmodel: llama3.2:3b\t2019393189\tabc\t-\tnot-approved\t-\t\t\navailable: qwen2.5:3b-instruct\t1929912432\tchat\tQwen Research License (research and evaluation use)\t17 Dec 2026: 169 of 178 questions right on five reports + general questions, 7 asked back, 2 wrong (the same Hinglish question twice, fixed in the code since); about 12 s per answer on a 12-thread PC. 29 Dec 2026: 64 of 100 held-out questions right, 21 wrong. For research and evaluation only\nchat_model: qwen3:4b-instruct\nsearch_model: nomic-embed-text:latest\nprevious_model: \nengine_tested: 0.40.22\nlibrary: ok\nollama: answering\n") + "},"
              + "\"ai-profiles\":{\"out\":" + Q("profile: p1a2b3c\tGroq\tgroq\topenai/gpt-oss-120b\t-\t3f9a12bc\t1\t2026-12-21T09:00:00Z\tit.admin\nprofile: p2a2b3c\tGemini\tgemini\tgemini-3.8-flash\t-\t4f9a12bc\t0\t2026-12-21T09:10:00Z\tit.admin\nprofile: p3a2b3c\tCompany gateway\topenai-compatible\tcompany/very-long-model-name-for-planning-2026-12\thttps://gateway.company.com/ai/v1\t5f9a12bc\t0\t2026-12-22T09:10:00Z\tit.admin\nin_use: p1a2b3c\nengine: api\n") + "},"
              + "\"access-list\":{\"out\":" + Q("person: it.admin\tadmin\tSHA256:abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq\tSHA256:abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq\t2026-11-28T09:00:00Z\tserver\nperson: it.night\tadmin\tSHA256:Zk3vQm8rTn1xYc6wLb9sHd2fGj5pRa7uEo4iVt0yKqM\tSHA256:Wn5bXc2vLm9kQs7rTd4fHg1jPa8uYe3iRo6zVt0xCqB\t2026-12-02T09:00:00Z\tit.admin\nperson: helpdesk\tviewer\tSHA256:Hd7gKs2mQw9xRv4nTb6yLc1jPf8uZa3eXo5iVt0rCqN\t-\t2026-12-03T07:30:00Z\tit.admin\nperson: sales.office\tviewer\tSHA256:Rt4kLm8vQs1xWc6nYb9jHd3fGp5uTa7eZo2iVr0yKqX\t-\t2026-12-08T10:05:00Z\tit.admin\nperson: bi.team\tviewer\tSHA256:Qp6nXs3mVw8kRt1vLb4yHc9jDf2uGa7eTo5iZr0xCqW\t-\t2026-12-15T08:20:00Z\tit.night\n") + "}"
              + (more.Length > 0 ? "," + more : "") + (more_.Length > 0 ? "," + more_ : "") + "}}";
            File.WriteAllText(Path.Combine(dir, "beh.json"), j);
        }
        static ServersForm Open(string root, string st, string api, bool viewer, bool servers, int w, int h, DateTime? at = null, bool approval = false)
        {
            var eng = new Engine(Path.Combine(dir, root)); PanelState ps0 = null;
            if (approval) { ps0 = new PanelState(); ServerLink.MakeApprovalKey(eng.P, ps0, "a long password 1"); ServerLink.SaveState(eng.P, ps0); }
            if (good && st != null) { st = st.Replace("kit_key: \nkit_keys: \n", "kit_key: " + ps0.ApprovalFingerprint + "\nkit_keys: " + ps0.ApprovalFingerprint + "\n"); Beh(st, api);
                Directory.CreateDirectory(eng.P.StampedDir); foreach (var old in Directory.GetFiles(eng.P.StampedDir, "Ask-My-Model-Visual.*.pbiviz")) File.Delete(old);   /* (this tool's own from the run before: the counter starts again below, and would give the same name) */ File.WriteAllText(Path.Combine(eng.P.StampedDir, "last-stamp.json"), "{\"build\":3,\"version\":\"1.24.0.3\",\"url\":\"https://ai.company.com\"}"); File.WriteAllText(Path.Combine(eng.P.StampedDir, "askMyModelServiceB7E41C2A9D3F4E68A1C5.1.24.0.3.pbiviz"), "x"); }
            if (servers)
            {
                var s = new ServerProfile { Name = "Production server", Host = "127.0.0.1", SshPort = port, BridgePort = 3220, HostKeyLine = File.ReadAllText(Path.Combine(dir, "hostkey.txt")).Trim() };
                if (viewer) s.User = ServerRules.ViewerAccount;
                ServerLink.MakeKey(eng.P, s); s.AdminKeyEnc = ServerLink.Protect(new string('k', 40)); ServerLink.Save(eng.P, new List<ServerProfile> { s }, s.Name);
                if (st != null) ServerLink.SaveSnapshot(eng.P, s.Name, new Snapshot { CheckedUtc = at ?? DateTime.UtcNow, Reached = true, StatusText = st, Api = api });
            }
            var f = new ServersForm(eng) { StartPosition = FormStartPosition.Manual, Location = new Point(0, 0), Text = "Ask My Model Server Panel" };
            if (w > 0) f.ClientSize = new Size(w, h);
            f.Show(); Pump(500); return f;
        }
        // a row, a group or an entry pressed as a screen reader does it
        static void Press(ServersForm f, string name) { var v = ((PageView[])G(f, "views"))[Math.Min(5, ((TabControl)G(f, "tabs")).SelectedIndex)].View; var o = v.AccessibilityObject; for (var i = 0; i < o.GetChildCount(); i++) if (o.GetChild(i).Name.StartsWith(name)) { o.GetChild(i).DoDefaultAction(); Pump(60); return; } Console.WriteLine("NOT FOUND " + name); }
        // three servers of different kinds: the bell, and which server runs what
        static void Many(string lin, string win, string bad)
        {
            string kit = Environment.GetEnvironmentVariable("RPKIT"), was = Environment.GetEnvironmentVariable("RPWAS"); var eng = new Engine(Path.Combine(dir, "r-many")); var l = new List<ServerProfile>(); var kits = Path.Combine(dir, "r-many", "kits"); foreach (var n in new[] { "Linux\\Ask-My-Model-ServerKit-" + kit + ".tar.gz", "Windows\\Ask-My-Model-ServerKit-Windows-" + kit + ".tar.gz" }) { Directory.CreateDirectory(Path.GetDirectoryName(Path.Combine(kits, n))); File.WriteAllText(Path.Combine(kits, n), "x"); } ServerLink.SaveState(eng.P, new PanelState { KitFolder = kits });
            foreach (var x in new[] { "Production server", "Branch office", "Test server", "New server" }) { var s = new ServerProfile { Name = x, Host = "127.0.0.1", SshPort = port, BridgePort = 3220, HostKeyLine = File.ReadAllText(Path.Combine(dir, "hostkey.txt")).Trim() }; ServerLink.MakeKey(eng.P, s); s.AdminKeyEnc = ServerLink.Protect(new string('k', 40)); l.Add(s); if (x != "New server") ServerLink.SaveSnapshot(eng.P, x, new Snapshot { CheckedUtc = DateTime.UtcNow.AddMinutes(x[0] == 'P' ? -1 : -200), Reached = true, StatusText = x[0] == 'B' ? win.Replace("release: " + kit, "release: " + was) : x[0] == 'T' ? bad.Replace("release: " + kit, "release: " + was) : lin, Api = Good() }); }
            ServerLink.Save(eng.P, l, l[0].Name); var f = new ServersForm(eng) { StartPosition = FormStartPosition.Manual, Location = new Point(0, 0), Text = "Ask My Model Server Panel" }; f.Show(); Past(f); Pump(1200); Belled(f, "16-many-bell"); C(f, "GoPlace", 5, 2); Pump(200); Press(f, "Branch office"); Pump(200); Shot(f, "16-many-versions"); C(f, "GoPlace", 1, 1); Pump(100); ((Toasts)G(f, "toasts")).Problem("Production server: The AI engine is not running: questions that need the AI fail.", "See it", null); Pump(300); Shot(f, "16-many-toast"); Close(f);
        }
        static void Ring(ServersForm f, int i) { ((Control)G(f, "use")).AccessibilityObject.GetChild(i).DoDefaultAction(); Pump(250); }
        static void Belled(ServersForm f, string name) { var b = (Bell)G(f, "bell"); b.Toggle(); Pump(200); Shot(f, name); b.Shut(); Pump(50); }
        static void Searching(ServersForm f, string words) { var b = ((Control)G(f, "find")).Controls.OfType<TextBox>().First(); b.Text = words; }
        static void Pages(ServersForm f, string pre)
        {
            var tabs = (TabControl)G(f, "tabs"); var names = new[] { "home", "ai", "reports", "people", "address", "updates", "activity" };
            for (var i = 0; i < 7; i++) { tabs.SelectedIndex = i; Pump(120); Shot(f, pre + "-" + (i + 1) + names[i]); }
            tabs.SelectedIndex = 0;
        }
        static int Way = -1;
        static void Dialog(ServersForm f, string method, string name, int ms = 1500, object[] args = null)
        {
            var t = new System.Windows.Forms.Timer { Interval = ms }; var tries = 0;
            t.Tick += (s, a) =>
            {
                var d = Application.OpenForms.Cast<Form>().LastOrDefault(x => x != f && x.Visible);
                if (d == null) { if (++tries > 6) t.Stop(); return; }
                // (a list: one line chosen, so that its buttons are there)
                t.Stop(); var lv = All(d).OfType<ListView>().FirstOrDefault(); if (lv != null && lv.Items.Count > 1 && (name.StartsWith("41") || name.StartsWith("42"))) { lv.Items[name.StartsWith("41") ? lv.Items.Count - 1 : 1].Selected = true; Pump(400); Console.WriteLine(name + " chosen " + lv.SelectedItems.Count + " of " + lv.Items.Count + ", " + string.Join(",", All(d).OfType<Button>().Where(b => b.Visible).Select(b => b.Text))); }
                // (Add a server: who you are is chosen, with a name and an address typed)
                if (Way >= 0) { var dr = All(d).OfType<Drop>().ToList(); dr[0].SelectedIndex = Way == 3 ? 0 : Way; dr[1].SelectedIndex = Way == 3 ? 1 : 0; var tb = All(d).OfType<TextBox>().Where(x => !x.ReadOnly).ToList(); tb[0].Text = "Production server"; tb[1].Text = "ai.example.com"; foreach (var x in tb.Where(x => x.AccessibleName == "Admin name")) x.Text = "it.admin"; Pump(500); }
                Shot(d, name); Audit(d, name);
                foreach (var x in Application.OpenForms.Cast<Form>().Where(x => x != f).Reverse().ToList()) x.Close();
            };
            t.Start(); try { C(f, method, args ?? new object[0]); } catch (Exception e) { Console.WriteLine(method + ": " + e.GetBaseException().Message); }
            Pump(ms + 400); t.Stop(); while ((bool)G(f, "busy")) Pump(100);
        }
        static IEnumerable<Control> All(Control c) { foreach (Control x in c.Controls) { yield return x; foreach (var y in All(x)) yield return y; } }
        // cut text: a label or button whose words need more room than it has; controls out of the window; names for a screen reader
        static void Audit(Form f, string name)
        {
            foreach (var c in All(f).Where(x => x.Visible && x.Text.Length > 0 && !(x is TextBox) && !(x is ComboBox) && !(x is TabPage) && !(x is Form)))
            {
                var l = c as Label; if (l != null && l.AutoSize) { if (c.Parent != null && (c.Right > c.Parent.ClientSize.Width || c.Bottom > c.Parent.ClientSize.Height) && !(c.Parent is ScrollableControl && ((ScrollableControl)c.Parent).AutoScroll)) Console.WriteLine("  CUT(auto) " + name + ": \"" + c.Text.Substring(0, Math.Min(50, c.Text.Length)) + "\" right " + c.Right + "/" + c.Parent.ClientSize.Width); continue; }
                var need = TextRenderer.MeasureText(c.Text, c.Font, new Size(Math.Max(10, c.Width - c.Padding.Horizontal - (c is Button ? 10 : 0)), int.MaxValue), l != null ? TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl : TextFormatFlags.SingleLine);
                if (need.Height > c.Height + 1 || (l == null && need.Width > c.Width + 2)) Console.WriteLine("  CUT " + name + ": " + c.GetType().Name + " \"" + c.Text.Substring(0, Math.Min(70, c.Text.Length)) + "\" needs " + need + " has " + c.Size);
            }
        }
        static int Main(string[] a)
        {
            var rc = 0; var th = new Thread(() => { rc = Run(a); }); th.SetApartmentState(ApartmentState.MTA); th.Start(); th.Join(); return rc;
        }
        static int Run(string[] a)
        {
            var d = CreateDesktop("rpux" + a[0], IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero); if (d == IntPtr.Zero || !SetThreadDesktop(d)) { Console.WriteLine("no desktop " + Marshal.GetLastWin32Error()); return 2; }
            dir = AppDomain.CurrentDomain.BaseDirectory; port = int.Parse(a[0]); outd = Path.Combine(dir, "out"); AskMyModel.Log.File = Path.Combine(dir, "panel.log");
            // (1.6.0) movements at their end at once; RPSCALE=150: as on a screen with 150% scaling
            Motion.Still = Environment.GetEnvironmentVariable("RPMOVE") == null; Dpi.K = float.Parse(Environment.GetEnvironmentVariable("RPSCALE") ?? "100") / 100f;
            Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) Console.WriteLine("dpi " + g.DpiX + " screen " + Screen.PrimaryScreen.Bounds + " work " + Screen.PrimaryScreen.WorkingArea);
            for (var i = 0; i < 50 && !File.Exists(Path.Combine(dir, "hostkey.txt")); i++) Thread.Sleep(100);
            try { Scenes(a[1]); } catch (Exception e) { Console.WriteLine("SCENE FAILED " + e); }
            return 0;
        }
        static void Close(ServersForm f) { while ((bool)G(f, "busy")) Pump(100); f.Close(); Pump(100); }
        static void Scenes(string which)
        {
            string lin = Status(false, false, false, false, false), win = Status(true, true, false, false, false), vw = Status(false, true, true, false, false), bad = Status(false, false, false, false, true);
            if (which == "pages")
            {
                Beh(lin, Api(false));
                var f = Open("r-empty", null, null, false, false, 0, 0); Shot(f, "00-noserver-home"); C(f, "GoPage", 1); Pump(100); Shot(f, "00-noserver-ai"); C(f, "GoPage", 6); Pump(100); Shot(f, "00-noserver-activity"); Close(f);
                f = Open("r-new", null, null, false, true, 0, 0); Shot(f, "01-notchecked-home"); Close(f);
                f = Open("r-lin", lin, Api(false), false, true, 0, 0); Pages(f, "10-linux"); Audit(f, "main"); Close(f);
                f = Open("r-linmin", lin, Api(false), false, true, 924, 601); Pages(f, "11-min"); Close(f);
                f = Open("r-win", win, Api(false), false, true, 0, 0, null, true); Pages(f, "12-win"); Close(f);
                f = Open("r-view", vw, Api(false), true, true, 0, 0); Pages(f, "13-viewer"); Belled(f, "13-viewer-bell"); C(f, "GoPlace", 3, 1); Pump(300); Shot(f, "13-viewer-access"); Close(f);
                Many(lin, win, bad);
                f = Open("r-bad", bad, Api(true), false, true, 0, 0); Shot(f, "14-bad-home"); Belled(f, "14-bad-bell"); f.ClientSize = new Size(640, 430); Pump(200); Belled(f, "14-bad-bell-small"); C(f, "GoPlace", 3, 1); Pump(900); Shot(f, "14-bad-access-small"); Close(f);
                f = Open("r-stale", lin, Api(false), false, true, 0, 0, DateTime.UtcNow.AddHours(-20)); Shot(f, "15-stale20h-home"); Close(f);
            }
            if (which == "live")
            {
                good = true; Beh(lin, Good());
                var f = Open("r-live", lin, Good(), false, true, 0, 0, null, true); var lv = (ListView)G(f, "signedNow");
                C(f, "GoPage", 3); Pump(200); lv.Items[12].Selected = true; lv.Items[12].Focused = true; lv.EnsureVisible(13); Pump(100);
                Console.WriteLine("before live: selected " + lv.SelectedItems.Count + " top " + (lv.TopItem == null ? -1 : lv.TopItem.Index)); Shot(f, "20-people-before");
                ((CheckBox)G(f, "live")).Checked = true; Pump(200); C(f, "LiveTick"); var n = 0; while ((bool)G(f, "liveInFlight") && n++ < 100) Pump(100); Pump(200);
                Console.WriteLine("after live: selected " + lv.SelectedItems.Count + " top " + (lv.TopItem == null ? -1 : lv.TopItem.Index)); Shot(f, "21-people-after");
                // the server stops answering
                File.WriteAllText(Path.Combine(dir, "beh.json"), "{\"bridge\":\"down\",\"act\":{\"status\":{\"code\":255,\"err\":\"ssh: connect to host 10.20.0.15 port 22: Connection timed out\\n\"}}}");
                C(f, "GoPage", 0); C(f, "LiveTick"); n = 0; while ((bool)G(f, "liveInFlight") && n++ < 100) Pump(100); Pump(200);
                Console.WriteLine("unreachable: pill=" + ((Pill)G(f, "pill")).Text + " footer=" + ((Label)G(f, "footer")).Text); Shot(f, "22-unreachable");
                C(f, "Render"); Pump(100); Console.WriteLine("after any redraw (kits read, visual prepared): pill=" + ((Pill)G(f, "pill")).Text); Shot(f, "23-unreachable-redraw");
                Beh(lin, Api(false)); C(f, "LiveTick"); n = 0; while ((bool)G(f, "liveInFlight") && n++ < 100) Pump(100); Pump(200);
                Console.WriteLine("answers again: pill=" + ((Pill)G(f, "pill")).Text + " footer=" + ((Label)G(f, "footer")).Text); Shot(f, "24-back"); Close(f);
                // refresh with a dead server on a clean window
                File.WriteAllText(Path.Combine(dir, "beh.json"), "{\"bridge\":\"down\",\"act\":{\"status\":{\"code\":255,\"err\":\"ssh: connect to host 10.20.0.15 port 22: Connection timed out\\n\"}}}");
                f = Open("r-live2", lin, Good(), false, true, 0, 0, null, true); C(f, "RefreshStatus"); while ((bool)G(f, "busy")) Pump(100); Pump(100); Shot(f, "25-refresh-fails"); Close(f);
            }
            if (which == "act")
            {
                good = true; Beh(lin, Good());
                var f = Open("r-act", lin, Good(), false, true, 1280, 800, null, true); Past(f); C(f, "GoPage", 6); C(f, "LoadUsers"); while ((bool)G(f, "busy")) Pump(100); Pump(100); Shot(f, "30-users");
                ((TabControl)G(f, "actTabs")).SelectedIndex = 1; Pump(100); Shot(f, "31-logs-empty"); C(f, "LoadLogs"); while ((bool)G(f, "busy")) Pump(100); Pump(100); Shot(f, "32-logs-problems");
                var show = (ComboBox)G(f, "logShow"); show.SelectedIndex = 1; Pump(100); Shot(f, "33-logs-all");
                foreach (LogRow r in (List<LogRow>)G(f, "logRows")) if (r.Id == "a1b2c301" || r.Id == "a1b2c302") Console.WriteLine("log row " + r.Id + ": " + r.What + " | " + r.Level + " | " + r.Details);
                ((TabControl)G(f, "actTabs")).SelectedIndex = 2; Pump(100); Shot(f, "34-history"); f.ClientSize = new Size(924, 601); ((TabControl)G(f, "actTabs")).SelectedIndex = 1; Pump(100); Shot(f, "35-logs-min"); ((TabControl)G(f, "actTabs")).SelectedIndex = 0; Pump(100); Shot(f, "36-users-min"); Close(f);
            }
            if (which == "dlg")
            {
                Beh(lin, Api(false));
                var f = Open("r-dlg", win, Api(false), false, true, 0, 0, null, true);
                Dialog(f, "AddressWindow", "40-address"); Dialog(f, "Model", "41-models", 2500); Dialog(f, "CloudAisWindow", "42-cloud", 2500); Dialog(f, "AiSettingsWindow", "44-aisettings"); Dialog(f, "ApprovalKeyWindow", "45-approval");
                Dialog(f, "VisualType", "46-visualtype"); Dialog(f, "VisualAddress", "47-visualaddress"); Dialog(f, "Restart", "48-restart"); Dialog(f, "RestartPart", "49-restartpart", 1200, new object[] { "bridge" }); Dialog(f, "SignOutAll", "50-signoutall"); Dialog(f, "RollBack", "51-rollback"); Dialog(f, "TechnicalDetails", "52-details"); Dialog(f, "EditProfile", "53-settings", 1200, new object[] { null }); foreach (var way in new[] { 0, 1, 2, 3 }) { Way = way; Dialog(f, "EditProfile", "66-add-" + new[] { "first", "admin", "viewer", "first-windows" }[way], 1200, new object[] { null }); } Way = -1; Dialog(f, "RemoveProfile", "54-remove");
                Close(f);
            }
            if (which == "more")
            {
                good = true; more_ = "\"backup\":{\"out\":" + Q("Backup made: /data/ask-my-model/backups/2026-12-24-170455.tar.gz") + "}"; var ok = Good();
                Beh(lin, ok);
                var f = Open(Environment.GetEnvironmentVariable("RPROOT") ?? "r-good", lin, ok, false, true, 0, 0, null, true); Shot(f, "70-good-home"); f.ClientSize = new Size(f.ClientSize.Width, 960); Pump(200); Shot(f, "71-good-home-tall"); C(f, "FoldMenu", true); Pump(200); Shot(f, "78-menu-folded"); C(f, "FoldMenu", false); Pump(200);
                Press(f, "AI service"); Pump(150); Shot(f, "70-details"); Press(f, "AI service"); Ring(f, 0); Shot(f, "77-use-memory"); Ring(f, 0); Ring(f, 1); Shot(f, "77-use-processor"); Ring(f, 1); Ring(f, 2); Shot(f, "77-use-disk"); Ring(f, 2); var was_ = f.ClientSize; f.ClientSize = new Size(760, 860); Pump(200); Shot(f, "77-use-760"); f.ClientSize = new Size(620, 860); Pump(200); Shot(f, "77-use-620"); f.ClientSize = was_; Pump(200); Press(f, "Services, closed"); Press(f, "Whole server"); Pump(150); Shot(f, "77-good-details"); Press(f, "Services, open"); Press(f, "Whole server"); Searching(f, "restart"); Pump(150); Shot(f, "79-find"); Searching(f, "");
                C(f, "GoPage", 1); Pump(200); Shot(f, "72-good-ai"); C(f, "GoPlace", 1, 1); Pump(150); Shot(f, "72-good-ai-models"); C(f, "GoPlace", 1, 2); Pump(150); Press(f, "Response time limit"); Pump(150); Shot(f, "72-good-ai-settings"); C(f, "GoPage", 2); Pump(150); Shot(f, "73-good-reports"); C(f, "GoPlace", 2, 1); Pump(150); Shot(f, "73-good-visual");
                C(f, "GoPlace", 3, 0); Pump(200); ((ListView)G(f, "signedNow")).Items[2].Selected = true; Pump(100); Shot(f, "74-good-people"); C(f, "GoPlace", 3, 1); Pump(1500); Shot(f, "74-good-access"); Press(f, "helpdesk"); Pump(200); Shot(f, "74-good-person"); Press(f, "helpdesk"); Belled(f, "80-bell"); C(f, "GoPlace", 5, 0); Pump(150); Shot(f, "75-good-updates"); C(f, "GoPlace", 5, 1); Pump(150); Shot(f, "75-good-backups"); C(f, "GoPlace", 4, 0); Pump(150); Shot(f, "76-good-address"); C(f, "GoPlace", 4, 1); Pump(150); Shot(f, "76-good-approval"); C(f, "GoPlace", 4, 2); ((List<CardRow>)G(G(f, "linkCard"), "rows"))[0].Right = "10.20.0.15"; C(f, "ShowPage"); Pump(150); Shot(f, "76-good-connection");
                C(f, "GoPage", 0); 
                Dialog(f, "UpdateKnowledge", "80-knowledge"); Dialog(f, "AiEngineWindow", "81-aiengine", 2000); Dialog(f, "AddPerson", "82-addperson"); Nested(f, "CloudAisWindow", "Add", "83-addcloud", 2000);
                Dialog(f, "PrepareVisual", "84-prepared", 6000); Dialog(f, "VisualAddress", "89-visualaddress"); Dialog(f, "Password", "90-updatepw", 1500, new object[] { "Install update", "Install Ask-My-Model-ServerKit-" + Environment.GetEnvironmentVariable("RPKIT") + ".tar.gz on Production server?" + Environment.NewLine + "The server checks the approval, backs up, switches, and rolls back automatically if the new release does not respond. Everyone signed in must sign in again." + Environment.NewLine + Environment.NewLine + "Approval password:", false, null }); Dialog(f, "Backup", "85-backup", 2500); Dialog(f, "UpgradeEngine", "86-upgradeengine"); Close(f); good = false; more_ = "";
                Beh(win, Api(false), "\"web-settings\":{\"out\":" + Q("\n# /etc/apache2/sites-available/ask-my-model.conf    (modules: sudo a2enmod ssl proxy proxy_http headers)\n# then: sudo a2ensite ask-my-model && sudo apachectl configtest && sudo systemctl reload apache2\n<VirtualHost *:80>\n    ServerName ai.company.com\n    Redirect permanent / https://ai.company.com/\n</VirtualHost>\n<VirtualHost *:443>\n    ServerName ai.company.com\n    SSLEngine on\n    SSLCertificateFile      /path/to/certificate.crt\n    SSLCertificateKeyFile   /path/to/private.key\n    SSLCertificateChainFile /path/to/ca-chain.crt\n    SSLProtocol             -all +TLSv1.2 +TLSv1.3\n    ProxyPreserveHost On\n    ProxyRequests     Off\n    ProxyTimeout      130\n    LimitRequestBody  2097152\n    RequestHeader unset CF-Connecting-IP\n    <LocationMatch \"^/api/admin\">\n        Require all denied\n    </LocationMatch>\n    ProxyPass        / http://127.0.0.1:3220/ retry=0\n    ProxyPassReverse / http://127.0.0.1:3220/\n    ErrorLog  ${APACHE_LOG_DIR}/ask-my-model-error.log\n    CustomLog ${APACHE_LOG_DIR}/ask-my-model-access.log combined\n</VirtualHost>") + "}"); f = Open("r-goodw", win, Api(false), false, true, 0, 0, null, true); Nested(f, "AddressWindow", "Show...", "87-websettings", 2000); C(f, "GoPage", 3); Pump(200); Shot(f, "88-win-people"); Close(f);
            }
            if (which == "dpi")
            {
                Beh(win, Api(false)); var f = Open("r-dpi", win, Api(false), false, true, 0, 0, null, true); Pages(f, "60");
                Dialog(f, "AiSettingsWindow", "61-aisettings"); Dialog(f, "AddressWindow", "62-address"); Dialog(f, "CloudAisWindow", "63-cloud", 2500); Dialog(f, "ApprovalKeyWindow", "64-approval"); Dialog(f, "EditProfile", "65-settings", 1200, new object[] { null }); Close(f);
            }
            // (1.6.0) movement, delays and double clicks, measured on the real window (RPMOVE=1)
            if (which == "moves")
            {
                Action<string, bool, string> say = (what, ok, d) => Console.WriteLine((ok ? "ok   " : "BAD  ") + what + (d.Length > 0 ? "  [" + d + "]" : "")); good = true; more_ = "\"backup\":{\"delay\":1500,\"out\":" + Q("Backup made: /data/ask-my-model/backups/2026-12-29-170455.tar.gz") + "}"; Beh(lin, Good()); var f = Open("r-moves", lin, Good(), false, true, 0, 0, null, true); Pump(900);
                var nav = (Control)G(f, "sideHost"); var tabs = (TabControl)G(f, "tabs"); var at = 0; say("this PC lets windows move", !Motion.Off, ""); Func<int, List<int>> widths = ms => { var l = new List<int>(); var w = System.Diagnostics.Stopwatch.StartNew(); while (w.ElapsedMilliseconds < ms) { Application.DoEvents(); if (l.Count == 0 || l[l.Count - 1] != nav.Width) l.Add(nav.Width); Thread.Sleep(3); } return l; };
                C(f, "FoldMenu", true); Pump(100); say("the list folds away and the page takes its room", !nav.Visible && ((Control)G(f, "middle")).Left == ((Control)G(f, "rail")).Right, ""); C(f, "FoldMenu", false); Pump(100); say("...and comes back as wide as it was", nav.Visible && nav.Width == Dpi.S(252), nav.Width + "");
                var w1 = System.Diagnostics.Stopwatch.StartNew(); C(f, "GoPage", 1); var took = w1.ElapsedMilliseconds; say("a page answers within 100 ms", took <= 100, took + " ms"); w1.Restart(); while (Motion.Running > 0 && w1.ElapsedMilliseconds < 2000) { Application.DoEvents(); Thread.Sleep(2); at++; } say("...and has arrived within 300 ms", w1.ElapsedMilliseconds <= 300, w1.ElapsedMilliseconds + " ms"); say("...nothing is left over it", !All(f).Any(x => x.GetType().Name == "Entering"), "");
                for (var i = 0; i < 12; i++) { C(f, "GoPage", i % 7); Pump(25); } Pump(500); say("jumping through the pages ends on the last one, with nothing left over", tabs.SelectedIndex == 4 && !All(f).Any(x => x.GetType().Name == "Entering") && Motion.Running == 0, tabs.SelectedIndex + " " + Motion.Running);
                C(f, "GoPage", 0); Pump(400); var toasts = (Toasts)G(f, "toasts"); var sent = !File.Exists(Path.Combine(dir, "fakessh.log")) ? 0 : File.ReadAllLines(Path.Combine(dir, "fakessh.log")).Count(x => x.Contains("EXEC backup")); C(f, "Backup"); Pump(150); say("a short wait says nothing yet", !toasts.Texts.Any(), string.Join("|", toasts.Texts)); Pump(500); say("after 0.3 s it says what runs", toasts.Texts.Count() == 1, string.Join("|", toasts.Texts)); Shot(f, "90-running"); f.GetType(); C(f, "Backup"); Pump(300); say("a second select while it runs: one friendly word, no second backup", toasts.Texts.Count() == 2, string.Join("|", toasts.Texts)); C(f, "Backup"); C(f, "Backup"); Pump(200); say("...said once, however often it is clicked", toasts.Texts.Count() == 2, string.Join("|", toasts.Texts)); Shot(f, "91-busy");
                while ((bool)G(f, "busy")) Pump(50); Pump(700); say("done is said, and what ran is gone", toasts.Texts.Count() == 1 && toasts.Texts.Any(x => x == "The backup is made") && !toasts.Texts.Any(x => x.Contains("Making a backup")), string.Join("|", toasts.Texts)); while ((bool)G(f, "busy")) Pump(50); Pump(300); Shot(f, "92-done"); say("one backup reached the server", File.ReadAllLines(Path.Combine(dir, "fakessh.log")).Count(x => x.Contains("EXEC backup")) == sent + 1, ""); Pump(21500); say("messages leave by themselves", !toasts.Texts.Any(), string.Join("|", toasts.Texts));
                // a double click is one click
                var tile = All(f).OfType<Button>().First(x => x.Text == "Actions"); var hits = 0; var probe = new Button { Text = "probe", Bounds = new Rectangle(0, 0, 80, 30), Parent = f }; probe.BringToFront(); probe.Click += (s, a) => hits++; foreach (var m in new[] { 0x201, 0x202, 0x203, 0x202 }) PostMessage(probe.Handle, m, (IntPtr)1, (IntPtr)((10 << 16) | 10)); Pump(200); say("a double select on a button is one select", hits == 1, hits + ""); f.Controls.Remove(probe);
                // typing: the list follows once
                var draws = 0; var ll = (ListView)G(f, "logList"); C(f, "GoPage", 6); ((TabControl)G(f, "actTabs")).SelectedIndex = 1; C(f, "LoadLogs"); while ((bool)G(f, "busy")) Pump(50); Pump(300); ((ComboBox)G(f, "logShow")).SelectedIndex = 1; Pump(200); var all = ll.Items.Count; var box = (TextBox)G(f, "logSearch"); foreach (var ch in "failed") { box.Text += ch; Pump(40); if (ll.Items.Count != all) draws++; } say("while typing, the list waits", draws == 0 && all > 5, all + " rows"); Pump(400); say("...then it follows", ll.Items.Count > 0 && ll.Items.Count < all, ll.Items.Count + " rows"); box.Text = "";
                // a dialog comes up and the window behind steps back, then all is as before
                C(f, "GoPage", 0); Pump(400); var seen = new List<double>(); var shaded = false; var tm = new System.Windows.Forms.Timer { Interval = 15 }; var n = 0; tm.Tick += (s, a) => { var d = Last(f); if (d == null) return; seen.Add(d.Opacity); shaded |= f.Controls.OfType<Shade>().Any(); if (++n == 40) { Shot(f, "93-behind"); d.Close(); } }; tm.Start(); C(f, "AiSettingsWindow"); tm.Stop(); say("a dialog fades in", seen.Count > 5 && seen.First() < 0.9 && seen.Last() == 1, string.Join(" ", seen.Take(14).Select(x => x.ToString("0.00", CultureInfo.InvariantCulture)))); say("...the window behind it steps back", shaded, ""); Pump(100); say("...and comes back", !f.Controls.OfType<Shade>().Any(), "");
                Motion.Still = true; C(f, "GoPage", 2); say("no animations wanted: at the end at once", Motion.Running == 0, ""); Close(f); good = false; more_ = "";
            }
            // (1.7.0) every width: nothing over anything else, nothing out of the window, the page always has room
            if (which == "layout")
            {
                Beh(lin, Api(false)); var f = Open("r-lay", lin, Api(false), false, true, 1500, 900); var mid = (Control)G(f, "middle"); var inf = (Control)G(f, "info"); var side = (Control)G(f, "sideHost");
                foreach (var w in new[] { 1500, 1180, 1000, 900, 880, 760, 620 })
                {
                    f.ClientSize = new Size(w, 700); Pump(150); foreach (var page in new[] { 0, 1, 3, 6 }) { C(f, "GoPage", page); Pump(80); Shot(f, "lay-" + w + "-" + page); }
                    C(f, "GoPage", 0); Pump(60); Press(f, "AI service"); Pump(120); Shot(f, "lay-" + w + "-open"); var all = f.Controls.Cast<Control>().Where(x => x.Visible && x != (Control)G(f, "top")).ToList(); var over = all.SelectMany((x, i) => all.Skip(i + 1).Where(y => x.Bounds.IntersectsWith(y.Bounds)).Select(y => x.GetType().Name + "/" + y.GetType().Name)).ToList();
                    Console.WriteLine(w + ": list " + (side.Visible ? side.Width : 0) + ", page " + (mid.Visible ? mid.Width : 0) + ", details " + inf.Width + (over.Count > 0 ? "  OVER " + string.Join(",", over) : "")); C(f, "Shut"); Pump(50);
                }
                Close(f);
            }
            if (which == "keys")
            {
                Beh(lin, Api(false)); var f = Open("r-keys", lin, Api(false), false, true, 0, 0);
                Console.WriteLine("tab stops on Home, in order:"); Control c = f; var first = (Control)null; for (var i = 0; i < 400; i++) { c = f.GetNextControl(c, true); if (c == null) break; if (c.CanSelect && c.TabStop && c.Visible) Console.WriteLine("  " + c.GetType().Name + " \"" + (c.AccessibleName ?? c.Text) + "\""); }
                foreach (var n in new[] { "rail", "side", "notices", "numbers", "pill", "info" }) { var k = (Control)G(f, n); Console.WriteLine(n + ": canSelect " + k.CanSelect + ", tabstop " + k.TabStop + ", acc name \"" + k.AccessibilityObject.Name + "\", role " + k.AccessibilityObject.Role + ", children " + k.AccessibilityObject.GetChildCount()); }
                foreach (var n in new[] { "pick", "logSearch", "logShow", "period", "signedNow", "logList" }) { var k = (Control)G(f, n); Console.WriteLine(n + ": acc name \"" + k.AccessibilityObject.Name + "\""); }
                Close(f);
            }
        }
    }
}
