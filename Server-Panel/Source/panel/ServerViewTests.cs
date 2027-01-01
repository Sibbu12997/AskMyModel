// Tests of the Servers window's words and numbers (ServerView.cs, ServerHistory.cs); run by CoreTests.exe.
// The status text is what the owner's server really returned on 26 Nov 2026 (the screen that read "67413606400 total").
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using AskMyModel;

static class ServerViewTests
{
    const string StatusText = "time: 2026-11-26T16:26:19Z\nservice.ask-my-model: active (enabled)\nservice.ollama: active (enabled)\nservice.ask-my-model-quicktunnel: active (enabled)\n"
        + "release: 2.2.28-20261126-162518\nbridge: {\"ok\":true,\"version\":\"2.2.28-service\"}\nollama.version: 0.40.18\nai.model: qwen2.5:3b-instruct\n"
        + "memory: 67413606400 total, 60981497856 available\ndisk.data: 1901247307776 total, 1224747261952 free\nload: 0.08 0.08 0.08\nuptime.seconds: 2107920\n"
        + "public_url: https://desired-pulled-paste-work.trycloudflare.com\ntunnel_url: https://desired-pulled-paste-work.trycloudflare.com\n";
    const string Api = "{\"at\":\"2026-11-26T16:26:20.000Z\",\"server\":{\"host\":\"datawarehouse-pbi\",\"platform\":\"Linux 7.0\",\"cpus\":16,\"load\":[0.08,0.08,0.08],"
        + "\"memory\":{\"totalBytes\":67413606400,\"freeBytes\":1600000000,\"usedPct\":97.6},\"uptimeSeconds\":2107920,\"disk\":{\"path\":\"/data/ask-my-model\",\"totalBytes\":1901247307776,\"freeBytes\":1224747261952,\"usedPct\":35.6}},"
        + "\"bridge\":{\"version\":\"2.2.28-service\",\"node\":\"v22.23.5\",\"uptimeSeconds\":120,\"memory\":{\"rssBytes\":104857600,\"heapUsedBytes\":5,\"maxBytes\":null},\"signedIn\":3,\"publicUrl\":\"https://desired-pulled-paste-work.trycloudflare.com\",\"aiModel\":\"qwen2.5:3b-instruct\"},"
        + "\"ai\":{\"reachable\":true,\"version\":\"0.40.18\",\"installed\":[{\"name\":\"qwen2.5:3b-instruct\",\"sizeBytes\":1900000000,\"modified\":null}],\"loaded\":[],\"error\":null,\"configuredModelInstalled\":true},\"modelDownload\":null}";

    public static void Run(Action<string, bool> T)
    {
        var now = new DateTime(2026, 11, 26, 16, 30, 0, DateTimeKind.Utc);
        var utc = TimeZoneInfo.Utc;

        // ---- JSON
        var j = MiniJson.Parse("{\"a\":{\"b\":[1,2,{\"c\":\"x\\\"y\\u0041\"}],\"n\":null,\"t\":true},\"e\":-1.5e2}");
        T("view: json nested", MiniJson.Num(j, "e") == -150 && (MiniJson.List(j, "a", "b")[2] as Dictionary<string, object>)["c"].ToString() == "x\"yA" && MiniJson.Str(j, "a", "t") == "true");
        T("view: json null is null", MiniJson.Get(j, "a", "n") == null && MiniJson.Str(j, "a", "n") == null && MiniJson.Str(j, "a", "missing", "x") == null);
        T("view: not json", MiniJson.Parse("not json") == null && MiniJson.Parse("{\"a\":1} x") == null && MiniJson.Parse("") == null && MiniJson.Parse("{\"a\":") == null);

        // ---- words
        T("view: sizes for people", Words.Size(67413606400) == "62.8 GB" && Words.Size(1901247307776) == "1.73 TB" && Words.Size(1224747261952) == "1.11 TB" && Words.Size(104857600) == "100 MB" && Words.Size(double.NaN) == "-");
        T("view: durations", Words.Duration(2107920) == "24 days 9 hours" && Words.Duration(11520) == "3 hours 12 minutes" && Words.Duration(86400) == "1 day" && Words.Duration(300) == "5 minutes" && Words.Duration(40) == "under a minute");
        T("view: ago", Words.Ago(now.AddMinutes(-4), now) == "4 minutes ago" && Words.Ago(now.AddSeconds(-20), now) == "just now" && Words.Ago(now.AddHours(-1), now) == "1 hour ago" && Words.Ago(now.AddDays(-3), now) == "3 days ago");
        T("view: local stamp", Words.Stamp(new DateTime(2026, 11, 26, 21, 56, 19, DateTimeKind.Utc), utc, now) == "26 Nov 21:56" && Words.Stamp(new DateTime(2025, 1, 2, 3, 4, 5, DateTimeKind.Utc), utc, now, true) == "2 Jan 2025 03:04:05");
        T("view: release", Words.ReleaseVersion("2.2.28-20261126-162518") == "2.2.28" && Words.ReleaseDay("2.2.28-20261126-162518") == "26 Nov 2026" && Words.ReleaseVersion("") == null && Words.ReleaseDay("x") == null);
        T("view: seconds and percent", Words.Seconds(2034) == "2.0 seconds" && Words.Seconds(45200) == "45 seconds" && Words.Percent(6, 60) == "10%" && Words.Percent(1, 0) == "-");

        // ---- health
        var h = Health.From(ServerStatus.Parse(StatusText), Api);
        T("view: services", h.Bridge == Svc.Running && h.Engine == Svc.Running && h.Tunnel == Svc.Running && h.BridgeAnswers && h.BridgeVersion == "2.2.28");
        T("view: numbers", h.MemTotal == 67413606400 && h.MemAvailable == 60981497856 && h.DiskFree == 1224747261952 && h.Load == 0.08 && h.UptimeSeconds == 2107920 && h.Cores == 16 && h.SignedIn == 3);
        T("view: the AI's \"error\": null is no error", h.HasBridgeDetails && h.AiError == null && h.ApiProblem == null && h.AiReachable == true && h.ModelInstalled == true);
        double fill; T("view: processor", h.Processor(out fill) == "Idle, 16 cores" && fill < 0.01);
        var hx = Health.From(ServerStatus.Parse(StatusText.Replace("load: 0.08", "load: 17.5")), Api); T("view: processor overloaded", hx.Processor(out fill) == "Overloaded, 16 cores" && fill == 1);
        var hn = Health.From(ServerStatus.Parse(StatusText), "{\"error\":\"The secure connection to x did not open in time.\"}");
        T("view: admin pages not reached", !hn.HasBridgeDetails && hn.ApiProblem.StartsWith("The secure connection") && hn.SignedIn == -1 && hn.Cores == 0);
        T("view: service states", Health.State("inactive (enabled)") == Svc.Stopped && Health.State("failed (enabled)") == Svc.Failed && Health.State("") == Svc.NotSetUp && Health.State("-") == Svc.NotSetUp && Health.State("weird") == Svc.Unknown);
        var hb = Health.From(ServerStatus.Parse(StatusText.Replace("bridge: {\"ok\":true,\"version\":\"2.2.28-service\"}", "bridge: not answering")), null);
        T("view: bridge not answering", !hb.BridgeAnswers && hb.BridgeVersion == "");
        var hk = Health.From(ServerStatus.Parse(StatusText + "kit_key: SHA256:4RP65p/HwfJ9DDXM8Z16nL1EvI6VPWAK7Ci7KNDYw24\n"), Api);
        T("view: the trusted approval key", hk.KitKey == "SHA256:4RP65p/HwfJ9DDXM8Z16nL1EvI6VPWAK7Ci7KNDYw24" && h.KitKey == "");

        // ---- warnings
        Func<Health, WarnContext> ctx = x => new WarnContext { VisualUrl = "https://desired-pulled-paste-work.trycloudflare.com", ApprovalSet = true, ApprovalFingerprint = "SHA256:4RP65p/HwfJ9DDXM8Z16nL1EvI6VPWAK7Ci7KNDYw24", CheckedUtc = now.AddMinutes(-4), NowUtc = now };
        T("view: nothing to warn about", Warnings.For(h, ctx(h)).Count == 0 && Warnings.Worst(Warnings.For(h, ctx(h))) == Level.Ok);
        Func<string, string, List<Warning>> with = (a, b) => { var x = Health.From(ServerStatus.Parse(StatusText.Replace(a, b)), Api); return Warnings.For(x, ctx(x)); };
        T("view: warns bridge stopped", with("service.ask-my-model: active", "service.ask-my-model: failed").Any(w => w.Level == Level.Problem && w.Text.Contains("AI bridge is not running")));
        T("view: warns tunnel address changed", with("tunnel_url: https://desired-pulled-paste-work", "tunnel_url: https://other-name").Any(w => w.Level == Level.Problem && w.Text.Contains("address changed") && w.Fix.Contains("Temporary > Use it")));
        T("view: warns disk filling", with("1224747261952 free", "190124730777 free").Any(w => w.Level == Level.Notice && w.Text.Contains("filling up")) && with("1224747261952 free", "19012473077 free").Any(w => w.Level == Level.Problem && w.Text.Contains("almost full")));
        T("view: warns low memory", with("60981497856 available", "3370680320 available").Any(w => w.Level == Level.Problem && w.Text.Contains("low on memory")));
        T("view: warns visual for another address", Warnings.For(h, new WarnContext { VisualUrl = "https://old.trycloudflare.com", ApprovalSet = true, CheckedUtc = now, NowUtc = now }).Single().Text.Contains("another address"));
        T("view: warns no approval, old check, newer kit", Warnings.For(h, new WarnContext { VisualUrl = h.PublicUrl, ApprovalSet = false, NewerKit = "2.2.29", CheckedUtc = now.AddDays(-2), NowUtc = now }).Count == 3);
        T("view: warns another approval key trusted", Warnings.For(hk, new WarnContext { VisualUrl = h.PublicUrl, ApprovalSet = true, ApprovalFingerprint = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", CheckedUtc = now, NowUtc = now }).Any(w => w.Level == Level.Problem && w.Text.Contains("does not trust this panel's approval key")));
        T("view: newer kit", Warnings.NewerKit(new[] { "Ask-My-Model-ServerKit-2.2.27.tar.gz", "Ask-My-Model-ServerKit-2.2.29.tar.gz", "Ask-My-Model-ServerKit-2.2.29.tar.gz.sha256", "x.txt" }, "2.2.28-20261126-162518") == "2.2.29"
            && Warnings.NewerKit(new[] { "Ask-My-Model-ServerKit-2.2.28.tar.gz" }, "2.2.28-20261126-162518") == null && Warnings.NewerKit(new[] { "Ask-My-Model-ServerKit-2.2.10.tar.gz" }, "2.2.9-1") == "2.2.10");

        // ---- the bridge's log
        var log = new[]
        {
            "2026-11-26T12:56:20.000Z [auth] signed_in user=\"asha@company.com\" caller=\"ea37523a8279\" scopes=\"Dataset.Read.All\"",
            "2026-11-26T12:56:24.400Z [auth] asked_by user=\"asha@company.com\"",
            "2026-11-26T12:56:24.453Z [f306e5] request_received question=\"<12 chars #76ed96b6>\"",
            "2026-11-26T12:56:26.482Z [service] rest_query status=200 ms=1975 rows=5",
            "2026-11-26T12:56:26.482Z [f306e5] dax_result rows=5 truncated=false port=null summary=\"[__n],[__m1]\"",
            "2026-11-26T12:56:26.487Z [f306e5] request_completed mode=\"dynamic-dax\" totalMs=2034",
            "2026-11-26T12:57:00.000Z [aa11bb] request_received question=\"<30 chars #11112222>\"",
            "2026-11-26T12:57:00.100Z [aa11bb] shortlist confidence=0.8 figures=\"Sales Amt\"",
            "2026-11-26T12:58:20.000Z [aa11bb] request_failed stage=\"dax_planning\" kind=\"ollama_timeout\" totalMs=80000",
            "2026-11-26T12:59:00.000Z [cc22dd] request_completed mode=\"not_found\" reason=\"typed_name_not_in_report\" totalMs=310",
            "2026-11-26T12:59:30.000Z [service] rest_query status=403 ms=120",
            "2026-11-26T12:59:40.000Z [ee33ff] request_received question=\"<8 chars #33334444>\"",
            "something the panel has no words for, with an error in it",
        };
        var rows = ServerLogs.Bridge(log);
        var q1 = rows.First(r => r.Id == "f306e5");
        T("view: one row per question", rows.Count(r => r.Id == "f306e5") == 1 && q1.Raw.Count == 4 && q1.What == "Question answered" && q1.Level == Level.Ok && q1.Details == "2.0 seconds, 5 rows, read by the rules");
        // (1.1.31) who asked is in the question's own row; a "Question asked" row only when no question follows
        T("view: the question's row has who asked", q1.User == "asha@company.com" && q1.Ms == 2034 && !rows.Any(r => r.What == "Question asked"));
        var lone = ServerLogs.Bridge(new[] { "2026-11-26T12:00:00.000Z [auth] asked_by user=\"ravi@company.com\"", "2026-11-26T12:00:09.000Z [abcdef] request_completed mode=\"dynamic-dax\" totalMs=900" });
        T("view: asked but no question right after", lone.Count == 2 && lone[0].What == "Question asked" && lone[0].User == "ravi@company.com" && lone[1].User == "");
        var q2 = rows.First(r => r.Id == "aa11bb");
        T("view: a failed question in plain words", q2.What == "Question failed" && q2.Level == Level.Problem && q2.Details == "the AI took too long, 80 seconds");
        T("view: a question not answered", rows.First(r => r.Id == "cc22dd").What == "Question not answered" && rows.First(r => r.Id == "cc22dd").Level == Level.Notice && rows.First(r => r.Id == "cc22dd").Details.StartsWith("nothing in the report matched"));
        T("view: a question still running", rows.First(r => r.Id == "ee33ff").What == "Question (not finished)");
        T("view: sign-in and Power BI refusal", rows.Any(r => r.What == "User signed in" && r.User == "asha@company.com") && rows.Any(r => r.What == "Power BI refused a query" && r.Level == Level.Problem && r.Details.StartsWith("status 403")));
        var other = rows.Single(r => r.What == "Other");
        T("view: an unknown line is kept", other.Level == Level.Notice && other.Details.StartsWith("something the panel"));
        T("view: problems only, and search", ServerLogs.Filter(rows, true, "").All(r => r.Level != Level.Ok) && ServerLogs.Filter(rows, true, "").Count() == 4 && ServerLogs.Filter(rows, false, "ASHA").Count() == 2 && ServerLogs.Filter(rows, false, "76ed96b6").Single().Id == "f306e5");
        T("view: a key in a log line is masked", !ServerLogs.Bridge(new[] { "2026-11-26T12:00:00.000Z [admin] note ASKMYMODEL_SERVICE_ACCESS_KEY=abcdef0123456789" })[0].Raw[0].Contains("abcdef0123456789"));

        // ---- the tunnel's and the AI engine's log
        var svc = ServerLogs.Service(new[]
        {
            "2026-11-26T15:57:11+0000 datawarehouse-pbi cloudflared[4411]: 2026-11-26T15:57:11Z INF Requesting new quick Tunnel on trycloudflare.com...",
            "2026-11-26T15:57:12+0000 datawarehouse-pbi cloudflared[4411]: quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed",
            "2026-11-26T15:57:12+0000 datawarehouse-pbi systemd[1]: ask-my-model-quicktunnel.service: Main process exited, code=exited, status=1/FAILURE",
            "2026-11-26T16:20:01+0000 datawarehouse-pbi cloudflared[5000]: 2026-11-26T16:20:01Z INF |  https://desired-pulled-paste-work.trycloudflare.com  |",
            "2026-11-26T16:21:00+0000 datawarehouse-pbi ollama[900]: time=2026-11-26T16:21:00.000Z level=WARN source=server.go:1 msg=\"model took long to load\"",
            "-- No entries --",
        });
        T("view: tunnel refused in plain words", svc.Count == 5 && svc[0].What == "Asking Cloudflare for a tunnel" && svc[0].Level == Level.Ok && svc[1].What == "Tunnel refused by Cloudflare (too many requests)" && svc[1].Level == Level.Problem);
        T("view: journal time and service stop", svc[0].TimeUtc == new DateTime(2026, 11, 26, 15, 57, 11, DateTimeKind.Utc) && svc[2].What == "The service stopped with an error" && svc[3].What == "Tunnel address given");
        T("view: the AI engine's warning", svc[4].Level == Level.Notice && svc[4].Details == "model took long to load");

        // ---- users
        DateTime? since; var fromLog = Usage.FromLog(rows, out since);
        T("view: users from the log", fromLog.Count == 1 && fromLog[0].User == "asha@company.com" && fromLog[0].SignIns == 1 && fromLog[0].Questions == 1 && since == new DateTime(2026, 11, 26, 12, 56, 20, DateTimeKind.Utc));
        T("view: users from the log with how it ended", fromLog[0].Answered == 1 && fromLog[0].Failed == 0 && fromLog[0].Average == "2.0 seconds");
        List<UsageDay> days;
        var users = Usage.FromReply("{\"from\":\"2026-11-25\",\"to\":\"2026-11-26\",\"days\":[{\"date\":\"2026-11-25\",\"users\":[{\"user\":\"asha@company.com\"}],\"totals\":{\"questions\":4,\"answered\":3,\"notAnswered\":1,\"failed\":0}}],"
            + "\"users\":[{\"user\":\"ravi@company.com\",\"signIns\":1,\"questions\":2,\"answered\":2,\"notAnswered\":0,\"failed\":0,\"other\":0,\"totalMs\":4000,\"first\":\"2026-11-26T08:00:00.000Z\",\"last\":\"2026-11-26T09:00:00.000Z\"},"
            + "{\"user\":\"asha@company.com\",\"signIns\":2,\"questions\":9,\"answered\":6,\"notAnswered\":2,\"failed\":1,\"other\":0,\"totalMs\":27000,\"first\":\"2026-11-25T08:00:00.000Z\",\"last\":\"2026-11-26T10:30:00.000Z\"}],\"totals\":{\"questions\":11}}", out days);
        T("view: users from the usage reply", users.Count == 2 && users[0].User == "asha@company.com" && users[0].Questions == 9 && users[0].Failed == 1 && users[0].Average == "3.0 seconds" && users[0].Last == new DateTime(2026, 11, 26, 10, 30, 0, DateTimeKind.Utc) && days.Single().Questions == 4);
        T("view: an older server has no usage reply", Usage.FromReply("{\"mode\":\"error\",\"error\":\"not found\"}", out days) == null && Usage.FromReply("<html>", out days) == null);
        T("view: csv cells cannot be formulas", Usage.Cell("=cmd|x") == "\"'=cmd|x\"" && Usage.Cell("a\"b") == "\"a\"\"b\"" && Usage.Csv(users, utc).Split('\n')[1].StartsWith("\"asha@company.com\",2,9,6,2,1,0,"));

        // ---- history
        var e1 = new HistoryEntry { TimeUtc = now, WindowsUser = "PC\\acer", Server = "New server", Host = "203.0.113.10", Action = "restart", Given = "bridge", Ok = true, Note = "restarted\task-my-model" };
        var l1 = History.NextLine(null, e1);
        var l2 = History.NextLine(l1, new HistoryEntry { TimeUtc = now.AddMinutes(1), WindowsUser = "PC\\acer", Server = "New server", Host = "203.0.113.10", Action = "update", Given = "2.2.29", Ok = false, Note = "the signature did not match" });
        bool intact; var hist = History.Read(new[] { l1, l2 }, out intact);
        T("view: history round trip", intact && hist.Count == 2 && hist[0].Ok && hist[0].Note == "restarted ask-my-model" && !hist[1].Ok && hist[1].Given == "2.2.29" && hist[1].TimeUtc == now.AddMinutes(1));
        History.Read(new[] { l1.Replace("restart", "backup "), l2 }, out intact); T("view: an edited history line shows", !intact);
        History.Read(new[] { l2 }, out intact); T("view: a removed history line shows", !intact);
        History.Read(new[] { l1, l2, "garbage" }, out intact); T("view: an added history line shows", !intact);
        T("view: history csv and names", History.Csv(hist, utc).Split('\n')[2].Contains("Failed") && History.ActionName("restart", "ollama") == "Restart the AI engine" && History.ActionName("update", null) == "Install an update");

        // ---- the approval key's lock
        var locked = ApprovalKey.Lock("-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n", "correct horse battery");
        T("view: approval key opens with its password", ApprovalKey.Unlock(locked, "correct horse battery") == "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n");
        T("view: not with another password", ApprovalKey.Unlock(locked, "correct horse batterx") == null && ApprovalKey.Unlock(locked, "") == null);
        var parts = locked.Split(':'); parts[3] = Convert.ToBase64String(Convert.FromBase64String(parts[3]).Select((b, i) => i == 0 ? (byte)(b ^ 1) : b).ToArray());
        T("view: not when it was changed", ApprovalKey.Unlock(string.Join(":", parts), "correct horse battery") == null && ApprovalKey.Unlock("v2:x", "p") == null && ApprovalKey.Unlock(null, "p") == null);
        T("view: the lock does not hold the key or the password", !locked.Contains("OPENSSH") && !locked.Contains("correct") && ApprovalKey.Lock("k", "correct horse battery") != ApprovalKey.Lock("k", "correct horse battery"));
        T("view: password rules", ApprovalKey.CheckPassword("short", "short") != null && ApprovalKey.CheckPassword("long enough 1", "long enough 2") != null && ApprovalKey.CheckPassword("long enough 1", "long enough 1") == null);
        var ps = PanelState.Parse(new PanelState { ApprovalPublic = "ssh-ed25519 AAAA approval", ApprovalLocked = locked, ApprovalFingerprint = "SHA256:x", KitFolder = "C:\\AskMyModel\\Build\\out" }.Serialize());
        T("view: the panel's own state round trip", ps.HasApproval && ps.ApprovalLocked == locked && ps.KitFolder == "C:\\AskMyModel\\Build\\out" && !PanelState.Parse("").HasApproval);
        T("view: the lock is the v2 format", locked.StartsWith("v2:") && ApprovalKey.Unlock("v1" + locked.Substring(2), "correct horse battery") == null);
        // (security review) a server that trusts several approval keys is a problem, never "trusted"
        var hm = Health.From(ServerStatus.Parse(StatusText + "kit_key: SHA256:4RP65p/HwfJ9DDXM8Z16nL1EvI6VPWAK7Ci7KNDYw24 (and 1 more)\n"), Api);
        T("view: warns several approval keys trusted", Warnings.For(hm, ctx(hm)).Any(w => w.Level == Level.Problem && w.Text.Contains("more than one approval key")));

        // ---- the last status kept on this PC
        var snap = Snapshot.Parse(new Snapshot { CheckedUtc = now, Reached = true, StatusText = StatusText, Api = Api }.Serialize());
        T("view: last status round trip", snap.CheckedUtc == now && snap.Reached && snap.Health().SignedIn == 3 && Snapshot.Parse("") == null && Snapshot.Parse("junk") == null);
        T("view: status file names", Snapshot.FileName("New server") != Snapshot.FileName("New-server") && Snapshot.FileName("..\\..\\x").IndexOfAny(new[] { '\\', '/', '.' }) == Snapshot.FileName("..\\..\\x").LastIndexOf('.') && Snapshot.FileName("a").StartsWith("status-a-"));

        // ---- the report
        var html = ServerReport.Html("New <server>", "203.0.113.10", h, Warnings.For(h, ctx(h)), ServerLogs.Filter(rows, true, ""), hist, now.AddMinutes(-4), now, utc);
        T("view: the report", html.Contains("New &lt;server&gt;") && html.Contains("62.8 GB") && html.Contains("24 days 9 hours") && html.Contains("Healthy") && html.Contains("the AI took too long") && html.Contains("Install an update") == false && html.Contains("update"));
        T("view: the report has no key or raw line", !html.Contains("76ed96b6") && !html.Contains("ssh-ed25519"));

        // ---- (1.1.31) what Ask My Model itself uses, beside the whole server (server 2.2.30's status lines)
        var useText = StatusText + "cpus: 16\nuse.ask-my-model: mem=125829120 peak=209715200 cpu_ms=40\nuse.ollama: mem=3006477107 peak=3435973836 cpu_ms=120\nuse.ask-my-model-quicktunnel: mem=31457280 peak=41943040 cpu_ms=0\n"
            + "disk.models: 2040109465\ndisk.app.releases: 62914560\ndisk.app.logs: 10485760\ndisk.app.backups: 2097152\ndisk.app.state: 4096\ndisk.app.models: 3145728\n";
        var hu = Health.From(ServerStatus.Parse(useText), Api);
        T("view: AI's own memory", hu.HasAiUse && hu.AiMemory == 125829120 + 3006477107d + 31457280 && hu.Of("ollama").Peak == 3435973836 && Words.Size(hu.AiMemory) == "2.9 GB");
        T("view: AI's own processor", hu.AiCpuMs == 160 && Math.Abs(hu.CpuShare(160) - 0.01) < 1e-9 && double.IsNaN(hu.Of("cloudflared").CpuMs));
        T("view: AI's own disk", hu.AiDisk == 2040109465d + 62914560 + 10485760 + 2097152 + 4096 + 3145728 && hu.ModelsDisk == 2040109465);
        var own = AiUse.Own(hu);
        T("view: AI's own lines", own[0].Label == "Memory" && own[0].Value == "2.9 GB (5% of the server)" && own.Any(x => x.Label.Trim() == "AI engine (model loaded)" && x.Value == "2.8 GB") && own.Any(x => x.Label == "Processor (last second)" && x.Value == "1% of the server") && own.Any(x => x.Label.Trim() == "AI models" && x.Value == "1.9 GB"));
        var txt = AiUse.Text("OCI Mumbai", hu, now, utc, now);
        T("view: usage text has both", txt.Contains("Server resources:") && txt.Contains("Ask My Model resources") && txt.Contains("6.0 GB used of 62.8 GB") && txt.Contains("AI engine (model loaded): 2.8 GB") && !txt.Contains("asha"));
        T("view: an older server's usage", AiUse.Own(h) != null && !h.HasAiUse && AiUse.Text("x", Health.From(ServerStatus.Parse(StatusText), null), now, utc, now).Contains("not available"));
        var rep = ServerReport.Html("x", "y", hu, new List<Warning>(), null, null, now, now, utc);
        T("view: the report has both", rep.Contains("Server resources") && rep.Contains("Ask My Model resources") && rep.Contains("2.8 GB"));
        // (1.1.31) a fixed address: Cloudflare's named tunnel runs, the quick tunnel is switched off: no false warning
        var hn2 = Health.From(ServerStatus.Parse(StatusText.Replace("service.ask-my-model-quicktunnel: active (enabled)", "service.ask-my-model-quicktunnel: inactive (disabled)\nservice.cloudflared: active (enabled)").Replace("tunnel_url: https://desired-pulled-paste-work.trycloudflare.com\n", "tunnel_url: \n")), Api);
        T("view: named tunnel counts as the tunnel", hn2.Tunnel == Svc.Running && !Warnings.For(hn2, ctx(hn2)).Any(w => w.Text.Contains("tunnel")));
        // (1.1.31) both addresses set up, one in use: the server's 2.2.30 status lines
        var fixedText = StatusText.Replace("service.ask-my-model-quicktunnel: active (enabled)", "service.ask-my-model-quicktunnel: inactive (disabled)\nservice.ask-my-model-namedtunnel: active (enabled)")
            .Replace("public_url: https://desired-pulled-paste-work.trycloudflare.com", "public_url: https://ask-my-model.example.com").Replace("tunnel_url: https://desired-pulled-paste-work.trycloudflare.com\n", "tunnel_url: \n")
            + "tunnel_mode: fixed\nfixed_address: https://ask-my-model.example.com\nfixed_token: set\n";
        var hf = Health.From(ServerStatus.Parse(fixedText), Api);
        Func<Health, WarnContext> ctxF = x => new WarnContext { VisualUrl = "https://ask-my-model.example.com", ApprovalSet = true, ApprovalFingerprint = "", CheckedUtc = now, NowUtc = now };
        T("view: fixed address in use", hf.IsFixed && hf.Tunnel == Svc.Running && hf.FixedAddress == "https://ask-my-model.example.com" && hf.FixedTokenSet && Warnings.For(hf, ctxF(hf)).Count == 0);
        var hfDown = Health.From(ServerStatus.Parse(fixedText.Replace("service.ask-my-model-namedtunnel: active", "service.ask-my-model-namedtunnel: failed")), Api);
        T("view: fixed tunnel down", hfDown.Tunnel == Svc.Failed && Warnings.For(hfDown, ctxF(hfDown)).Any(w => w.Level == Level.Problem && w.Fix.Contains("fixed address stays the same")));
        var hfNew = Health.From(ServerStatus.Parse(fixedText + "fixed_pending: https://ai.example.com\n"), Api);
        T("view: a fixed address saved but not switched", hfNew.NextFixed == "https://ai.example.com" && Warnings.For(hfNew, ctxF(hfNew)).Any(w => w.Text.Contains("not in use yet")));
        // (security review) only the server's own named tunnel is "fixed"; a cloudflared set up by hand is reported apart
        var hl = Health.From(ServerStatus.Parse(StatusText + "service.cloudflared: active (enabled)\ntunnel_mode: temporary\nlegacy_tunnel: running\n"), Api);
        T("view: a hand-made cloudflared is not the fixed address", !hl.IsFixed && hl.Tunnel == Svc.Running && Warnings.For(hl, ctx(hl)).Any(w => w.Text.Contains("set up by hand")));
        T("view: an impossible uptime", Words.Duration(1e300) == "-" && Health.From(ServerStatus.Parse(StatusText.Replace("uptime.seconds: 2107920", "uptime.seconds: 1e300")), Api).UptimeSeconds > 0 && AiUse.Server(Health.From(ServerStatus.Parse(StatusText.Replace("uptime.seconds: 2107920", "uptime.seconds: 99999999999999")), Api)).Last().Value == "-");
        T("view: the named tunnel's memory is in the tunnel's line", AiUse.Own(Health.From(ServerStatus.Parse(StatusText + "cpus: 16\nuse.ask-my-model-namedtunnel: mem=31457280 peak=1 cpu_ms=0\nuse.ollama: mem=1 peak=1 cpu_ms=0\n"), Api)).Any(x => x.Label.Trim() == "Internet tunnel" && x.Value == "30 MB"));
        var ht = Health.From(ServerStatus.Parse(StatusText + "tunnel_mode: temporary\nfixed_address: https://ask-my-model.example.com\nfixed_token: set\n"), Api);
        T("view: temporary in use, fixed kept", !ht.IsFixed && ht.Mode == "temporary" && ht.Tunnel == Svc.Running && ht.FixedTokenSet && !h.IsFixed && h.Mode == "");
        T("view: the address actions are allowed", ServerRules.Action("use-fixed-address") == "use-fixed-address" && ServerRules.Action("use-temporary-address") == "use-temporary-address" && ServerRules.Action("set-fixed-address", "https://ask-my-model.example.com") == "set-fixed-address https://ask-my-model.example.com");
        T("view: the address actions' names", History.ActionName("use-fixed-address", null) == "Switch to the fixed address" && History.ActionName("set-fixed-address", null) == "Keep a fixed address");
        // (1.2.4, kit 2.2.37) the company's own domain on its own web server: no tunnel runs and none is missed
        var webText = StatusText.Replace("service.ask-my-model-quicktunnel: active (enabled)", "service.ask-my-model-quicktunnel: inactive (disabled)")
            .Replace("public_url: https://desired-pulled-paste-work.trycloudflare.com", "public_url: https://askai-rpx.askmymodel.cloud").Replace("tunnel_url: https://desired-pulled-paste-work.trycloudflare.com\n", "tunnel_url: \n")
            + "tunnel_mode: web\naddress_mode: web\nweb_address: https://askai-rpx.askmymodel.cloud/\nweb_server: apache2\n";
        var hw = Health.From(ServerStatus.Parse(webText), Api);
        Func<Health, WarnContext> ctxW = x => new WarnContext { VisualUrl = "https://askai-rpx.askmymodel.cloud", ApprovalSet = true, ApprovalFingerprint = "", CheckedUtc = now, NowUtc = now };
        T("view: own domain in use", hw.IsWeb && hw.IsPermanent && !hw.IsFixed && hw.WebAddress == "https://askai-rpx.askmymodel.cloud" && hw.WebServer == "apache2");
        T("view: own domain: no tunnel warning", Warnings.For(hw, ctxW(hw)).Count == 0);
        var hwDown = Health.From(ServerStatus.Parse(webText.Replace("web_server: apache2", "web_server: none")), Api);
        T("view: own domain: no web server running", Warnings.For(hwDown, ctxW(hwDown)).Any(w => w.Level == Level.Problem && w.Text.Contains("No web server")));
        T("view: own domain: an old visual", Warnings.For(hw, ctx(hw)).Any(w => w.Text.Contains("another address")) || Warnings.For(hw, ctx(hw)).Any(w => w.Text.Contains("No visual")));
        T("view: an older server reports no web server", h.WebServer == "" && !h.IsWeb && !h.IsPermanent);
        T("view: the own-domain actions are allowed", ServerRules.Action("use-web-address", "https://askai-rpx.askmymodel.cloud") == "use-web-address https://askai-rpx.askmymodel.cloud"
            && ServerRules.Action("use-web-address", "https://askai-rpx.askmymodel.cloud", "local-check") == "use-web-address https://askai-rpx.askmymodel.cloud local-check"
            && ServerRules.Action("web-settings", "https://askai-rpx.askmymodel.cloud", "nginx") == "web-settings https://askai-rpx.askmymodel.cloud nginx");
        Func<Action, bool> refused = act => { try { act(); return false; } catch (ArgumentException) { return true; } };
        T("view: own-domain arguments are checked", refused(() => ServerRules.Action("use-web-address", "https://x.com;reboot")) && refused(() => ServerRules.Action("web-settings", "--help")));
        T("view: the own-domain actions' names", History.ActionName("use-web-address", null) == "Switch to your own domain" && History.ActionName("web-settings", null) == "Web server settings");
        // (1.4.0) Windows servers: the status says so; the panel picks that server's kind of kit, IIS, and the PowerShell tool
        {
            var lin = Health.From(ServerStatus.Parse(StatusText), Api);
            T("platform: a Linux server never says it (every Linux kit)", !lin.IsWindows && lin.Platform == "linux" && lin.Base == "");
            var win = Health.From(ServerStatus.Parse("platform: windows\nbase: D:\\AskMyModel-Server\n" + StatusText + "\nweb_server: iis\n"), Api);
            T("platform: a Windows server", win.IsWindows && win.Base == "D:\\AskMyModel-Server" && win.WebServer == "iis");
            var odd = Health.From(ServerStatus.Parse("platform: windows\nbase: C:\\a b;calc\n" + StatusText + "\n"), Api);
            T("platform: a strange base folder is not used", odd.IsWindows && odd.Base == "" && ServerPlatform.BaseOf(odd) == "C:\\AskMyModel-Server");
            var kits = new[] { "Ask-My-Model-ServerKit-2.2.40.tar.gz", "Ask-My-Model-ServerKit-Windows-2.2.42.tar.gz", "Ask-My-Model-ServerKit-2.2.41.tar.gz", "Ask-My-Model-ServerKit-Windows-2.2.41.tar.gz.sha256" };
            T("platform: a Linux server's newer kit is never the Windows one", Warnings.NewerKit(kits, "2.2.39-1") == "2.2.41" && Warnings.NewerKit(kits, "2.2.39-1", false) == "2.2.41");
            T("platform: a Windows server's newer kit is the Windows one", Warnings.NewerKit(kits, "2.2.39-1", true) == "2.2.42" && Warnings.NewerKit(kits, "2.2.42-20261218-1", true) == null);
            T("platform: kit names", ServerPlatform.KitFits("C:\\x\\Ask-My-Model-ServerKit-Windows-2.2.42.tar.gz", true) && !ServerPlatform.KitFits("Ask-My-Model-ServerKit-Windows-2.2.42.tar.gz", false)
                && ServerPlatform.KitFits("Ask-My-Model-ServerKit-2.2.42.tar.gz", false) && !ServerPlatform.KitFits("Ask-My-Model-ServerKit-2.2.42.tar.gz", true)
                && !ServerPlatform.KitFits("Ask-My-Model-ServerKit-2.2.42.tar.gz.sig", false) && ServerPlatform.KitVersion("Ask-My-Model-ServerKit-Windows-2.2.42.tar.gz") == "2.2.42"
                && ServerPlatform.KitVersion("Ask-My-Model-ServerKit-2.2.41.tar.gz") == "2.2.41" && ServerPlatform.KitVersion("other.tar.gz") == null);
            T("platform: the web server and the console tool", ServerPlatform.WebServers(win) == "IIS" && ServerPlatform.WebServers(lin) == "Apache or Nginx"
                && ServerPlatform.AccessTool(win, "kit-key") == "panel-access.ps1 -KitKey" && ServerPlatform.AccessTool(lin, "kit-key") == "panel-access.sh --kit-key"
                && ServerPlatform.AccessTool(null, "remove").Contains("panel-access.sh --remove") && ServerPlatform.AccessTool(null, "remove").Contains("panel-access.ps1 -Remove"));
            T("platform: the approval key command", ServerPlatform.KitKeyCommand(win, "k.pub").Contains("& \"D:\\AskMyModel-Server\\kit\\panel-access.ps1\" -KitKey") && ServerPlatform.KitKeyCommand(lin, "k.pub") == "sudo /data/ask-my-model/kit/panel-access.sh --kit-key ~/k.pub");
            T("platform: the web settings for IIS", ServerRules.Action("web-settings", "https://ai.example.com", "iis") == "web-settings https://ai.example.com iis");
            var ww = Warnings.For(Health.From(ServerStatus.Parse("platform: windows\n" + StatusText + "\ntunnel_mode: web\nweb_server: none\nweb_address: https://ai.example.com\n"), Api), new WarnContext { VisualUrl = "x", ApprovalSet = true, CheckedUtc = now, NowUtc = now });
            T("platform: a stopped IIS is named", ww.Any(x => x.Text.Contains("(IIS)")));
            // (1.4.0, kit 2.2.42) the visual type: kept on the server, read here; the reminders follow it
            T("visual: an older server says none (then stamped, as before)", lin.VisualMode == "" && !lin.AddressVisual);
            var va = Health.From(ServerStatus.Parse(StatusText + "\nvisual_mode: address\n"), Api);
            var vs = Health.From(ServerStatus.Parse(StatusText + "\nvisual_mode: stamped\n"), Api);
            var vx = Health.From(ServerStatus.Parse(StatusText + "\nvisual_mode: other\n"), Api);
            T("visual: the server's type", va.AddressVisual && va.VisualMode == "address" && !vs.AddressVisual && vs.VisualMode == "stamped" && vx.VisualMode == "" && !vx.AddressVisual);
            // (1.4.3, kit 2.2.45) the AI that plans the questions: local or a cloud AI by API key; never the key
            T("cloud AI: an older server says none (local, can't switch)", lin.AiEngine == "" && !lin.UsesCloudAi && CloudAi.InUse(lin) == "Local AI (on this server)");
            var ca = Health.From(ServerStatus.Parse(StatusText + "\nai.engine: api\nai.provider: groq\nai.cloud_model: llama-3.3-70b-versatile\nai.cloud_address: \nai.key: set\n"), Api);
            T("cloud AI: in use, its provider and model, a key set", ca.UsesCloudAi && ca.AiProvider == "groq" && ca.AiKeySet && CloudAi.InUse(ca) == "Cloud AI: Groq, llama-3.3-70b-versatile");
            var cl = Health.From(ServerStatus.Parse(StatusText + "\nai.engine: local\nai.provider: evil\nai.cloud_model: $(calc)\nai.cloud_address: http://x\nai.key: none\n"), Api);
            T("cloud AI: strange values are not taken", cl.AiEngine == "local" && cl.AiProvider == "" && cl.AiCloudModel == "" && cl.AiCloudAddress == "" && !cl.AiKeySet);
            T("cloud AI: the checks before sending", CloudAi.Problem("groq", "llama-3.3-70b-versatile", "", "gsk_abcdefgh12345", false) == null
                && CloudAi.Problem("groq", "llama-3.3-70b-versatile", "", "", true) == null
                && CloudAi.Problem("groq", "llama-3.3-70b-versatile", "", "", false).StartsWith("Paste the API key")
                && CloudAi.Problem("groq", "x;calc", "", "gsk_abcdefgh12345", false).StartsWith("Type the model name")
                && CloudAi.Problem("openai-compatible", "m", "", "gsk_abcdefgh12345", false).StartsWith("Type the provider's https address")
                && CloudAi.Problem("openai-compatible", "m", "https://api.example.com/v1", "gsk_abcdefgh12345", false) == null
                && CloudAi.Problem("groq", "m", "http://x.com", "gsk_abcdefgh12345", false) != null
                && CloudAi.Problem("groq", "m", "", "has space 12345678", false).StartsWith("That does not look like an API key")
                && CloudAi.Problem("evil", "m", "", "gsk_abcdefgh12345", false) != null);
            var tw = CloudAi.TestWords("{\"ok\":true,\"provider\":\"gemini\",\"model\":\"m\",\"ms\":820,\"replied\":true}");
            var tb = CloudAi.TestWords("ERROR: the cloud AI did not work, so the local AI stays: {\"ok\":false,\"provider\":\"groq\",\"model\":\"m\",\"why\":\"api_unauthorized\",\"detail\":\"groq HTTP 401\"}");
            var tf = CloudAi.TestWords("{\"ok\":false,\"why\":\"api_unavailable\"}");
            T("cloud AI: the test in plain words", tw.Item1 && tw.Item2 == "Google Gemini answered in 0.8 s: the cloud AI works with this key and model."
                && !tb.Item1 && tb.Item2.Contains("refused the key") && !tf.Item1 && tf.Item2.Contains("firewall") && !CloudAi.TestWords("garbage").Item1
                && CloudAi.TestWords("{\"ok\":false,\"why\":\"api_not_set\"}").Item2.Contains("not complete") && CloudAi.Of("groq").Example == "openai/gpt-oss-20b");
            T("cloud AI: the actions are allowed, the key never as an argument", ServerRules.Action("ai-key", "set") == "ai-key set" && ServerRules.Action("ai-engine", "api") == "ai-engine api"
                && ServerRules.Action("ai-provider", "openai-compatible", "m", "https://api.example.com/v1") == "ai-provider openai-compatible m https://api.example.com/v1");
            var refusedKeyArg = false; try { ServerRules.Action("ai-key", "set", "gsk key with spaces"); } catch (ArgumentException) { refusedKeyArg = true; }
            T("cloud AI: a word with spaces is refused", refusedKeyArg);
            // (1.4.4, kit 2.2.46) the key's ID and the last changes
            var kc = Health.From(ServerStatus.Parse(StatusText + "\nai.engine: api\nai.key: set\nai.key_id: 3f9a12bc\nai.change1: 2026-12-21T09:05:00Z | admin | key set | id 3f9a12bc replaced 77e0c4d1\nai.change2: 2026-12-21T09:00:00Z | ravi | switched | cloud (groq openai/gpt-oss-20b)\nai.change3: 2026-12-21T08:00:00Z | evil;rm | key set | id x\n"), Api);
            T("cloud AI: the key's ID and the valid changes only", kc.AiKeyId == "3f9a12bc" && kc.AiChanges.Count == 2 && kc.AiChanges[0][1] == "admin" && kc.AiChanges[1][2] == "switched");
            var kx = Health.From(ServerStatus.Parse(StatusText + "\nai.key_id: gsk_secretlooking\n"), Api);
            T("cloud AI: a key ID that is not 8 hex characters is not shown", kx.AiKeyId == "");
            // (1.4.4, kit 2.2.46) Node.js: the version in use, the approved line, behind or not
            var nb = Health.From(ServerStatus.Parse(StatusText + "\nnode.version: v22.24.0\nnode.approved: 26\n"), Api);
            var nc = Health.From(ServerStatus.Parse(StatusText + "\nnode.version: v26.15.1\nnode.approved: 26\n"), Api);
            var nx = Health.From(ServerStatus.Parse(StatusText + "\nnode.version: $(x)\nnode.approved: 2;6\n"), Api);
            // (1.4.6) the table of saved cloud AIs: rows of the exact shape only, one in use at most, keys never in a row
            var sv = CloudAi.ParseSaved("profile: p0a1b2c\tGroq big\tgroq\topenai/gpt-oss-120b\t-\te60769dc\t1\t2026-12-21T12:50:20Z\tadmin\n"
                + "profile: p9404ef\tGemini test\tgemini\tgemini-3.8-flash\t-\tba29fd9d\t0\t2026-12-21T12:50:23Z\tadmin\r\n"
                + "profile: pzzzzzz\tBad\tgroq\tm\t-\te60769dc\t0\t2026-12-21T12:50:23Z\tadmin\n"
                + "profile: p111111\tx;rm\tgroq\tm\t-\te60769dc\t0\t2026-12-21T12:50:23Z\tadmin\n"
                + "profile: p222222\tEvil\tevil\tm\t-\te60769dc\t0\t2026-12-21T12:50:23Z\tadmin\n"
                + "profile: p333333\tKeyed\tgroq\tm\t-\tgsk_secret\t0\t2026-12-21T12:50:23Z\tadmin\nin_use: p0a1b2c\n");
            T("saved cloud AIs: the two good rows read, the strange ones left out", sv.Count == 2 && sv[0].Name == "Groq big" && sv[0].InUse && sv[0].KeyId == "e60769dc" && sv[1].Provider == "gemini" && !sv[1].InUse && sv[1].Address == "");
            T("saved cloud AIs: never two shown in use", CloudAi.ParseSaved("profile: p0a1b2c\tA\tgroq\tm\t-\te60769dc\t1\t2026-12-21T12:50:20Z\ta\nprofile: p0a1b2d\tB\tgroq\tm\t-\te60769dc\t1\t2026-12-21T12:50:20Z\ta\n").All(x => !x.InUse));
            T("saved cloud AIs: nothing from a server without them", CloudAi.ParseSaved("ERROR: not an action: ai-profiles (run: help)").Count == 0);
            T("saved cloud AIs: the name's rules", CloudAi.NameOk("Groq big (2)") && !CloudAi.NameOk("") && !CloudAi.NameOk(" lead") && !CloudAi.NameOk("a;b") && !CloudAi.NameOk(new string('a', 41)));
            T("saved cloud AIs: add needs a name, a unique one, and a key",
                CloudAi.SavedProblem("", "groq", "m", "", "gsk_12345678", false, sv) != null && CloudAi.SavedProblem("Groq big", "groq", "m", "", "gsk_12345678", false, sv).Contains("already")
                && CloudAi.SavedProblem("New", "groq", "m", "", "", false, sv) != null && CloudAi.SavedProblem("New", "groq", "m", "", "gsk_12345678", false, sv) == null);
            T("saved cloud AIs: edit keeps the key only for the same AI and address",
                CloudAi.SameTarget("groq", "", "groq", "https://api.groq.com/openai/v1") && !CloudAi.SameTarget("groq", "", "gemini", "") && !CloudAi.SameTarget("groq", "", "groq", "https://evil.example.com/v1")
                && CloudAi.SavedProblem("Groq big", "groq", "m2", "", "", true, sv.Where(x => x.Id != "p0a1b2c")) == null);
            T("saved cloud AIs: what the server reads (key on standard input, one per line)", CloudAi.SavedInput(" A ", "groq", "m", "https://x.example.com/v1/", "k12345678") == "A\ngroq\nm\nhttps://x.example.com/v1\nk12345678\n");
            T("saved cloud AIs: the changes in words", CloudAi.ChangeWords("profile added", "groq openai/gpt-oss-120b key e60769dc") == "Cloud AI saved (Groq, openai/gpt-oss-120b, key e60769dc)" && CloudAi.ChangeWords("profile removed", "key e60769dc") == "Cloud AI deleted (key e60769dc)");
            T("saved cloud AIs: the engine in use from the table's own answer", CloudAi.ParseEngine("profile: x\nin_use: local\nengine: local\n") == "local" && CloudAi.ParseEngine("in_use: p0a1b2c\r\nengine: api\r\n") == "api" && CloudAi.ParseEngine("engine: evil\n") == "" && CloudAi.ParseEngine("") == "");
            var hp = Health.From(ServerStatus.Parse(StatusText + "\nai.profiles: 3\n"), Api); var hq = Health.From(ServerStatus.Parse(StatusText), Api);
            T("saved cloud AIs: the count from the status, -1 for a release without them", hp.AiProfiles == 3 && hq.AiProfiles == -1);
            // (1.4.5) Live refresh: every 30 s in front, 2 min behind; 1, 2, 5 min after failures; never two at once,
            // never while busy, minimised or a dialog is open; up to 10% jitter; the choice kept in panel.txt
            var ls = new LiveSchedule(7);
            T("live: 30 s in front, 2 min behind", ls.BaseSeconds(true) == 30 && ls.BaseSeconds(false) == 120);
            ls.Done(false, now); var f1 = ls.BaseSeconds(true); ls.Done(false, now); var f2 = ls.BaseSeconds(true); ls.Done(false, now); var f3 = ls.BaseSeconds(true); ls.Done(false, now); var f4 = ls.BaseSeconds(true);
            T("live: slower after failures (1, 2, 5, 5 min)", f1 == 60 && f2 == 120 && f3 == 300 && f4 == 300);
            ls.Done(true, now); T("live: back to 30 s after one that works", ls.BaseSeconds(true) == 30);
            var jit = Enumerable.Range(0, 200).Select(i => ls.NextMs(true, now)).ToList();
            T("live: within 10% of 30 s, and not all the same", jit.All(x => x >= 27000 && x <= 33000) && jit.Distinct().Count() > 50);
            T("live: counted from the last check; overdue or never read: at once; a clock set back: not later than usual",
                ls.NextMs(true, now.AddSeconds(20)) <= 13000 && ls.NextMs(true, now.AddHours(1)) == 1000 && new LiveSchedule(7).NextMs(true, now) == 1000 && ls.NextMs(true, now.AddHours(-1)) <= 33000);
            T("live: never two at once, never while busy, minimised, a dialog open, Manual or no server",
                LiveSchedule.MayRun(true, false, false, false, false, true) && !LiveSchedule.MayRun(false, false, false, false, false, true) && !LiveSchedule.MayRun(true, true, false, false, false, true)
                && !LiveSchedule.MayRun(true, false, true, false, false, true) && !LiveSchedule.MayRun(true, false, false, true, false, true) && !LiveSchedule.MayRun(true, false, false, false, true, true) && !LiveSchedule.MayRun(true, false, false, false, false, false));
            var st = PanelState.Parse(new PanelState { KitFolder = "x", LiveRefresh = true }.Serialize());
            T("live: the choice is kept on this PC (panel.txt), Manual when not set", st.LiveRefresh && !PanelState.Parse("kitfolder=eA==\n").LiveRefresh);
            T("node: behind the approved line, current, strange values not taken", nb.NodeBehind && !nc.NodeBehind && nc.NodeVersion == "v26.15.1" && nx.NodeVersion == "" && nx.NodeApproved == "" && !nx.NodeBehind
                && ServerRules.Action("upgrade-node") == "upgrade-node" && History.ActionName("upgrade-node", null) == "Upgrade Node.js");
            T("cloud AI: changes in words", CloudAi.ChangeWords("key set", "id 3f9a12bc replaced 77e0c4d1") == "Key 3f9a12bc saved (the old key 77e0c4d1 was removed)"
                && CloudAi.ChangeWords("key set", "id 3f9a12bc") == "Key 3f9a12bc saved" && CloudAi.ChangeWords("key removed", "id 3f9a12bc") == "Key 3f9a12bc removed"
                && CloudAi.ChangeWords("switched", "cloud (groq openai/gpt-oss-20b)") == "Switched to the cloud AI (groq openai/gpt-oss-20b)"
                && CloudAi.ChangeWords("switched", "local") == "Switched to the local AI" && CloudAi.ChangeWords("switched", "local (the key was removed)") == "Switched to the local AI (the key was removed)"
                && CloudAi.ChangeWords("provider", "groq openai/gpt-oss-20b") == "Cloud AI set: groq openai/gpt-oss-20b");
            T("visual: the next step after an address change", ServerPlatform.VisualStep(va).Contains("Format > Connection > Server address") && ServerPlatform.VisualStep(vs).StartsWith("Prepare visual") && ServerPlatform.VisualStep(null).StartsWith("Prepare visual"));
            var wa = Warnings.For(va, new WarnContext { VisualUrl = null, ApprovalSet = true, CheckedUtc = now, NowUtc = now });
            var wsx = Warnings.For(vs, new WarnContext { VisualUrl = null, ApprovalSet = true, CheckedUtc = now, NowUtc = now });
            T("visual: no 'prepare the visual' reminder with the address visual", !wa.Any(x => x.Text.StartsWith("No visual has been prepared")) && wsx.Any(x => x.Text.StartsWith("No visual has been prepared") && x.Fix == "Prepare visual."));
            var wt = Warnings.For(Health.From(ServerStatus.Parse(StatusText + "\ntunnel_mode: temporary\ntunnel_url: https://new-one.trycloudflare.com\nvisual_mode: address\n"), Api), new WarnContext { VisualUrl = "x", ApprovalSet = true, CheckedUtc = now, NowUtc = now });
            T("visual: a changed tunnel address says to type it in the visual", wt.Any(x => x.Text.StartsWith("The tunnel's address changed") && x.Fix.Contains("Format > Connection > Server address")));
            // (1.4.1) Home: each notice's fix button, what a viewer may use, the kit folders, the disk's name, capitals
            var wn = Warnings.For(Health.From(ServerStatus.Parse(StatusText.Replace("service.ask-my-model: active (enabled)", "service.ask-my-model: failed (enabled)")), Api), new WarnContext { VisualUrl = null, NewerKit = "2.2.43", ApprovalSet = false, CheckedUtc = now.AddDays(-2), NowUtc = now });
            T("home: the fixes have buttons", wn.Any(x => x.Text.StartsWith("The AI bridge is not running") && x.Do == "restart:bridge") && wn.Any(x => x.Do == "install-update" && x.DoLabel == "Install update")
                && wn.Any(x => x.Do == "approval") && wn.Any(x => x.Do == "refresh") && wn.Any(x => x.Do == "prepare-visual"));
            var wvw = Warnings.For(Health.From(ServerStatus.Parse(StatusText.Replace("service.ask-my-model: active (enabled)", "service.ask-my-model: failed (enabled)")), Api), new WarnContext { VisualUrl = null, CheckedUtc = now.AddDays(-2), NowUtc = now, Viewer = true });
            T("home: a viewer keeps only refresh and the visual", wvw.Any(x => x.Do == "refresh") && wvw.Any(x => x.Do == "prepare-visual") && !wvw.Any(x => x.Do == "restart:bridge") && wvw.Where(x => x.Do != null).All(x => Warning.ViewerMay(x.Do)));
            Func<string, bool> has = d => d == "C:\\K\\Releases\\Linux" || d == "C:\\K\\Releases\\Windows";
            T("home: kits for each kind of server", ServerPlatform.KitDir("C:\\K\\Releases", false, has) == "C:\\K\\Releases\\Linux" && ServerPlatform.KitDir("C:\\K\\Releases", true, has) == "C:\\K\\Releases\\Windows"
                && ServerPlatform.KitDir("C:\\K\\Releases\\Linux", true, has) == "C:\\K\\Releases\\Windows" && ServerPlatform.KitDir("C:\\Other", false, has) == "C:\\Other" && ServerPlatform.KitDir("", false, has) == "");
            T("home: the folder remembered after picking a kit", ServerPlatform.KitRoot("C:\\K\\Releases\\Windows\\Ask-My-Model-ServerKit-Windows-2.2.42.tar.gz") == "C:\\K\\Releases" && ServerPlatform.KitRoot("C:\\Other\\Ask-My-Model-ServerKit-2.2.42.tar.gz") == "C:\\Other");
            {
                string sel2; var w2 = new ServerProfile { Name = "W", Host = "203.0.113.9", Platform = "windows" };
                var back = ServerStore.Parse(ServerStore.Serialize(new List<ServerProfile> { w2, new ServerProfile { Name = "L", Host = "203.0.113.8" } }, "W"), out sel2);
                T("add server: the server type is remembered", back.Count == 2 && back[0].IsWindows && !back[1].IsWindows && back[1].Platform == "linux");
                var oldList = ServerStore.Parse(ServerStore.Serialize(new List<ServerProfile> { new ServerProfile { Name = "X", Host = "203.0.113.7" } }, "X").Replace("platform=linux", "platform=evil"), out sel2);
                T("add server: an older list or a strange value reads as Linux", oldList.Count == 1 && oldList[0].Platform == "linux");
            }
            T("home: the server's type", lin.ServerType == "Linux" && win.ServerType == "Windows"
                && Health.From(ServerStatus.Parse("platform: windows\n" + StatusText + "\nos: Windows Server 2022 Datacenter 10.0.20348\n"), Api).ServerType == "Windows Server 2022 Datacenter"
                && Health.From(ServerStatus.Parse("platform: windows\n" + StatusText + "\nos: <script>\n"), Api).ServerType == "Windows");
            T("home: the data disk's name", ServerPlatform.DataDisk(lin) == "/data" && ServerPlatform.DataDisk(win) == "D:" && ServerPlatform.DataDisk(Health.From(ServerStatus.Parse("platform: windows\n" + StatusText + "\n"), Api)) == "C:");
            T("home: an indented row keeps its capital", Wording.Plain("  Internet tunnel", false) == "  Internet link" && Wording.Plain("internet tunnel", false) == "internet link" && Wording.Plain("the tunnel is down") == "The internet link is down");
            T("home: the peak memory's words", AiUse.Own(lin) == null || !AiUse.Own(lin).Any(x => x.Label.Contains("at most")));
            T("visual: the switch is a fixed action with one word", ServerRules.Action("visual-mode", "address") == "visual-mode address" && History.ActionName("visual-mode", null) == "Visual type");
        }

        // ---- (1.2.5) the AI models window: the server's list read, what may be done to each, the actions allowed
        var ml = AiModels.Parse("model: qwen2.5:3b-instruct\t1929912432\t357c53fb659c\tin-use\tapproved\tchat\tQwen Research License\t16 Dec 2026: 56 of 58 right\n"
            + "model: nomic-embed-text:latest\t274302450\t0a109f422b47\tsearch\tapproved\tembed\tApache 2.0\tsearch\n"
            + "model: qwen3:4b-instruct\t2497293803\t0edcdef34593\tprevious\tnot-approved\t-\t\t\n"
            + "model: llama3:8b\t4000000000\tabc\t-\tother-version\tchat\t\t\n"
            + "available: phi4:latest\t3000000000\tchat\tMIT\ttested\n"
            + "model: bad name;rm\t1\tx\t-\tapproved\tchat\t\t\n"
            + "chat_model: qwen2.5:3b-instruct\nsearch_model: nomic-embed-text:latest\nprevious_model: qwen3:4b-instruct\nengine_tested: 0.40.22\n");
        Func<string, AiModel> mm = n => ml.Items.First(x => x.Name == n);
        T("view: models: the list is read (a bad name is left out)", ml.Items.Count == 5 && ml.ChatModel == "qwen2.5:3b-instruct" && ml.EngineTested == "0.40.22" && ml.Items.All(x => x.Name != "bad name;rm"));
        T("view: models: the model in use can't be removed or switched to", mm("qwen2.5:3b-instruct").InUse && !mm("qwen2.5:3b-instruct").CanRemove && !mm("qwen2.5:3b-instruct").CanSwitchTo);
        T("view: models: the search model can't be removed", mm("nomic-embed-text:latest").IsSearch && !mm("nomic-embed-text:latest").CanRemove && !mm("nomic-embed-text:latest").CanSwitchTo);
        T("view: models: a not-approved model can only be removed", mm("qwen3:4b-instruct").CanRemove && !mm("qwen3:4b-instruct").CanSwitchTo && mm("qwen3:4b-instruct").ApprovalText == "Not approved");
        T("view: models: another version can't be switched to", !mm("llama3:8b").CanSwitchTo && mm("llama3:8b").ApprovalText == "Unsupported version");
        T("view: models: an approved one not downloaded can be downloaded", mm("phi4:latest").CanDownload && !mm("phi4:latest").Installed && !mm("phi4:latest").CanRemove);
        T("view: models: the switch-back model is the previous one installed", ml.Previous != null && ml.Previous.Name == "qwen3:4b-instruct");
        T("view: models: the model actions are allowed, with checked words", ServerRules.Action("models") == "models" && ServerRules.Action("remove-model", "qwen3:4b-instruct") == "remove-model qwen3:4b-instruct"
            && ServerRules.Action("remove-model", "qwen3:4b-instruct", "previous-ok") == "remove-model qwen3:4b-instruct previous-ok" && refused(() => ServerRules.Action("remove-model", "x;rm -rf /")));
        var ml2 = AiModels.Parse("model: qwen2.5:3b-instruct\t1\tabc\tin-use\tnot-approved\t-\t\t\nlibrary: missing\nollama: not answering\n");
        // ---- (1.3.0) the server's words made readable: no progress bars, installer lines, codes or settings names
        var inst = "Ollama 0.40.18 -> 0.40.22\n>>> Cleaning up old version at /usr/local/lib/ollama\n#=#=#\n 3.1%#####\n######################## 100.0%\n>>> Install complete. Run \"ollama\" from the command line.\nwould run: systemctl restart ollama\nERROR: the bridge did not answer: journalctl -u ask-my-model -n 80\nASKMYMODEL_OLLAMA_MODEL set";
        var fr = Readable.Friendly(inst);
        T("view: readable: no bars, installer lines or codes", !fr.Contains("#") && !fr.Contains(">>>") && !fr.Contains("would run") && !fr.Contains("ERROR") && !fr.Contains("ASKMYMODEL_") && !fr.Contains("journalctl"));
        T("view: readable: plain words", fr.Contains("AI engine 0.40.18 -> 0.40.22"));
        T("view: readable: the AI service, not the bridge", fr.Contains("The AI service did not answer"));
        T("view: wording: no doubled words", Wording.Plain("AI bridge") == "AI service" && Wording.Plain("Internet tunnel") == "Internet link" && Wording.Plain("The AI engine (Ollama) is not running.") == "The AI engine is not running.");
        {
            // (1.7.0) a notice is new once
            var att = new Attention(); var t0 = new DateTime(2026, 12, 31, 8, 0, 0, DateTimeKind.Utc); Func<string, Level, Warning> n = (t, l) => new Warning(l, t, ""); Func<Warning[], List<Warning>> l_ = x => x.ToList(); var down = n("The engine is not running.", Level.Problem); var disk = n("The disk is filling up (85 GB free).", Level.Notice); var mine = n("No password on this PC.", Level.Notice); mine.Pc = true;
            T("notifications: a new problem is told, a notice only counted", att.Look("A", l_(new[] { down, disk, mine }), t0).Single() == down && att.Fresh("A", l_(new[] { down, disk, mine })).Count == 3);
            T("notifications: told once", att.Look("A", l_(new[] { down, disk, mine }), t0.AddMinutes(1)).Count == 0); att.Saw("A", l_(new[] { down, disk, mine })); T("notifications: seen, also with another number in it", att.Fresh("A", l_(new[] { down, n("The disk is filling up (84 GB free).", Level.Notice), mine })).Count == 0);
            T("notifications: another server has its own, this PC's are common", att.Look("B", l_(new[] { down, disk, mine }), t0).Count == 1 && att.Fresh("B", l_(new[] { down, disk, mine })).Count == 2);
            T("notifications: worse is new", att.Look("A", l_(new[] { n("The disk is filling up (85 GB free).", Level.Problem) }), t0.AddMinutes(2)).Count == 1);
            T("notifications: gone and back soon is not new", att.Look("A", l_(new[] { down }), t0.AddMinutes(31)).Count == 0 && att.Fresh("A", l_(new[] { down })).Count == 0); att.Look("A", new List<Warning>(), t0.AddMinutes(40)); T("notifications: back after half an hour is new", att.Look("A", l_(new[] { down }), t0.AddMinutes(70)).Count == 1 && att.Fresh("A", l_(new[] { down })).Count == 1);
            att.Saw("B", l_(new[] { down })); att.Forget("B"); att.Look("B", l_(new[] { down }), t0.AddMinutes(41)); T("notifications: a removed server is forgotten", att.Fresh("B", l_(new[] { down })).Count == 1);
        }
        T("view: wording: a key's fingerprint stays as it is", Wording.Plain("Panel key: SHA256:Hd7g") == "Panel key: SHA256:Hd7g" && Wording.Plain("its sha256 differs").Contains("checksum"));
        T("view: wording: values keep their case", Wording.Plain("qwen2.5:3b-instruct", false) == "qwen2.5:3b-instruct" && Wording.Plain("desired-pulled-paste-work.trycloudflare.com", false) == "desired-pulled-paste-work.trycloudflare.com");
        T("view: wording: sentences", Wording.Plain("Restart... > bridge, then look at Logs.") == "Restart... > AI service, then look at Logs." && Wording.Plain("Running, Ollama 0.40.18", false) == "Running, AI engine 0.40.18");
        T("view: ai settings: read in words", AiSettings.Wait("120000") == "120" && AiSettings.Wait("") == "75" && AiSettings.Ready("-1m") == "always" && AiSettings.Ready("") == "60m");
        T("view: ai settings: only the listed values reach the server", ServerRules.Action("ai-settings", "wait", "120") == "ai-settings wait 120" && new Func<bool>(() => { try { ServerRules.Action("ai-settings", "wait", "45;id"); return false; } catch (ArgumentException) { return true; } })());
        T("view: ai settings: the servers' 24 hours is a choice; a value set by hand is kept as one", AiSettings.Ready("24h") == "24h" && AiSettings.Choices(AiSettings.Readies, "24h").Length == 4 && AiSettings.Choices(AiSettings.Readies, "2h").Last() == "2h" && AiSettings.ReadyWords("2h").Contains("custom"));
        // (1.6.1) the kits install 80 seconds: a new server said "set by hand" though nobody had set it
        T("view: ai settings: the value a new server is installed with is not called set by hand", AiSettings.WaitWords(AiSettings.Wait("80000")) == "80 seconds (default)" && AiSettings.WaitWords("90").Contains("custom"));
        T("view: knowledge: what is missing is said", new Health.Knowledge { Measures = 54, WithDax = 40, Glossary = "g.json", Dashboard = null }.Missing == "formulas for 40 of 54 figures, no page layout"
            && new Health.Knowledge { Measures = 54, WithDax = 54, Glossary = "g.json", Dashboard = "d.json" }.Missing == "");
        // ---- (1.3.0) update report knowledge: only the known fields go to the server; the formulas are counted
        var krows = new Dictionary<string, List<object>> {
            { "Tables", new List<object> { new Dictionary<string, object> { { "[Name]", "Sales" }, { "[IsHidden]", false }, { "[Secret]", "x" } } } },
            { "Measures", new List<object> { new Dictionary<string, object> { { "[Table]", "Sales" }, { "[Name]", "Sales \"Value\"" }, { "[Expression]", "SUM(Sales[Amt])\n// note" }, { "[Token]", "abc" } },
                                             new Dictionary<string, object> { { "[Table]", "Sales" }, { "[Name]", "Empty" }, { "[Expression]", "" } } } } };
        int kms, kwf;
        var kp = KnowledgePayload.Build(new PbiModel { Id = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", Name = "Merchandising" }, krows, out kms, out kwf);
        var kj = MiniJson.Parse(kp);
        T("knowledge: the payload is JSON the server reads, with the formulas counted", kj != null && kms == 2 && kwf == 1 && MiniJson.Str(kj, "datasetId") == "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
            && MiniJson.Str(MiniJson.List(kj, "info", "Measures")[0], "[Expression]") == "SUM(Sales[Amt])\n// note" && MiniJson.Str(MiniJson.List(kj, "info", "Measures")[0], "[Name]") == "Sales \"Value\"");
        T("knowledge: nothing but the known fields is sent", !kp.Contains("[Secret]") && !kp.Contains("[Token]") && MiniJson.List(kj, "info", "Columns").Count == 0 && MiniJson.List(kj, "info", "Relationships").Count == 0);
        T("knowledge: a model is matched to a report by its name", KnowledgePayload.Norm("Sales Dashboard") == KnowledgePayload.Norm("sales-dashboard") && KnowledgePayload.Norm("Merchandising") != KnowledgePayload.Norm("Merchandising 2"));
        T("knowledge: control characters are escaped", JsonText.Write("a\u0001b\u2028") == "\"a\\u0001b\\u2028\"");
        T("knowledge: no sign-in without the server's ids", new Func<bool>(() => { try { new PowerBiAdmin("", "x"); return false; } catch (ArgumentException) { return true; } })());
        T("view: ai settings: side by side and taken at once read in words", AiSettings.Together("") == "2" && AiSettings.Queue("") == "6" && AiSettings.TogetherWords("2").Contains("default") && AiSettings.QueueWords("6").Contains("default")
            && AiSettings.Choices(AiSettings.Togethers, "5").Last() == "5" && AiSettings.TogetherWords("5").Contains("custom") && ServerRules.Action("ai-settings", "together", "4") == "ai-settings together 4");
        // ---- (1.3.1) the model's own files: only tables and relationships go, every Power Query block taken out on this PC
        var tm = "table Sales\n\tmeasure 'Sales Value' = SUM(Sales[Amount])\n\t\tformatString: #,0\n\n\tpartition Sales = m\n\t\tmode: import\n\t\tsource =\n\t\t\t\tlet Source = Sql.Database(\"secret.example\", \"dw\") in Source\n\n\tcolumn Amount\n\t\tdataType: double\n";
        var stripped = KnowledgePayload.WithoutPowerQuery(tm);
        T("knowledge 1.3.1: Power Query blocks taken out, the rest kept", !stripped.Contains("Sql.Database") && !stripped.Contains("partition") && stripped.Contains("measure 'Sales Value'") && stripped.Contains("column Amount") && stripped.Contains("dataType: double"));
        var tparts = new Dictionary<string, string> { { "definition/tables/Sales.tmdl", tm }, { "definition/relationships.tmdl", "relationship r1\n" }, { "definition/expressions.tmdl", "expression Server = \"secret.example\"" }, { "definition/roles/r.tmdl", "role r" }, { "definition/model.tmdl", "model Model" }, { ".platform", "{}" } };
        var tj = KnowledgePayload.BuildTmdl(new PbiModel { Id = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", Name = "Merchandising" }, tparts);
        T("knowledge 1.3.1: only table files and relationships are sent", tj.Contains("tables/Sales.tmdl") && tj.Contains("relationships.tmdl") && !tj.Contains("expressions") && !tj.Contains("roles") && !tj.Contains("model.tmdl") && !tj.Contains("secret.example") && !tj.Contains(".platform"));
        // ---- (1.3.1) who is signed in now, with today's counts
        var hs = Health.From(new Dictionary<string, string>(), "{\"bridge\":{\"signedIn\":2,\"signedInPeople\":[{\"ref\":\"0123456789abcdef\",\"name\":\"Asha\",\"account\":\"asha@example.com\",\"since\":\"2026-12-17T08:00:00Z\",\"until\":\"2026-12-17T20:00:00Z\",\"today\":{\"questions\":5,\"answered\":4,\"notAnswered\":1,\"failed\":0,\"last\":\"2026-12-17T09:30:00Z\"}},{\"name\":\"Ravi\",\"account\":\"ravi@example.com\",\"since\":\"2026-12-17T09:00:00Z\",\"until\":\"2026-12-17T21:00:00Z\",\"today\":null}]}}");
        T("view: signed in now: names, times and today's counts", hs.HasSignedInPeople && hs.SignedInPeople.Count == 2 && hs.SignedInPeople[0].Questions == 5 && hs.SignedInPeople[0].NotAnswered == 1
            && hs.SignedInPeople[0].Last.HasValue && hs.SignedInPeople[1].Questions == 0 && !hs.SignedInPeople[1].Last.HasValue && hs.SignedInPeople[1].Account == "ravi@example.com" && hs.SignedInPeople[0].Ref == "0123456789abcdef");
        T("view: signed in now: an older server says only how many", !Health.From(new Dictionary<string, string>(), "{\"bridge\":{\"signedIn\":2}}").HasSignedInPeople);
        T("view: readable: nothing left is empty", Readable.Friendly("#####\n 45%###\n") == "");
        T("view: models: a missing library and the engine down are read", ml2.Library == "missing" && ml2.Ollama == "not answering" && ml2.Items.Count == 1);
        T("view: models: the actions' names", History.ActionName("remove-model", null) == "Remove an AI model" && History.ActionName("models", null) == "AI models");

        // ---- a profile file written by 1.1.27 still loads (an upgrade keeps the servers)
        string sel;
        var old = ServerStore.Parse("# Ask My Model Control Panel servers\nselected=bmV3\n[server]\nname=bmV3\nhost=MjAzLjAuMTEzLjEw\nsshport=22\nbridgeport=3220\nuser=YXNrYWRtaW4=\nhostkey=\nkeyfile=\nkeyenc=QUJD\npublickey=\nadminkeyenc=\n", out sel);
        T("view: a 1.1.27 profile file still loads", old.Count == 1 && sel == "new" && old[0].Host == "203.0.113.10" && old[0].User == "askadmin" && old[0].KeyEnc == "QUJD");

        // ---- (1.2.0) people: admins and viewers
        const string Pk = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIErbsAHwRRx9HLzLXgWJfWgU6O4UlarFieVC19C6X4AB";
        const string Ak = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIErbsAHwRRx9HLzLXgWJfWgU6O4UlarFieVC19C6X4ZZ";
        // (1.7.2) the first admin's one command: the key itself in it, nothing that could end the quotes, and only a good name and address
        string cmdWhy; var oneLin = Access.FirstAdminCommand(false, Pk + " askmymodel-panel@PC", "", "it.admin", "", out cmdWhy); var oneWin = Access.FirstAdminCommand(true, Pk + " x", Ak + " y", "it.admin", " 203.0.113.10, 198.51.100.0/24", out cmdWhy);
        T("first admin: one command for Linux, open to any address when none is given", oneLin != null && oneLin.Contains("echo '" + Pk + "'") && oneLin.Contains("--name it.admin --any-address") && !oneLin.Contains("--kit-key") && !oneLin.Contains("askmymodel-panel@PC") && oneLin.EndsWith("rm -f \"$f\""));
        T("first admin: for Windows, with the approval key and the office's addresses", oneWin != null && oneWin.Contains("'" + Ak + "'") && oneWin.Contains("-KitKey $g -Name it.admin -From '203.0.113.10,198.51.100.0/24'") && !oneWin.Contains("-AnyAddress"));
        foreach (var no in new[] { "It Admin", "a", "it'; rm -rf /", "it\nadmin", "" }) T("first admin: a name that is none is refused: " + no.Replace("\n", " "), Access.FirstAdminCommand(false, Pk, "", no, "", out cmdWhy) == null && cmdWhy.Contains("small letters"));
        foreach (var no in new[] { "999.1.1.1", "office", "203.0.113.10; reboot", "10.0.0.1/40" }) T("first admin: an address that is none is refused: " + no, Access.FirstAdminCommand(false, Pk, "", "asha", no, out cmdWhy) == null && cmdWhy.Contains("203.0.113.10"));
        T("first admin: no key, or a text that only looks like one", Access.FirstAdminCommand(false, "", "", "asha", "", out cmdWhy) == null && Access.FirstAdminCommand(false, Pk + "' ; reboot", "", "asha", "", out cmdWhy) == null);
        var req = Access.Request(new AccessRequest { Server = "203.0.113.10", Name = "asha", Role = "viewer", PanelKey = Pk + " askmymodel-panel@PC", ApprovalKey = Ak });
        string why; var pr = Access.ParseRequest(req, out why);
        T("people: a viewer's request round trip", pr != null && why == null && pr.Name == "asha" && pr.Role == "viewer" && pr.PanelKey == Pk && pr.ApprovalKey == "-" && !req.Contains("askmymodel-panel@PC"));
        var areq = Access.Request(new AccessRequest { Name = "ravi", Role = "admin", PanelKey = Pk, ApprovalKey = Ak + " askmymodel-approval@PC" });
        T("people: an admin's request carries the approval key", Access.ParseRequest(areq, out why).ApprovalKey == Ak);
        T("people: an admin's request without an approval key", Access.ParseRequest(Access.Request(new AccessRequest { Name = "ravi", Role = "admin", PanelKey = Pk }), out why) == null && why.Contains("approval key"));
        T("people: not a request", Access.ParseRequest("hello", out why) == null && why.StartsWith("That is not an access request"));
        T("people: bad names and roles refused", Access.ParseRequest(req.Replace("name: asha", "name: a;b"), out why) == null && Access.ParseRequest(req.Replace("role: viewer", "role: root"), out why) == null && Access.ParseRequest(req.Replace(Pk, "restrict " + Pk), out why) == null);
        T("people: names from Windows accounts", Access.SuggestName("ACER\\S.Singh") == "s.singh" && Access.SuggestName("PC\\9Kapil P") == "kapilp" && Access.SuggestName("X\\a") == "person" && Access.ValidName(Access.SuggestName("ACER\\Some Very Long User Name With Many Words In It")));
        var at = Access.Now(new DateTime(2026, 11, 27, 9, 5, 7, DateTimeKind.Utc));
        T("people: the approval time", at == "2026-11-27T09:05:07Z");
        T("people: the signed messages name the server and the time", Access.AddMessage(pr, "SHA256:host", at).StartsWith("askmymodel-access-add\nviewer\nasha\n") && Access.AddMessage(pr, "SHA256:host", at).EndsWith("\nSHA256:host\n" + at + "\n") && Access.AddMessage(pr, "SHA256:host", at).Split('\n').Length == 8
            && Access.RemoveMessage("asha", "SHA256:host", at) == "askmymodel-access-remove\nasha\nSHA256:host\n" + at + "\n" && Access.AddInput(pr, at) == Pk + "\n-\n" + at + "\n" && Access.RemoveInput(at) == at + "\n");
        var people = Access.ParseList("person: admin\tadmin\tSHA256:a\tSHA256:b\t2026-11-27T08:00:00Z\tmigrated\nperson: asha\tviewer\tSHA256:c\t-\t2026-11-27T09:00:00Z\tadmin\nperson: x;y\tviewer\ta\tb\tc\td\nnoise\n");
        T("people: the server's list", people.Count == 2 && people[1].Name == "asha" && people[1].Role == "viewer" && people[1].By == "admin" && people[0].ApprovalFp == "SHA256:b");
        // what a viewer sees: the server says the role; fixes go to an admin (except preparing the visual); no approval warnings
        var hv = Health.From(ServerStatus.Parse(StatusText.Replace("tunnel_url: https://desired-pulled-paste-work.trycloudflare.com", "tunnel_url: https://other-one.trycloudflare.com") + "role: viewer\nwho: asha\nkit_keys: SHA256:4RP65p/HwfJ9DDXM8Z16nL1EvI6VPWAK7Ci7KNDYw24,SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\npeople: 2 admin(s), 1 viewer(s)\n"), Api);
        var wv = Warnings.For(hv, new WarnContext { Viewer = true, ApprovalSet = false, VisualUrl = null, CheckedUtc = now, NowUtc = now });
        T("people: a viewer's warnings", hv.IsViewer && hv.Who == "asha" && wv.Count == 1 && wv[0].Fix.StartsWith("Contact an admin.") && wv[0].Text.Contains("address changed"));
        // (1.2.3) the AI's knowledge per report and the embedding model (bridge 2.2.32); an older bridge says nothing
        var kApi = Api.Replace(",\"modelDownload\":null}", ",\"modelDownload\":null,\"knowledge\":{\"embedModel\":\"nomic-embed-text\",\"embedInstalled\":false,\"reports\":["
            + "{\"report\":\"Sales Dashboard\",\"definition\":\"none\",\"glossary\":null,\"dashboard\":null,\"measures\":224,\"withDax\":0},"
            + "{\"report\":\"Merchandising\",\"definition\":\"partial\",\"glossary\":\"merchandising.json\",\"dashboard\":null,\"measures\":54,\"withDax\":40},"
            + "{\"report\":\"the sales report\",\"definition\":\"models/x (100%)\",\"glossary\":\"g.json\",\"dashboard\":\"d.json\",\"measures\":630,\"withDax\":630}]}}");
        var hKn = Health.From(ServerStatus.Parse(StatusText), kApi);
        T("knowledge: read per report", hKn.Reports.Count == 3 && hKn.Reports[0].Word == "None" && hKn.Reports[1].Word == "Partial" && hKn.Reports[2].Word == "Full" && hKn.EmbedInstalled == false && hKn.EmbedModel == "nomic-embed-text");
        var wk = Warnings.For(hKn, new WarnContext { ApprovalSet = true, VisualUrl = "https://desired-pulled-paste-work.trycloudflare.com", CheckedUtc = now, NowUtc = now });
        T("knowledge: notices for a report without knowledge and a missing embedding model", wk.Count(x => x.Text.Contains("answered without its knowledge")) == 1 && wk.Any(x => x.Text.Contains("Sales Dashboard")) && wk.Any(x => x.Text.Contains("embedding model") && x.Fix.Contains("nomic-embed-text")));
        var hOld = Health.From(ServerStatus.Parse(StatusText), Api);
        T("knowledge: an older bridge shows nothing", hOld.Reports.Count == 0 && hOld.EmbedInstalled == null);
        // (1.2.3) a viewer prepares the visual too: its notice keeps its own fix
        var hvs = Health.From(ServerStatus.Parse(StatusText + "role: viewer\nwho: asha\n"), Api);
        var wvs = Warnings.For(hvs, new WarnContext { Viewer = true, ApprovalSet = false, VisualUrl = null, CheckedUtc = now, NowUtc = now });
        T("people: a viewer is told to prepare the visual", wvs.Any(x => x.Text.StartsWith("No visual has been prepared") && x.Fix == "Prepare visual.") && !wvs.Any(x => x.Text.Contains("approval")));
        T("people: several approval keys are normal", hv.KitKeys.Count == 2 && hv.Trusts("SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA") && !hv.Trusts("SHA256:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB")
            && !Warnings.For(hv, new WarnContext { ApprovalSet = true, ApprovalFingerprint = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", VisualUrl = "https://other-one.trycloudflare.com", CheckedUtc = now, NowUtc = now }).Any(w => w.Text.Contains("approval key")));
        // (1.4.8) today's questions, is the cloud AI answering, the last backup and the release to go back to
        {
            const string cloudOn = "ai.engine: api\nai.provider: groq\nai.cloud_model: x/y\n";
            Func<string, string, Health> hh = (st, extra) => Health.From(ServerStatus.Parse(StatusText + st), "{" + extra + Api.Substring(1));
            var td = "\"today\":{\"people\":9,\"questions\":128,\"answered\":117,\"notAnswered\":8,\"failed\":3},";
            var failing = "\"activity\":{\"cloudOkAt\":\"2026-11-26T15:00:00.000Z\",\"cloudFailedAt\":\"2026-11-26T16:20:00.000Z\",\"cloudFailedKind\":\"api_rate_limited\"},";
            var back = "\"activity\":{\"cloudOkAt\":\"2026-11-26T16:25:00.000Z\",\"cloudFailedAt\":\"2026-11-26T16:20:00.000Z\",\"cloudFailedKind\":\"api_rate_limited\"},";
            Func<Health, bool> said = x => Warnings.For(x, ctx(x)).Any(q => q.Text.Contains("cloud AI is failing (too many requests)") && q.Do == "cloud-ai" && q.Level == Level.Notice);
            var a = hh(cloudOn, td + failing);
            T("today: counts read", a.TodayQuestions == 128 && a.TodayAnswered == 117 && a.TodayNotAnswered == 8 && a.TodayFailed == 3 && a.TodayPeople == 9);
            T("today: an older server says nothing", h.TodayQuestions == -1 && !h.HasActivity);
            var hr = hh(cloudOn, "\"lastHour\":{\"questions\":42,\"halfWithinMs\":420,\"most95WithinMs\":2130,\"failed\":3,\"failedKinds\":{\"powerbi_unavailable\":2,\"<b>\":1}},");
            T("last hour: times and failures by kind, only words we know the shape of", hr.HourShort == "0.4 s, slow ones 2.1 s" && hr.HourSays == "42 questions in the last hour. Half were answered within 0.4 s, 95 of 100 within 2.1 s. 3 failed: Power BI didn't answer (2)." && h.HourShort == "No questions" && h.HourQuestions == -1);
            T("cloud: failing is a notice with its reason", a.CloudFailing && said(a));
            T("cloud: answering again ends it", !hh(cloudOn, back).CloudFailing && !said(hh(cloudOn, back)));
            T("cloud: not said while the local AI is chosen", !hh("ai.engine: local\n", failing).CloudFailing);
            T("cloud: an odd reason is never shown", hh(cloudOn, failing.Replace("api_rate_limited", "<b>x</b> y")).CloudFailedKind == "");
            Func<string, Health> bk = v => hh("backup.last: " + v + "\nrelease.previous: 2.2.27-20261120-101500\n", "");
            Func<Health, bool> late = x => Warnings.For(x, ctx(x)).Any(q => q.Do == "backup");
            T("backup: a fresh one, one too old, none, an older server", !late(bk("2026-11-26T02:15:00Z")) && late(bk("2026-11-10T02:15:00Z")) && late(bk("")) && !late(h) && bk("2026-11-26T02:15:00Z").LastBackup != null);
            // (review) an old reading says nothing about the backups made since; a failure without a known reason still says what to do
            T("backup: judged when the server was read, not now", !Warnings.For(bk("2026-11-26T02:15:00Z"), new WarnContext { ApprovalSet = true, CheckedUtc = now, NowUtc = now.AddDays(12) }).Any(q => q.Do == "backup"));
            T("cloud: failing without a known reason", new[] { "failed", "" }.All(k => Warnings.For(hh(cloudOn, failing.Replace("api_rate_limited", k)), ctx(a)).Any(q => q.Text.Contains("failing (last call failed)") && q.Fix.Contains("select Test"))));
            Func<string, string, bool> busy = (load, more) => { var x = Health.From(ServerStatus.Parse(more + System.Text.RegularExpressions.Regex.Replace(StatusText, "(?m)^load:.*$", "load: " + load)), Api); return Warnings.For(x, ctx(x)).Any(q => q.Text.Contains("processor is overloaded")); };
            T("load: overloaded on Windows (cores busy) and Linux (queue)", busy("15.6", "platform: windows\n") && !busy("10.0", "platform: windows\n") && !busy("15.6", "") && busy("17.5", ""));
            T("go back: the release it returns to", bk("").PreviousRelease == "2.2.27-20261120-101500" && hh("release.previous: ; rm -rf /\n", "").PreviousRelease == "");
            T("people: a viewer gets no button for either", !Warning.ViewerMay("cloud-ai") && !Warning.ViewerMay("backup"));
            var lg = ServerLogs.Bridge(new[] { "2026-11-26T12:00:00.000Z [abc123] shortlist n=20", "2026-11-26T12:00:01.000Z [abc123] ai_api_failed stage=\"plan\" kind=\"api_unauthorized\"", "2026-11-26T12:00:09.000Z [abc123] request_completed mode=\"dynamic-dax\" totalMs=900" }).Single();
            T("log: why the local AI took over", lg.What == "Question answered" && lg.Level == Level.Notice && lg.Details.Contains("the local AI took over (the cloud AI refused the key)"));
            T("cloud: a wrong model name in plain words", CloudAi.TestWords("{\"ok\":false,\"why\":\"api_model_not_found\"}").Item2.Contains("does not have that model"));
        }
        // (1.4.7) the production audit of 23 Dec 2026
        T("json: nested too deep is not read, never a crash", MiniJson.Parse(new string('[', 200000)) == null && MiniJson.Parse(string.Concat(Enumerable.Repeat("[", 60)) + string.Concat(Enumerable.Repeat("]", 60))) != null);
        T("status: the kind of server is the kit's word, not the AI service's", Health.From(ServerStatus.Parse("release: 2.2.51-x\nbridge: {\"ok\":true}\nplatform: windows\nbase: C:\\x\n"), null).Platform == "linux"
            && Health.From(ServerStatus.Parse("platform: windows\nbase: C:\\AskMyModel-AI\nbridge: {}\nplatform: linux\n"), null).Platform == "windows");
        T("lost: said only when it may have run", ServerRules.MayHaveRun("update", -1, "timed out") && ServerRules.MayHaveRun("restart", 255, "Connection to 10.0.0.1 closed by remote host.") && !ServerRules.MayHaveRun("restart", 255, "ssh: connect to host 10.0.0.1 port 22: Connection timed out")
            && !ServerRules.MayHaveRun("restart", 255, "askadmin@10.0.0.1: Permission denied (publickey).") && !ServerRules.MayHaveRun("update", 1, "ERROR: x") && !ServerRules.MayHaveRun("status", -1, "timed out"));
        T("lost: the whole sentence fits a history line", ServerRules.SshProblem("x\n" + ServerRules.Lost) == ServerRules.Lost);
        T("key: the first line that can be one", ServerRules.KeyLine(new string('k', 40) + "\n** WARNING: connection is not using a post-quantum key exchange algorithm.\n** more") == new string('k', 40) && ServerRules.KeyLine("ERROR: no key") == null);
        T("own domain: LOCAL-ONLY is found on any line", ServerRules.LocalOnly("** WARNING: x\nLOCAL-ONLY: the web server is right\nmore") == "the web server is right" && ServerRules.LocalOnly("LOCAL is here") == null);
        foreach (var m in new[] { "TOKEN: Bearer abcdefSECRET123456", "cloudflared tunnel run --token eyJhIjoiMTIzNDU2SECRETc4OTAiLCJ0IjoiYWJj", "sent eyJhIjoiMTIzNDU2SECRETc4OTAiLCJ0IjoiYWJj", "Incorrect API key provided: gsk_SECRETabcdef123", "bad xai-SECRETabcdef123", "AIzaSySECRETabcdef123 was refused", "sk-SECRETabcdef1234" })
            T("mask: " + m.Substring(0, 12), !Masker.Mask(m).Contains("SECRET"));
        foreach (var m in new[] { "Bearer token: 3f9aSECRET12", "basic password: SECREThunter", "Password                 : SECREThunter", "access_key          = SECRETabc", "TUNNEL_TOKEN=          SECRETabc", "Authorization: Bearer          SECRETabc", "\"password\"           : \"SECRET\"", "eyJhbGciOiJIUzI1NiJ9.eyJTRUNSRVQi.SECRETsig", "token_type   : Bearer\naccess_token : SECRET1", "token_type=bearer refresh_token = SECRET1", "password: basic\nTUNNEL_TOKEN= SECRET1" })
            T("mask, as before 1.4.7: " + m.Substring(0, 12), !Masker.Mask(m).Contains("SECRET"));
        T("key: one typed by hand, with symbols", ServerRules.KeyLine("** note\nAb!@:#$%^&*()_long-enough-key") == "Ab!@:#$%^&*()_long-enough-key");
        T("mask: plain words stay", Masker.Mask("task-force risk-assessment asks: 3 keys saved") == "task-force risk-assessment asks: 3 keys saved");
        { var w = System.Diagnostics.Stopwatch.StartNew(); Masker.Mask(string.Concat(Enumerable.Repeat("KEY", 30000))); Masker.Mask("token: bearer " + string.Concat(Enumerable.Repeat("KEY", 30000))); Masker.Mask("token: bearer" + new string(' ', 90000) + "x"); Wording.Plain("a" + new string(' ', 90000) + "b"); T("mask and words: a very long line takes a moment", w.ElapsedMilliseconds < 3000); }
        T("people: the viewers' account", new ServerProfile { User = "askview" }.IsViewer && !new ServerProfile().IsViewer && ServerRules.Action("view-key") == "view-key" && ServerRules.Action("access-add", "viewer", "asha") == "access-add viewer asha");
    }
}
