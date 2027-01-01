// Unit tests for Core.cs (run in the build workspace: mono CoreTests.exe). Covers the brief's .env rules, tunnel
// address detection, log masking, the model check and the stamped-package check.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using AskMyModel;

static class CoreTests
{
    static int pass, fail;
    static void T(string name, bool ok) { if (ok) pass++; else { fail++; Console.WriteLine("FAIL " + name); } }
    static void Throws(string name, Action a) { try { a(); fail++; Console.WriteLine("FAIL (no exception) " + name); } catch { pass++; } }

    const string K = Approved.PublicUrlKey;
    const string U = "https://new-words-here.trycloudflare.com";

    static void EnvCase(string name, string before, int expReplaced, int expAppended, int expDup)
    {
        var r = EnvEditor.SetValue(before, K, U);
        T(name + ": verify", EnvEditor.Verify(before, r.Text, K, U) == null);
        T(name + ": counts", r.Replaced == expReplaced && r.Appended == expAppended && r.Duplicates == expDup);
        T(name + ": one active line", EnvEditor.ActiveCount(r.Text, K) == 1);
        T(name + ": reads back", EnvEditor.ValueOf(r.Text, K) == U);
        T(name + ": BOM kept", before.StartsWith("﻿", StringComparison.Ordinal) == r.Text.StartsWith("﻿", StringComparison.Ordinal));
        // idempotent: a second run changes nothing
        var r2 = EnvEditor.SetValue(r.Text, K, U);
        T(name + ": second run no change", !r2.Changed && r2.Text == r.Text);
    }

    static int Main()
    {
        var secret = "ASKMYMODEL_SERVICE_ACCESS_KEY=Zx9secretSECRETsecret0123456789ab";
        var crlf = "# Ask My Model\r\nASKMYMODEL_MODE=service\r\nASKMYMODEL_PORT=3220\r\nASKMYMODEL_PUBLIC_URL=https://old-one.trycloudflare.com\r\nASKMYMODEL_SERVICE_CLIENT_ID=abc\r\n#ASKMYMODEL_PUBLIC_URL=commented\r\n" + secret + "\r\n";
        EnvCase("CRLF one line", crlf, 1, 0, 0);
        var r = EnvEditor.SetValue(crlf, K, U);
        T("CRLF exact text", r.Text == crlf.Replace("https://old-one.trycloudflare.com", U));
        T("CRLF old value reported", r.OldValue == "https://old-one.trycloudflare.com");
        T("secret line untouched", r.Text.Contains(secret + "\r\n"));
        T("commented line untouched", r.Text.Contains("#ASKMYMODEL_PUBLIC_URL=commented\r\n"));

        EnvCase("LF one line", crlf.Replace("\r\n", "\n"), 1, 0, 0);
        EnvCase("BOM", "﻿" + crlf, 1, 0, 0);
        EnvCase("empty value (template)", "ASKMYMODEL_MODE=service\r\nASKMYMODEL_PUBLIC_URL=\r\nX=1\r\n", 1, 0, 0);
        EnvCase("spaces and export", "  export ASKMYMODEL_PUBLIC_URL = https://a.trycloudflare.com  # note\r\nX=1\r\n", 1, 0, 0);
        EnvCase("quoted", "ASKMYMODEL_PUBLIC_URL=\"https://a.trycloudflare.com\"\nX=1\n", 1, 0, 0);
        EnvCase("missing, trailing newline", "A=1\r\nB=2\r\n", 0, 1, 0);
        EnvCase("missing, no trailing newline", "A=1\r\nB=2", 0, 1, 0);
        var m = EnvEditor.SetValue("A=1\nB=2", K, U);
        T("append uses file's own newline", m.Text == "A=1\nB=2\n" + K + "=" + U + "\n");
        EnvCase("empty file", "", 0, 1, 0);
        EnvCase("duplicates", "ASKMYMODEL_PUBLIC_URL=https://a.trycloudflare.com\r\nX=1\r\nASKMYMODEL_PUBLIC_URL=https://b.trycloudflare.com\r\nASKMYMODEL_PUBLIC_URL=\r\n", 1, 0, 2);
        var d = EnvEditor.SetValue("ASKMYMODEL_PUBLIC_URL=https://a.trycloudflare.com\r\nX=1\r\nASKMYMODEL_PUBLIC_URL=https://b.trycloudflare.com\r\n", K, U);
        T("duplicate kept as comment", d.Text.Contains("# (duplicate removed by Ask My Model) ASKMYMODEL_PUBLIC_URL=https://b.trycloudflare.com\r\n"));
        T("similar names untouched", EnvEditor.SetValue("ASKMYMODEL_PUBLIC_URL_OLD=x\nMY_ASKMYMODEL_PUBLIC_URL=y\n", K, U).Appended == 1);
        T("unicode and comments kept", EnvEditor.Verify("A=é ✓ # c\nASKMYMODEL_PUBLIC_URL=x\n", EnvEditor.SetValue("A=é ✓ # c\nASKMYMODEL_PUBLIC_URL=x\n", K, U).Text, K, U) == null);
        Throws("value with newline refused", () => EnvEditor.SetValue("A=1", K, "https://x\nEVIL=1"));
        Throws("value with space refused", () => EnvEditor.SetValue("A=1", K, "https://x y"));
        T("verify catches a changed other line", EnvEditor.Verify("A=1\nASKMYMODEL_PUBLIC_URL=x\n", "A=2\nASKMYMODEL_PUBLIC_URL=" + U + "\n", K, U) != null);
        T("verify catches a dropped line", EnvEditor.Verify("A=1\nB=2\nASKMYMODEL_PUBLIC_URL=x\n", "A=1\nASKMYMODEL_PUBLIC_URL=" + U + "\n", K, U) != null);
        T("verify catches a wrong value", EnvEditor.Verify("ASKMYMODEL_PUBLIC_URL=x\n", "ASKMYMODEL_PUBLIC_URL=y\n", K, U) != null);

        // file wrapper: backup, exact bytes, temp file gone, keep-20 pruning, CreateFromTemplate never overwrites
        var dir = Path.Combine(Path.GetTempPath(), "am-env-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        var env = Path.Combine(dir, ".env"); var bk = Path.Combine(dir, "backups");
        var original = Encoding.UTF8.GetPreamble();
        var bytes = new List<byte>(original); bytes.AddRange(Encoding.UTF8.GetBytes(crlf));
        File.WriteAllBytes(env, bytes.ToArray());
        var fr = EnvFile.SetValue(env, K, U, bk, 20);
        var after = File.ReadAllBytes(env);
        T("file: BOM bytes kept", after[0] == 0xEF && after[1] == 0xBB && after[2] == 0xBF);
        T("file: exact bytes", Encoding.UTF8.GetString(after, 3, after.Length - 3) == crlf.Replace("https://old-one.trycloudflare.com", U));
        T("file: one backup equal to original", Directory.GetFiles(bk).Length == 1 && Convert.ToBase64String(File.ReadAllBytes(Directory.GetFiles(bk)[0])) == Convert.ToBase64String(bytes.ToArray()));
        T("file: no temp left", !File.Exists(env + ".tmp"));
        var fr2 = EnvFile.SetValue(env, K, U, bk, 20);
        T("file: unchanged value -> no write, no backup", !fr2.Changed && Directory.GetFiles(bk).Length == 1);
        for (int i = 0; i < 25; i++) { EnvFile.SetValue(env, K, "https://n" + i + ".trycloudflare.com", bk, 20); System.Threading.Thread.Sleep(2); }
        T("file: keeps last 20 backups", Directory.GetFiles(bk).Length == 20);
        File.WriteAllBytes(env + "2", new byte[] { 0x41, 0x3D, 0xFF, 0xFE, 0x0A });
        Throws("file: refuses a non-UTF-8 file", () => EnvFile.SetValue(env + "2", K, U, bk, 20));
        T("file: non-UTF-8 file left as it was", File.ReadAllBytes(env + "2").Length == 5);
        Throws("template: never replaces an existing .env", () => EnvFile.CreateFromTemplate(env, env, new Dictionary<string, string>()));
        var tpl = Path.Combine(dir, "t.example"); File.WriteAllText(tpl, "ASKMYMODEL_MODE=service\r\nASKMYMODEL_SERVICE_CLIENT_ID=\r\nASKMYMODEL_SERVICE_TENANT_ID=\r\n");
        var env3 = Path.Combine(dir, "new.env");
        EnvFile.CreateFromTemplate(tpl, env3, new Dictionary<string, string> { { "ASKMYMODEL_SERVICE_CLIENT_ID", "11111111-1111-1111-1111-111111111111" }, { "ASKMYMODEL_SERVICE_TENANT_ID", "22222222-2222-2222-2222-222222222222" } });
        T("template: values set", File.ReadAllText(env3) == "ASKMYMODEL_MODE=service\r\nASKMYMODEL_SERVICE_CLIENT_ID=11111111-1111-1111-1111-111111111111\r\nASKMYMODEL_SERVICE_TENANT_ID=22222222-2222-2222-2222-222222222222\r\n");
        Directory.Delete(dir, true);

        // tunnel address detection (real cloudflared log shapes)
        var log = "2026-11-04T10:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...\n" +
                  "2026-11-04T10:00:01Z INF +--------------------------------------------------------------------------------------------+\n" +
                  "2026-11-04T10:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |\n" +
                  "2026-11-04T10:00:01Z INF |  https://blue-river-stone-apple.trycloudflare.com                                          |\n" +
                  "2026-11-04T10:00:01Z INF +--------------------------------------------------------------------------------------------+\n";
        T("tunnel: url found", TunnelLog.FindUrl(log) == "https://blue-river-stone-apple.trycloudflare.com");
        T("tunnel: no connection yet", !TunnelLog.HasConnection(log));
        T("tunnel: connection seen", TunnelLog.HasConnection(log + "2026-11-04T10:00:03Z INF Registered tunnel connection connIndex=0 location=dxb01\n"));
        T("tunnel: api address ignored", TunnelLog.FindUrl("ERR failed to request quick Tunnel: Post \"https://api.trycloudflare.com/tunnel\": dial tcp\n|  https://api.trycloudflare.com  |") == null);
        T("tunnel: nothing in empty log", TunnelLog.FindUrl("") == null && TunnelLog.FindUrl(null) == null);
        T("tunnel: upper case refused", TunnelLog.FindUrl("|  https://BAD.trycloudflare.com  |") == null);
        T("tunnel: other domain refused", TunnelLog.FindUrl("|  https://evil.trycloudflare.com.attacker.net  |") == null);
        T("tunnel: path refused", !TunnelLog.IsQuickTunnelUrl("https://a.trycloudflare.com/x"));
        T("tunnel: port refused", !TunnelLog.IsQuickTunnelUrl("https://a.trycloudflare.com:443"));
        T("tunnel: http refused", !TunnelLog.IsQuickTunnelUrl("http://a.trycloudflare.com"));
        T("tunnel: valid", TunnelLog.IsQuickTunnelUrl("https://a-b-c.trycloudflare.com"));
        T("tunnel: error line", TunnelLog.LastError("x\n2026 ERR failed to request quick Tunnel\n").Contains("failed"));

        // masking
        T("mask: env key", Masker.Mask(secret) == "ASKMYMODEL_SERVICE_ACCESS_KEY=<hidden>");
        T("mask: bearer", Masker.Mask("Authorization: Bearer abc.def.ghi") == "Authorization: Bearer <hidden>");
        T("mask: json token", Masker.Mask("{\"access_token\":\"xyz\",\"a\":1}") == "{\"access_token\":\"<hidden>\",\"a\":1}");
        T("mask: jwt", Masker.Mask("t=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop").Contains("<hidden"));
        T("mask: camelCase json key", Masker.Mask("{\"accessKey\":\"abc123\"}") == "{\"accessKey\":\"<hidden>\"}");
        T("mask: basic auth", Masker.Mask("Authorization: Basic dXNlcjpwYXNz") == "Authorization: Basic <hidden>");
        T("mask: lower case name", Masker.Mask("api_key=xyz") == "api_key=<hidden>");
        T("mask: url untouched", Masker.Mask("ASKMYMODEL_PUBLIC_URL updated https://a.trycloudflare.com") == "ASKMYMODEL_PUBLIC_URL updated https://a.trycloudflare.com");

        // model manifest
        var manifest = File.ReadAllText(Environment.GetCommandLineArgs().Length > 1 ? Environment.GetCommandLineArgs()[1] : "manifest.json");
        T("model: developer's manifest matches", ModelCheck.Compare(manifest) == null);
        T("model: other weights refused", ModelCheck.Compare(manifest.Replace("85e4a5b7b8ef", "85e4a5b7b8ee")) != null);
        T("model: other template refused", ModelCheck.Compare(manifest.Replace("eade0a07cac7", "eade0a07cac8")) != null);
        T("model: other config refused", ModelCheck.Compare(manifest.Replace("b72accf9", "b72accfa")) != null);
        T("model: missing refused", ModelCheck.Compare("") != null);

        // stamped package check
        var res = "{\"visual\":{\"guid\":\"" + Approved.VisualGuid + "\"},\"capabilities\":{\"privileges\":[{\"name\":\"WebAccess\",\"essential\":true,\"parameters\":[\"" + U + "\"]}]},\"content\":{\"js\":\"var u=\\\"" + U + "\\\"\"}}";
        T("stamp: right", StampCheck.Check(res.Replace("\\\"" + U + "\\\"", "\"" + U + "\""), U) == null);
        T("stamp: wrong address", StampCheck.Check(res, "https://other.trycloudflare.com") != null);
        T("stamp: wrong guid", StampCheck.Check(res.Replace(Approved.VisualGuid, "askMyModelother"), U) != null);
        T("stamp: placeholder left", StampCheck.Check(res + "__ASKMYMODEL_PUBLIC_URL__", U) != null);
        T("stamp: two addresses", StampCheck.Check(res.Replace("[\"" + U + "\"]", "[\"" + U + "\",\"https://x.trycloudflare.com\"]"), U) != null);

        // (1.1.27) managing an Ask My Model server: what may reach ssh.exe, the stored profiles, the pinned host key
        var sp = new ServerProfile { Name = "OCI Mumbai", Host = "askmymodel.example.com", SshPort = 22, User = "askadmin", BridgePort = 3220 };
        T("server: a good profile", ServerRules.CheckProfile(sp) == null);
        foreach (var h in new[] { "-oProxyCommand=calc", "host name", "https://x.com", "x.com;calc", "", "a..b", "300.1.1.1", "x.com/evil" })
        { var q = sp.Copy(); q.Host = h; T("server: address refused: " + h, ServerRules.CheckProfile(q) != null); }
        foreach (var u in new[] { "root user", "-x", "Admin", "" }) { var q = sp.Copy(); q.User = u; T("server: account refused: " + u, ServerRules.CheckProfile(q) != null); }
        { var q = sp.Copy(); q.SshPort = 0; T("server: port refused", ServerRules.CheckProfile(q) != null); }
        T("server: an action", ServerRules.Action("restart", "bridge") == "restart bridge");
        Throws("server: not an action", () => ServerRules.Action("bash"));
        Throws("server: a chained command", () => ServerRules.Action("logs", "bridge;reboot"));
        Throws("server: an option as an argument", () => ServerRules.Action("logs", "-n"));
        Throws("server: spaces in an argument", () => ServerRules.Action("set-model", "a b"));
        var fpx = "SHA256:" + new string('A', 43);
        T("server: fingerprint as printed", ServerRules.SameFingerprint(fpx + " root@host (ED25519)", fpx));
        T("server: another fingerprint", !ServerRules.SameFingerprint(fpx, "SHA256:" + new string('B', 43)));
        T("server: not a fingerprint", ServerRules.NormalizeFingerprint("MD5:aa:bb") == null);
        var keyB64 = new string('C', 68);
        T("server: host key for this host", ServerRules.HostKeyLineFor(sp, "askmymodel.example.com ssh-ed25519 " + keyB64) == "askmymodel.example.com ssh-ed25519 " + keyB64);
        T("server: host key for another host", ServerRules.HostKeyLineFor(sp, "other.example.com ssh-ed25519 " + keyB64) == null);
        { var q = sp.Copy(); q.SshPort = 2222; T("server: host key with a port", ServerRules.HostKeyLineFor(q, "[askmymodel.example.com]:2222 ssh-ed25519 " + keyB64) != null && ServerRules.HostKeyLineFor(q, "askmymodel.example.com ssh-ed25519 " + keyB64) == null); }
        T("server: weak host key type refused", ServerRules.HostKeyLineFor(sp, "askmymodel.example.com ssh-dss " + keyB64) == null);
        // (1.1.28) the key comes from a known_hosts file ssh.exe wrote (Windows line ends, a trailing empty line)
        T("server: host key from ssh's known_hosts line", ServerRules.HostKeyLineFor(sp, "askmymodel.example.com ssh-ed25519 " + keyB64 + "\r") == "askmymodel.example.com ssh-ed25519 " + keyB64 && ServerRules.HostKeyLineFor(sp, "") == null);
        T("server: ssh's reason, not its warning", ServerRules.SshProblem("Warning: Permanently added 'x' (ED25519) to the list of known hosts.\r\nssh: connect to host x port 22: Connection timed out\r\n") == "ssh: connect to host x port 22: Connection timed out");
        T("server: no ssh reason", ServerRules.SshProblem("") == null && ServerRules.SshProblem(null) == null);
        T("server: ssh reason kept short", ServerRules.SshProblem(new string('a', 400)).Length == 160);
        T("server: the panel's account", ServerRules.PanelAccount == "askadmin" && new ServerProfile().User == ServerRules.PanelAccount);
        var p2 = sp.Copy(); p2.KeyEnc = "ZW5j"; p2.AdminKeyEnc = "YWRt"; p2.HostKeyLine = "askmymodel.example.com ssh-ed25519 " + keyB64; p2.PublicKey = "ssh-ed25519 AAAA panel";
        string sel; var back = ServerStore.Parse(ServerStore.Serialize(new List<ServerProfile> { p2 }, "OCI Mumbai"), out sel);
        T("server: profiles round trip", back.Count == 1 && sel == "OCI Mumbai" && back[0].Host == p2.Host && back[0].HostKeyLine == p2.HostKeyLine && back[0].KeyEnc == "ZW5j" && back[0].AdminKeyEnc == "YWRt" && back[0].PublicKey == p2.PublicKey);
        T("server: a tampered profile is not loaded", ServerStore.Parse(ServerStore.Serialize(new List<ServerProfile> { p2 }, "").Replace("host=" + Convert.ToBase64String(Encoding.UTF8.GetBytes(p2.Host)), "host=" + Convert.ToBase64String(Encoding.UTF8.GetBytes("-oProxyCommand=calc"))), out sel).Count == 0);
        var st = ServerStatus.Parse("service.ask-my-model: active (enabled)\npublic_url: https://a.trycloudflare.com\n");
        T("server: status lines", st["service.ask-my-model"] == "active (enabled)" && st["public_url"] == "https://a.trycloudflare.com");
        T("server: https address", ServerRules.UrlRe.IsMatch("https://abc-def.trycloudflare.com") && !ServerRules.UrlRe.IsMatch("http://x.com") && !ServerRules.UrlRe.IsMatch("https://x.com/a?b"));

        // (1.1.30) the Servers window's words and numbers, the history and the approval key's lock
        ServerViewTests.Run(T);

        Console.WriteLine("core tests: " + pass + " passed, " + fail + " failed");
        return fail == 0 ? 0 : 1;
    }
}
