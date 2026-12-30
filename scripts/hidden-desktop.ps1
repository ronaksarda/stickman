# Runs a command on a second, invisible Windows desktop and waits for it. Windows it opens cannot appear on your screen.
# One exception: a Store app started through explorer.exe opens on your real desktop. live-tabs.ts blocks that.
#
#   powershell -ExecutionPolicy Bypass -File scripts/hidden-desktop.ps1
param([string]$Cmd = "node --import tsx scripts/live-tabs.ts", [string]$Dir = (Split-Path $PSScriptRoot), [int]$Secs = 95, [string]$Log = "stick-live-tabs.txt")
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class Hid {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct SI { public int cb; public string r; public string desk; public string title; public int x,y,xs,ys,xc,yc,fill,flags; public short show, cb2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] public struct PI { public IntPtr p, t; public int pid, tid; }
  [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateDesktop(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcess(string a, string c, IntPtr pa, IntPtr ta, bool inh, uint fl, IntPtr env, string dir, ref SI si, out PI pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out int c);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr j, uint c);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr t);
  static string Name = "StickTest" + System.Diagnostics.Process.GetCurrentProcess().Id;
  public static int Run(string cmd, string dir, int secs) {
    var d = CreateDesktop(Name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero); if (d == IntPtr.Zero) return -1;
    var si = new SI(); si.cb = Marshal.SizeOf(si); si.desk = "WinSta0\\" + Name; PI pi;
    if (!CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, 0x08000004, IntPtr.Zero, dir, ref si, out pi)) return -2;
    var job = CreateJobObject(IntPtr.Zero, null); AssignProcessToJobObject(job, pi.p); ResumeThread(pi.t); // everything it starts dies with it
    uint w = WaitForSingleObject(pi.p, (uint)secs * 1000); int c; GetExitCodeProcess(pi.p, out c); TerminateJobObject(job, 9);
    return w == 0 ? c : -3;
  }
}
"@
$code = [Hid]::Run($Cmd, $Dir, $Secs)
$log = Join-Path $env:TEMP $Log
if (Test-Path $log) { Get-Content $log }
exit $code
