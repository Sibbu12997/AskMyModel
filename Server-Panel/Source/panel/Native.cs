// Process helpers (Windows): a process's exact program path, its child processes, and stopping a process tree.
// Used so Stop only ever ends processes this panel started (matched by PID + program path + start time).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;

namespace AskMyModel
{
    public static class Native
    {
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snap, ref PROCESSENTRY32 e);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snap, ref PROCESSENTRY32 e);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct PROCESSENTRY32
        {
            public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID;
            public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
        }

        const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

        public static string ImagePath(int pid)
        {
            var h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (h == IntPtr.Zero) return null;
            try
            {
                var sb = new StringBuilder(1024); int size = sb.Capacity;
                return QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString() : null;
            }
            finally { CloseHandle(h); }
        }

        // (pid, parent pid, exe name) for every process
        public static List<Tuple<int, int, string>> AllProcesses()
        {
            var list = new List<Tuple<int, int, string>>();
            var snap = CreateToolhelp32Snapshot(0x2, 0);
            if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return list;
            try
            {
                var e = new PROCESSENTRY32 { dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32)) };
                if (Process32FirstW(snap, ref e))
                    do { list.Add(Tuple.Create((int)e.th32ProcessID, (int)e.th32ParentProcessID, e.szExeFile)); } while (Process32NextW(snap, ref e));
            }
            finally { CloseHandle(snap); }
            return list;
        }

        // children, grandchildren... of pid; a child must have started after its parent (PIDs are reused on Windows)
        public static List<int> Descendants(int pid)
        {
            var all = AllProcesses(); var result = new List<int>(); var queue = new Queue<int>(); queue.Enqueue(pid);
            while (queue.Count > 0)
            {
                var p = queue.Dequeue(); var ps = StartTime(p);
                foreach (var t in all)
                {
                    if (t.Item2 != p || t.Item1 == pid || result.Contains(t.Item1)) continue;
                    var cs = StartTime(t.Item1);
                    if (ps.HasValue && cs.HasValue && cs.Value < ps.Value) continue;
                    result.Add(t.Item1); queue.Enqueue(t.Item1);
                }
            }
            return result;
        }

        // ends pid and every descendant whose program sits under one of the given folders (this install, Ollama)
        public static void KillTree(int pid, params string[] folders)
        {
            foreach (var c in Descendants(pid))
            {
                var path = ImagePath(c);
                if (path != null && folders.Any(f => path.StartsWith(f.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))) Kill(c);
            }
            Kill(pid);
        }

        [DllImport("kernel32.dll")] public static extern bool AttachConsole(int pid);

        public static DateTime? StartTime(int pid)
        {
            try { using (var p = Process.GetProcessById(pid)) return p.HasExited ? (DateTime?)null : p.StartTime.ToUniversalTime(); }
            catch { return null; }
        }

        // PIDs whose program is exactly this file (case-insensitive full path)
        public static List<int> ProcessesRunning(string exePath)
        {
            var name = System.IO.Path.GetFileName(exePath); var found = new List<int>();
            foreach (var t in AllProcesses())
                if (string.Equals(t.Item3, name, StringComparison.OrdinalIgnoreCase)
                    && string.Equals(ImagePath(t.Item1), exePath, StringComparison.OrdinalIgnoreCase)) found.Add(t.Item1);
            return found;
        }

        public static void Kill(int pid)
        {
            try { using (var p = Process.GetProcessById(pid)) { if (!p.HasExited) { p.Kill(); p.WaitForExit(5000); } } } catch { }
        }
    }
}
