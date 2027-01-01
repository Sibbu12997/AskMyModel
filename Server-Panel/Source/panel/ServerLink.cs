// Ask My Model Server Panel - the encrypted link to an Ask My Model server (1.1.27). Everything goes through Windows' own
// OpenSSH client (ssh.exe), never through the public tunnel:
//   - the panel's key: made here (ed25519), kept encrypted for this Windows account (DPAPI); written to a private file
//     (this account only) while a link to the server is in use (the Servers window open on that server), then
//     overwritten and deleted; a folder left by a panel that was killed is wiped the next time the window opens;
//   - the server is proven by its host key, pinned once from the fingerprint panel-access.sh printed on the server
//     (StrictHostKeyChecking=yes with the panel's own known_hosts file: any other server is refused);
//   - server actions: "ssh askadmin@server <action>" (askmymodel-admin on the server runs only its fixed actions);
//   - the bridge's admin pages (status, logs, AI model download): through a forwarded port on 127.0.0.1 of this PC,
//     with the bridge's admin key (fetched once over SSH, kept encrypted for this Windows account).
// No password, no secret on a command line, nothing written outside the panel's own config folder and Windows' temp.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace AskMyModel
{
    public sealed class ServerLink : IDisposable
    {
        static readonly byte[] Entropy = Encoding.UTF8.GetBytes("AskMyModel-AI Control Panel server link");
        public static string OpenSshDir
        {
            get
            {
                var sys = Environment.Is64BitOperatingSystem && !Environment.Is64BitProcess
                    ? Path.Combine(Environment.GetEnvironmentVariable("WINDIR") ?? "C:\\Windows", "Sysnative") : Environment.SystemDirectory;
                return Path.Combine(sys, "OpenSSH");
            }
        }
        public static string Ssh { get { return Path.Combine(OpenSshDir, "ssh.exe"); } }
        public static string SshKeygen { get { return Path.Combine(OpenSshDir, "ssh-keygen.exe"); } }
        public static string MissingSsh()
        {
            return File.Exists(Ssh) && File.Exists(SshKeygen) ? null
                : "Windows' OpenSSH Client is not installed. Add it in Settings > System > Optional features > OpenSSH Client, then try again.";
        }

        public static string Protect(string plain) { return Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(plain), Entropy, DataProtectionScope.CurrentUser)); }
        public static string Unprotect(string enc) { return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(enc), Entropy, DataProtectionScope.CurrentUser)); }

        // ------------------------------------------------------------------------------------------ the profiles
        public static string Dir(Paths p) { return Path.Combine(p.Config, "servers"); }
        // (1.2.0) the servers folder for this Windows account only (the Server Panel secures it before copying into it)
        public static void SecureDir(Paths p)
        {
            var d = Dir(p); if (secured == d && Directory.Exists(d)) return;   // (once while the panel is open)
            Directory.CreateDirectory(d); PrivateAcl(d, true); secured = d;
        }
        static string secured;
        static string StoreFile(Paths p) { return Path.Combine(Dir(p), "servers.txt"); }
        public static List<ServerProfile> Load(Paths p, out string selected)
        {
            selected = ""; StoreUnread = null; StoreDamaged = null;
            try
            {
                var text = ReadWhole(StoreFile(p)); storeRead = text ?? ""; if (text == null) return new List<ServerProfile>();
                // (1.6.5) a file that holds nothing of ours (zeros after a power cut) is damaged, not an empty list: never written over
                if (text.Length > 0 && !text.TrimStart('\uFEFF', ' ', '\r', '\n').StartsWith("#") && text.IndexOf("[server]", StringComparison.Ordinal) < 0) 
                {
                    // (put aside, not deleted; servers can be added again. Held as "can't be read" it kept the panel from ever saving again)
                    StoreDamaged = "servers.damaged-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".txt";
                    File.Move(StoreFile(p), Path.Combine(Dir(p), StoreDamaged)); return new List<ServerProfile>();
                }
                return ServerStore.Parse(text, out selected);
            }
            catch (Exception e) { StoreUnread = e.Message; return new List<ServerProfile>(); }
        }
        // (1.4.7) why the servers' file could not be read: then it is never written over (an empty list would have replaced
        // every server and key); null when it was read
        public static string StoreUnread;
        static string storeRead;   // (1.6.5) the servers' file as this panel last read or saved it
        public static string StoreDamaged;   // (1.6.5) the name the damaged list was put aside under
        // A file's text; null when there is none. Another program holding it for a moment (a virus scan, a backup) is waited
        // for; a write cut off between its two steps by an older panel left only the .tmp: that is read.
        static string ReadWhole(string file)
        {
            for (var i = 0; ; i++)
            {
                try
                {
                    var f = File.Exists(file) ? file : File.Exists(file + ".tmp") ? file + ".tmp" : null;
                    if (f == null) return null;
                    using (var s = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var r = new StreamReader(s, Encoding.UTF8)) return r.ReadToEnd();
                }
                catch (Exception e) when (i < 8 && (e is IOException || e is UnauthorizedAccessException)) { Thread.Sleep(120); }
            }
        }
        public static void Save(Paths p, IList<ServerProfile> list, string selected)
        {
            if (StoreUnread != null) throw new InvalidOperationException("the saved servers could not be read (" + StoreUnread + "), so nothing is written over them. Close the panel, then open it again.");
            lock (FileGate) using (Turn(p))
            {
                string x; var now = ReadWhole(StoreFile(p));
                if (now != null && storeRead != null && now != storeRead) ServerStore.Merge(list, ServerStore.Parse(storeRead, out x), ServerStore.Parse(now, out x));
                var text = ServerStore.Serialize(list, selected); WriteWhole(p, StoreFile(p), text); storeRead = text;
            }
        }

        // ---------------------------------------------------------------- (1.1.30) what the panel keeps beside the profiles
        // All in config\servers, which Setup never touches: an upgrade keeps the servers, the keys, the last statuses
        // and the history.
        static string StateFile(Paths p) { return Path.Combine(Dir(p), "panel.txt"); }
        static string HistoryFile(Paths p) { return Path.Combine(Dir(p), "history.log"); }
        static readonly object FileGate = new object();
        // (1.6.5) two panels of one account (a second Windows session) take turns at these files: whoever holds "turn" open. Windows
        // frees it when a panel ends, so a disconnected or killed one never keeps the other out
        static FileStream Turn(Paths p)
        {
            SecureDir(p);
            for (var i = 0; ; i++)
            {
                try { return new FileStream(Path.Combine(Dir(p), "turn"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
                catch (Exception e) when (i < 100 && (e is IOException || e is UnauthorizedAccessException)) { Thread.Sleep(30); }
            }
        }
        static void WriteWhole(Paths p, string file, string text)
        {
            SecureDir(p);
            var tmp = file + ".tmp";
            // (1.4.7) swapped in one step (it was deleted, then renamed: a scanner on the new file at that moment lost both),
            // tried again while another program holds it
            for (var i = 0; ; i++)
            {
                try
                {
                    File.WriteAllText(tmp, text, new UTF8Encoding(false));
                    if (File.Exists(file)) File.Replace(tmp, file, null, true); else File.Move(tmp, file);
                    return;
                }
                catch (Exception e) when (i < 8 && (e is IOException || e is UnauthorizedAccessException)) { Thread.Sleep(120); }
            }
        }
        // (an unreadable or damaged file is not "no approval key": risky actions stay locked, see ServersForm.Approve)
        public static PanelState LoadState(Paths p)
        {
            try
            {
                var text = ReadWhole(StateFile(p));
                if (text == null) return new PanelState { AsRead = "" };
                return ReadState(text);
            }
            catch { return new PanelState { Unreadable = true }; }
        }
        static PanelState ReadState(string text)
        {
            var s = PanelState.Parse(text); s.AsRead = text;
            if (!text.Contains("\napprovallocked=") || (s.ApprovalLocked.Length > 0) != (s.ApprovalPublic.Length > 0)) s.Unreadable = true;
            return s;
        }
        public static void SaveState(Paths p, PanelState s)
        {
            // (1.4.7) a state that could not be read is never saved: it would replace the approval key in the file
            if (s.Unreadable) throw new InvalidOperationException("this PC's approval file could not be read, so nothing is written over it. Close the panel, then open it again.");
            lock (FileGate) using (Turn(p))
            {
                var now = ReadWhole(StateFile(p));
                if (now != null && s.AsRead != null && now != s.AsRead) { var other = ReadState(now); if (!other.Unreadable) s.TakeOver(PanelState.Parse(s.AsRead), other); }
                var text = s.Serialize(); WriteWhole(p, StateFile(p), text); s.AsRead = text;
            }
        }
        public static Snapshot LoadSnapshot(Paths p, string server)
        {
            try { var f = Path.Combine(Dir(p), Snapshot.FileName(server)); return File.Exists(f) ? Snapshot.Parse(File.ReadAllText(f)) : null; } catch { return null; }
        }
        public static void SaveSnapshot(Paths p, string server, Snapshot s)
        {
            try { lock (FileGate) using (Turn(p)) WriteWhole(p, Path.Combine(Dir(p), Snapshot.FileName(server)), s.Serialize()); } catch { }
        }
        public static void DeleteSnapshot(Paths p, string server) { try { File.Delete(Path.Combine(Dir(p), Snapshot.FileName(server))); } catch { } }
        // one line per action; a failure to write the history never stops the action's result from being shown
        // (1.4.7) while the history or its seal can't be read (another program holds it), the lines wait for the next action
        static readonly List<HistoryEntry> Waiting = new List<HistoryEntry>();
        public static void AddHistory(Paths p, ServerProfile s, string action, string given, bool ok, string note)
        {
            try
            {
                lock (FileGate)
                {
                    Waiting.Add(new HistoryEntry { TimeUtc = DateTime.UtcNow, WindowsUser = Environment.UserDomainName + "\\" + Environment.UserName, Server = s == null ? "" : s.Name, Host = s == null ? "" : s.Host, Action = action, Given = given ?? "", Ok = ok, Note = Masker.Mask(ServerRules.SshProblem(note) ?? "") });
                    using (Turn(p)) while (Waiting.Count > 0) { WriteHistory(p, Waiting[0]); Waiting.RemoveAt(0); }
                }
            }
            catch (Exception e) { Log.Write("history not written: " + e.Message); }
        }
        static void WriteHistory(Paths p, HistoryEntry e)
        {
            SecureDir(p);
            var f = HistoryFile(p);
            var before = Lines(ReadWhole(f));
            var last = before.LastOrDefault();
            // (1.4.7) the seal is moved on only when it fits the file as it stands: a history somebody shortened or
            // deleted keeps showing it, also after the next action
            var sealedNow = Anchor(before.Count, last);
            var fits = Anchors(p) is string[] a ? a.Contains(sealedNow) : before.Count == 0 && !File.Exists(AnchorFile(p));
            var line = History.NextLine(last, e);
            var next = Anchor(before.Count + 1, line);
            // (both seals while the line is written: a panel that stops right there is not a changed history)
            if (fits) WriteWhole(p, AnchorFile(p), Protect(sealedNow + "\n" + next));
            for (var i = 0; ; i++)
            {
                try { File.AppendAllText(f, line + "\n", new UTF8Encoding(false)); break; }
                catch (Exception x) when (i < 8 && (x is IOException || x is UnauthorizedAccessException)) { Thread.Sleep(120); }
            }
            // (the last line's hash and the number of lines, encrypted for this Windows account: lines removed
            // from the END of the file show too, which the hash chain alone can't see; the line stands: a seal that can't
            // be written now still fits it, both are in it)
            if (fits) try { WriteWhole(p, AnchorFile(p), Protect(next)); } catch (Exception x) { Log.Write("history seal not renewed: " + x.Message); }
        }
        static List<string> Lines(string text) { return (text ?? "").Replace("\r", "").Split('\n').Where(l => l.Length > 0).ToList(); }
        static string Anchor(int count, string lastLine) { return count.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + (lastLine == null ? "" : lastLine.Split('\t').Last()); }
        // (null: none, or not one this account made; a file another program holds is an error, never "no seal")
        static string[] Anchors(Paths p) { var t = ReadWhole(AnchorFile(p)); try { return t == null ? null : Unprotect(t.Trim()).Split('\n'); } catch { return null; } }
        static string AnchorFile(Paths p) { return Path.Combine(Dir(p), "history.anchor"); }
        public static List<HistoryEntry> ReadHistory(Paths p, out bool intact)
        {
            intact = true; HistoryHeld = false;
            try
            {
                lock (FileGate) using (Turn(p))
                {
                    if (!File.Exists(HistoryFile(p))) { intact = !File.Exists(AnchorFile(p)); return new List<HistoryEntry>(); }
                    var list = History.Read(Lines(ReadWhole(HistoryFile(p))).ToArray(), out intact);
                    var anchors = Anchors(p);
                    if (anchors == null || !anchors.Contains(list.Count.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + (list.Count > 0 ? list[list.Count - 1].Hash : ""))) intact = false;
                    return list;
                }
            }
            catch { intact = false; HistoryHeld = true; return new List<HistoryEntry>(); }
        }
        public static bool HistoryHeld;   // (1.6.5) it could not be read at all: held by a backup or a virus scanner, never said to be changed
        // a temp folder of the panel's that a killed panel left behind (it may hold a key): wiped
        public static void WipeStaleTemp()
        {
            try
            {
                foreach (var d in Directory.GetDirectories(Path.GetTempPath(), "askmymodel-*"))
                    if (Regex.IsMatch(Path.GetFileName(d), "^askmymodel-[0-9a-f]{32}$") && LeftBehind(d)) Wipe(d);
            }
            catch { }
        }

        // ---------------------------------------------------------------- (1.1.30) the approval key
        // A new ed25519 key whose private half is locked with the approval password (ApprovalKey.Lock) and then
        // encrypted for this Windows account. The unlocked key exists only in a private temp file while ssh-keygen
        // makes it or signs with it, then the file is overwritten and deleted.
        public static void MakeApprovalKey(Paths p, PanelState state, string password)
        {
            var miss = MissingSsh(); if (miss != null) throw new InvalidOperationException(miss);
            var work = TempDir();
            try
            {
                var f = Path.Combine(work, "a");
                var r = Run(SshKeygen, "-q -t ed25519 -N \"\" -C \"askmymodel-approval@" + Safe(Environment.MachineName) + "\" -f \"" + f + "\"", null, 30000);
                if (r.Item1 != 0 || !File.Exists(f)) throw new InvalidOperationException("The key could not be made: " + r.Item2);
                state.ApprovalLocked = Protect(ApprovalKey.Lock(File.ReadAllText(f), password));
                state.ApprovalPublic = File.ReadAllText(f + ".pub").Trim();
                state.ApprovalFingerprint = Fingerprint(state.ApprovalPublic) ?? "";
            }
            finally { Wipe(work); }
        }
        // null when the password is wrong (or the key was made for another Windows account)
        public static string OpenApprovalKey(PanelState state, string password)
        {
            try { return state.HasApproval ? ApprovalKey.Unlock(Unprotect(state.ApprovalLocked), password) : null; } catch { return null; }
        }
        // "SHA256:..." of a public key line; null when it is not one
        public static string Fingerprint(string publicKeyLine)
        {
            var parts = (publicKeyLine ?? "").Trim().Split(' ');
            if (parts.Length < 2 || !Regex.IsMatch(parts[0], "^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384)$") || !Regex.IsMatch(parts[1], "^[A-Za-z0-9+/=]{60,}$")) return null;
            return ServerRules.NormalizeFingerprint(Run(SshKeygen, "-l -f -", parts[0] + " " + parts[1], 10000).Item2);
        }
        // The kit's signature (ssh-keygen -Y sign, namespace askmymodel-kit, what the server's update checks), written
        // to sigFile. The kit is read from standard input, so nothing is written next to it.
        public static void SignKit(string privateKeyText, string kitFile, string sigFile)
        {
            var work = TempDir();
            try
            {
                var key = Path.Combine(work, "a");
                File.WriteAllText(key, privateKeyText.Replace("\r\n", "\n"), new UTF8Encoding(false)); PrivateAcl(key, false);
                var psi = new ProcessStartInfo(SshKeygen, "-Y sign -f \"" + key + "\" -n askmymodel-kit") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true };
                using (var pr = Process.Start(psi))
                {
                    var o = pr.StandardOutput.ReadToEndAsync(); var e = pr.StandardError.ReadToEndAsync();
                    Feed(pr, () => File.OpenRead(kitFile));
                    if (!pr.WaitForExit(120000)) { try { pr.Kill(); } catch { } throw new InvalidOperationException("Signing the update took too long."); }
                    var m = Regex.Match(o.Result, "-----BEGIN SSH SIGNATURE-----[A-Za-z0-9+/=\\s]+-----END SSH SIGNATURE-----");
                    if (pr.ExitCode != 0 || !m.Success) throw new InvalidOperationException("The update could not be signed: " + (ServerRules.SshProblem(e.Result) ?? "ssh-keygen gave no signature"));
                    File.WriteAllText(sigFile, m.Value.Replace("\r\n", "\n") + "\n", new UTF8Encoding(false));
                }
            }
            finally { Wipe(work); }
        }
        // a private folder for a short job (a signature to send); the caller wipes it with WipeDir
        public static string NewWorkDir() { return TempDir(); }
        public static void WipeDir(string dir) { Wipe(dir); }

        // this Windows account only (inheritance removed, so not even SYSTEM or Administrators by default): OpenSSH
        // refuses a key file others can read
        static void PrivateAcl(string path, bool folder)
        {
            var who = Environment.UserDomainName + "\\" + Environment.UserName;
            Run(Path.Combine(Environment.SystemDirectory, "icacls.exe"), "\"" + path + "\" /inheritance:r /grant:r \"" + who + ":" + (folder ? "(OI)(CI)F" : "F") + "\"", null, 15000);
        }

        // ------------------------------------------------------------------------------------------ the panel's key
        // A new ed25519 key for this profile: the private half encrypted for this Windows account, the public half shown
        // to be installed on the server (panel-access.sh --key). Returns the public key line.
        public static string MakeKey(Paths p, ServerProfile s)
        {
            var miss = MissingSsh(); if (miss != null) throw new InvalidOperationException(miss);
            var work = TempDir();
            try
            {
                var f = Path.Combine(work, "k");
                var r = Run(SshKeygen, "-q -t ed25519 -N \"\" -C \"askmymodel-panel@" + Safe(Environment.MachineName) + "\" -f \"" + f + "\"", null, 30000);
                if (r.Item1 != 0 || !File.Exists(f)) throw new InvalidOperationException("The key could not be made: " + r.Item2);
                s.KeyEnc = Protect(File.ReadAllText(f));
                s.PublicKey = File.ReadAllText(f + ".pub").Trim();
                s.AdminKeyEnc = "";   // a new key means a new set-up on the server
                return s.PublicKey;
            }
            finally { Wipe(work); }
        }
        static string Safe(string s) { return new string((s ?? "pc").Where(c => char.IsLetterOrDigit(c) || c == '-').Take(30).ToArray()); }

        // The server's host keys as it presents them now, with their fingerprints, to compare with the fingerprint
        // panel-access.sh printed on the server. Nothing is trusted until they match (Pin).
        // (1.1.28) Read with ssh.exe itself, not ssh-keyscan: Windows' ssh-keyscan offers a key exchange it can't do
        // (sntrup761x25519), so it gets nothing from Ubuntu 24.04's OpenSSH 9.6. ssh stops at the sign-in (no key,
        // no password is offered) after writing the key it was shown to a throw-away known_hosts file.
        public static List<Tuple<string, string>> ScanHostKeys(ServerProfile s, out string why)
        {
            why = null;
            var miss = MissingSsh(); if (miss != null) throw new InvalidOperationException(miss);
            var bad = ServerRules.CheckProfile(s); if (bad != null) throw new InvalidOperationException(bad);
            var outList = new List<Tuple<string, string>>();
            var work = TempDir();
            try
            {
                var n = 0;
                foreach (var algs in new[] { "ssh-ed25519", "ecdsa-sha2-nistp256,ecdsa-sha2-nistp384" })
                {
                    var kh = Path.Combine(work, "kh" + (n++));
                    var r = Run(Ssh, "-F none -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=\"" + kh + "\""
                        + " -o GlobalKnownHostsFile=none -o HashKnownHosts=no -o UpdateHostKeys=no -o HostKeyAlgorithms=" + algs
                        + " -o PubkeyAuthentication=no -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no -o IdentityAgent=none"
                        + " -o ConnectTimeout=12 -p " + s.SshPort + " " + s.User + "@" + s.Host + " exit", null, 30000);
                    if (!File.Exists(kh)) { if (why == null) why = r.Item2; continue; }
                    foreach (var line in File.ReadAllText(kh).Replace("\r", "").Split('\n'))
                    {
                        var pinned = ServerRules.HostKeyLineFor(s, line);
                        if (pinned == null) continue;
                        var parts = pinned.Split(' ');
                        var fp = Run(SshKeygen, "-l -f -", parts[1] + " " + parts[2], 10000);
                        var f = ServerRules.NormalizeFingerprint(fp.Item2);
                        if (f != null && !outList.Any(k => k.Item1 == pinned)) outList.Add(Tuple.Create(pinned, f));
                    }
                }
            }
            finally { Wipe(work); }
            if (outList.Count > 0) why = null;
            return outList;
        }
        // Pins the host key whose fingerprint is the one given (from the server's own screen); false when none matches.
        public static bool Pin(ServerProfile s, string fingerprintFromServer, out string problem)
        {
            problem = null;
            var want = ServerRules.NormalizeFingerprint(fingerprintFromServer);
            if (want == null) { problem = "Paste the fingerprint exactly as panel-access.sh printed it (it starts with SHA256:)."; return false; }
            List<Tuple<string, string>> keys;
            string why;
            try { keys = ScanHostKeys(s, out why); } catch (Exception e) { problem = e.Message; return false; }
            if (keys.Count == 0)
            {
                problem = "The server did not answer on " + s.Host + ":" + s.SshPort + " (address, port, or the office address not allowed).";
                var said = ServerRules.SshProblem(why);
                if (said != null) problem += " SSH said: " + said;
                return false;
            }
            var hit = keys.FirstOrDefault(k => ServerRules.SameFingerprint(k.Item2, want));
            if (hit == null) { problem = "The server at that address shows a DIFFERENT fingerprint (" + keys[0].Item2 + "). Nothing was saved: check the address, and the fingerprint on the server."; return false; }
            s.HostKeyLine = hit.Item1;
            return true;
        }

        // ------------------------------------------------------------------------------------------ one connection
        readonly ServerProfile S; readonly Paths P;
        string work, keyFile, knownHosts;
        Process tunnel; int localPort;
        public ServerLink(Paths p, ServerProfile s)
        {
            P = p; S = s;
            var bad = ServerRules.CheckProfile(s); if (bad != null) throw new InvalidOperationException(bad);
            var miss = MissingSsh(); if (miss != null) throw new InvalidOperationException(miss);
            if (string.IsNullOrEmpty(s.KeyEnc)) throw new InvalidOperationException("This server has no panel key yet: make one in the server's settings.");
            if (string.IsNullOrEmpty(s.HostKeyLine)) throw new InvalidOperationException("This server's fingerprint is not confirmed yet: confirm it in the server's settings.");
        }
        // (1.1.30) after Dispose nothing is prepared again: a task still running when the window closed or the server
        // changed would otherwise write the key to a new temp folder, or start a port forward, that nobody cleans up
        volatile bool disposed;
        // (1.4.7) one at a time: two actions starting together made two key folders, or two port forwards
        readonly object gate = new object();
        void Prepare() { lock (gate) PrepareNow(); }
        void PrepareNow()
        {
            if (disposed) throw new ObjectDisposedException("ServerLink", "The connection to " + S.Name + " was closed.");
            if (work != null) return;
            work = TempDir();
            keyFile = Path.Combine(work, "k"); knownHosts = Path.Combine(work, "known_hosts");
            File.WriteAllText(keyFile, Unprotect(S.KeyEnc).Replace("\r\n", "\n"), new UTF8Encoding(false));
            PrivateAcl(keyFile, false);
            File.WriteAllText(knownHosts, S.HostKeyLine + "\n", new UTF8Encoding(false));
        }
        // forward: only the admin-page link (OpenTunnel) keeps its one -L; ClearAllForwardings also clears a -L given
        // on the command line, so it is set on every other connection only (1.1.29: it was on the link too, which then
        // never opened)
        string SshArgs(string extra, bool forward = false)
        {
            return "-F none -i \"" + keyFile + "\" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes"
                + " -o UserKnownHostsFile=\"" + knownHosts + "\" -o GlobalKnownHostsFile=none -o UpdateHostKeys=no"
                + " -o PreferredAuthentications=publickey -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no"
                + " -o ForwardAgent=no -o ForwardX11=no" + (forward ? "" : " -o ClearAllForwardings=yes")
                + " -o ConnectTimeout=12 -o ServerAliveInterval=15 -o ServerAliveCountMax=3"
                + " -p " + S.SshPort + " " + extra;
        }
        // One server action (ServerRules.Action) and its output; stdinFile: a file to send (a kit, its signature)
        public Tuple<int, string> Act(string action, string[] args, string stdinFile = null, int timeoutMs = 120000)
        {
            var cmd = ServerRules.Action(action, args ?? new string[0]);
            Prepare();
            var r = RunFile(Ssh, SshArgs("-T " + S.User + "@" + S.Host + " " + cmd), stdinFile, timeoutMs);
            Log.Write("server " + S.Name + ": " + action + " -> exit " + r.Item1);
            return Ended(action, r);
        }

        // (1.4.3) one server action with a short text on standard input (the cloud AI's API key): never an argument (it
        // could show in a process list), never written to a file on this PC, never in this panel's log (only the action)
        public Tuple<int, string> ActText(string action, string[] args, string stdinText, int timeoutMs = 120000)
        {
            var cmd = ServerRules.Action(action, args ?? new string[0]);
            Prepare();
            var r = Run(Ssh, SshArgs("-T " + S.User + "@" + S.Host + " " + cmd), stdinText ?? "", timeoutMs);
            Log.Write("server " + S.Name + ": " + action + " -> exit " + r.Item1);
            return Ended(action, r);
        }
        // (1.4.7) an answer that never came is said as that (ServerRules.Lost)
        static Tuple<int, string> Ended(string action, Tuple<int, string> r)
        {
            return ServerRules.MayHaveRun(action, r.Item1, r.Item2) ? Tuple.Create(r.Item1, (r.Item1 == -1 ? "" : r.Item2 + "\n") + ServerRules.Lost) : r;
        }

        // the forwarded port to the bridge's admin pages (only on this PC's own 127.0.0.1)
        readonly StringBuilder tunnelSaid = new StringBuilder();
        public int OpenTunnel() { lock (gate) return OpenTunnelNow(); }
        int OpenTunnelNow()
        {
            if (tunnel != null && !tunnel.HasExited) return localPort;
            Prepare();
            localPort = FreePort();
            var psi = new ProcessStartInfo(Ssh, SshArgs("-N -o ExitOnForwardFailure=yes -L 127.0.0.1:" + localPort + ":127.0.0.1:" + S.BridgePort + " " + S.User + "@" + S.Host, true))
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, RedirectStandardOutput = true, RedirectStandardInput = true };
            var t = Own(Process.Start(psi)); tunnel = t;
            // (1.4.7) what ssh says is read all along: unread, its pipe filled up while the AI service was down, and the link then
            // stood still until the panel was opened again
            lock (tunnelSaid) tunnelSaid.Length = 0;
            t.ErrorDataReceived += (s, e) => { if (e.Data != null) lock (tunnelSaid) { if (tunnelSaid.Length > 4000) tunnelSaid.Remove(0, 2000); tunnelSaid.AppendLine(e.Data); } };
            t.OutputDataReceived += (s, e) => { };
            t.BeginErrorReadLine(); t.BeginOutputReadLine();
            for (var i = 0; i < 60; i++)
            {
                if (disposed) { CloseTunnel(); throw new ObjectDisposedException("ServerLink", "The connection to " + S.Name + " was closed."); }
                if (t.HasExited) { t.WaitForExit(); string said; lock (tunnelSaid) said = tunnelSaid.ToString().Trim(); tunnel = null; throw new InvalidOperationException("The secure connection to " + S.Host + " closed: " + said); }
                if (PortOpen(localPort)) return localPort;
                Thread.Sleep(250);
            }
            CloseTunnel(); throw new InvalidOperationException("The secure connection to " + S.Host + " did not open in time.");
        }
        public void CloseTunnel() { var t = tunnel; tunnel = null; try { if (t != null && !t.HasExited) t.Kill(); } catch { } }

        // the bridge's admin key: fetched once over SSH, kept encrypted for this Windows account
        string AdminKey()
        {
            if (!string.IsNullOrEmpty(S.AdminKeyEnc)) { try { return Unprotect(S.AdminKeyEnc); } catch { S.AdminKeyEnc = ""; } }
            // (1.2.0) a viewer's panel gets the look-only key (status, logs, users pages; nothing that changes anything)
            var r = Act(S.IsViewer ? "view-key" : "admin-key", null, null, 30000);
            var k = ServerRules.KeyLine(r.Item2);
            if (r.Item1 != 0 || k == null) throw new InvalidOperationException("The server did not give its " + (S.IsViewer ? "look-only" : "admin") + " key." + (r.Item1 != 0 ? " " + Masker.Mask(ServerRules.SshProblem(r.Item2) ?? "") : ""));
            S.AdminKeyEnc = Protect(k);
            return k;
        }
        // (1.1.30) the reply's body; an error reply (400 and up) is an error, with the bridge's own short reason
        public string AdminRequest(string method, string path, string jsonBody = null, int timeoutMs = 15000)
        {
            var r = AdminCall(method, path, jsonBody, timeoutMs);
            if (r.Item1 >= 400)
            {
                var why = MiniJson.Str(MiniJson.Parse(r.Item2), "error") ?? MiniJson.Str(MiniJson.Parse(r.Item2), "answer");
                throw new InvalidOperationException("The bridge refused (" + r.Item1 + (why != null ? ": " + Masker.Mask(why) : "") + ").");
            }
            return r.Item2;
        }
        // the HTTP status and the body (for a caller that handles an error reply itself)
        public Tuple<int, string> AdminCall(string method, string path, string jsonBody = null, int timeoutMs = 15000)
        {
            // (1.4.7) "not found" with a key kept from before is most often a changed key (a new install): asked once more with
            // the key the server has now, instead of failing until the next try
            var kept = !string.IsNullOrEmpty(S.AdminKeyEnc);
            var r = AdminCallOnce(method, path, jsonBody, timeoutMs);
            return r.Item1 == 404 && kept ? AdminCallOnce(method, path, jsonBody, timeoutMs) : r;
        }
        Tuple<int, string> AdminCallOnce(string method, string path, string jsonBody, int timeoutMs)
        {
            var port = OpenTunnel();
            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + path);
            req.Method = method; req.Timeout = timeoutMs; req.ReadWriteTimeout = timeoutMs; req.Proxy = null;
            req.Headers["X-AskMyModel-Key"] = AdminKey();
            try
            {
                if (jsonBody != null) { var b = Encoding.UTF8.GetBytes(jsonBody); req.ContentType = "application/json"; req.ContentLength = b.Length; using (var s = req.GetRequestStream()) s.Write(b, 0, b.Length); }
                using (var resp = (HttpWebResponse)req.GetResponse()) using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) return Tuple.Create((int)resp.StatusCode, sr.ReadToEnd());
            }
            catch (WebException e) when (e.Response is HttpWebResponse hr)
            {
                // the key changed on the server (a new install): fetch it again next time
                if (hr.StatusCode == HttpStatusCode.NotFound) S.AdminKeyEnc = "";
                using (var sr = new StreamReader(hr.GetResponseStream(), Encoding.UTF8)) return Tuple.Create((int)hr.StatusCode, sr.ReadToEnd());
            }
            catch (WebException e)
            {
                // (1.4.7) no answer at all over this link: the next request opens a new one (a refusal keeps it: the link works)
                if (e.Status == WebExceptionStatus.Timeout || e.Status == WebExceptionStatus.ConnectFailure) CloseTunnel();
                throw new InvalidOperationException(method == "GET" ? "The AI service did not answer (" + e.Status + ")." : ServerRules.Lost, e);
            }
        }

        public void Dispose() { disposed = true; CloseTunnel(); lock (gate) { CloseTunnel(); if (work != null) { Wipe(work); work = null; } } }

        // ------------------------------------------------------------------------------------------ helpers
        static string TempDir()
        {
            var d = Path.Combine(Path.GetTempPath(), "askmymodel-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(d); PrivateAcl(d, true);
            lock (Held) Held[d] = new FileStream(Path.Combine(d, "in-use"), FileMode.Create, FileAccess.ReadWrite, FileShare.None);
            return d;
        }
        // (1.6.5) each work folder holds a file that is open as long as its panel lives: one that can be opened was left behind by a panel that was killed,
        // and is wiped at the next start (it held a key in clear text for 6 hours, and a second session wiped the key of a panel in use)
        static readonly Dictionary<string, FileStream> Held = new Dictionary<string, FileStream>(StringComparer.OrdinalIgnoreCase);
        static bool LeftBehind(string dir)
        {
            var f = Path.Combine(dir, "in-use");
            if (!File.Exists(f)) return Directory.GetLastWriteTimeUtc(dir) < DateTime.UtcNow.AddHours(-6);   // (made by an older panel)
            try { using (File.Open(f, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) return true; } catch { return false; }
        }
        // (1.6.5) every ssh ends with this panel, also when the panel is killed: Windows ends what is in this job when its last handle closes
        // (a killed panel left the tunnel to the admin pages open for as long as the server ran)
        static readonly IntPtr Job = MakeJob();
        static Process Own(Process p) { try { if (Job != IntPtr.Zero) AssignProcessToJobObject(Job, p.Handle); } catch (Exception e) { Log.Write("ssh is not tied to the panel: " + e.Message); } return p; }
        static IntPtr MakeJob()
        {
            var j = CreateJobObject(IntPtr.Zero, null); if (j == IntPtr.Zero) return j;
            var limits = new byte[IntPtr.Size == 8 ? 144 : 112]; BitConverter.GetBytes(0x2000).CopyTo(limits, 16);   // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, LimitFlags = KILL_ON_JOB_CLOSE
            if (SetInformationJobObject(j, 9, limits, limits.Length)) return j;
            Log.Write("no job for ssh: " + System.Runtime.InteropServices.Marshal.GetLastWin32Error()); return IntPtr.Zero;
        }
        [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr security, string name);
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int size);
        [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        static void Wipe(string dir)
        {
            lock (Held) { FileStream h; if (Held.TryGetValue(dir, out h)) { h.Dispose(); Held.Remove(dir); } }
            try
            {
                foreach (var f in Directory.GetFiles(dir))
                {
                    try { var len = new FileInfo(f).Length; using (var s = File.OpenWrite(f)) { s.Write(new byte[len], 0, (int)len); } } catch { }
                    try { File.Delete(f); } catch { }
                }
                Directory.Delete(dir, true);
            }
            catch { }
        }
        static int FreePort() { var l = new TcpListener(IPAddress.Loopback, 0); l.Start(); var p = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop(); return p; }
        static bool PortOpen(int port) { try { using (var c = new TcpClient()) { var t = c.ConnectAsync(IPAddress.Loopback, port); return t.Wait(300) && c.Connected; } } catch { return false; } }

        // (1.4.7) what is sent goes beside the wait, so the time limit covers it too, and a server that refuses early (a full
        // disk) is quoted instead of "the pipe has been ended"
        static void Feed(Process pr, Func<Stream> open)
        {
            var to = pr.StandardInput;
            System.Threading.Tasks.Task.Run(() =>
            {
                try { using (var f = open()) f.CopyTo(to.BaseStream); } catch (Exception e) { if (!(e is IOException) || e is FileNotFoundException) Log.Write("sending stopped: " + e.Message); }
                try { to.Close(); } catch { }
            });
        }
        static Tuple<int, string> Run(string exe, string args, string stdinText, int timeoutMs)
        {
            var psi = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = stdinText != null, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            using (var pr = Own(Process.Start(psi)))
            {
                var o = pr.StandardOutput.ReadToEndAsync(); var e = pr.StandardError.ReadToEndAsync();
                if (stdinText != null) Feed(pr, () => new MemoryStream(new UTF8Encoding(false).GetBytes(stdinText)));
                if (!pr.WaitForExit(timeoutMs)) { try { pr.Kill(); } catch { } return Tuple.Create(-1, "timed out"); }
                return Tuple.Create(pr.ExitCode, (o.Result + "\n" + e.Result).Trim());
            }
        }
        static Tuple<int, string> RunFile(string exe, string args, string stdinFile, int timeoutMs)
        {
            var psi = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            using (var pr = Own(Process.Start(psi)))
            {
                var o = pr.StandardOutput.ReadToEndAsync(); var e = pr.StandardError.ReadToEndAsync();
                Feed(pr, () => stdinFile == null ? Stream.Null : File.OpenRead(stdinFile));
                if (!pr.WaitForExit(timeoutMs)) { try { pr.Kill(); } catch { } return Tuple.Create(-1, "timed out"); }
                return Tuple.Create(pr.ExitCode, (o.Result + "\n" + e.Result).Trim());
            }
        }
    }
}
