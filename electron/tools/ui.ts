// The part that really touches Windows. TypeScript cannot reach the buttons of other programs, but C# can.
// So the long text below is C#, wrapped in PowerShell. It is started once and kept running, and we send it one line at a time.
//
// You do not have to read the C#. Read from "let psProc" down: how to start another program, talk to it, and survive its crash.
//   runPs   send one line, get the answer
//   stack   all open windows, the front one first
//   BgPress, BgType, BgKeys   (in the C#) press and type without taking your mouse, in a window behind yours
//
// Screen, cursor, keyboard, and window control: persistent DPI-aware Win32+UIA PowerShell worker. Clicking and typing live in hands.ts.
import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { ids, ToolError, type Item, type Tool } from './rt';
import { isMoneyPage, isPrivateName, minus, secretsIn, type Box } from '../private';
import { isVault } from '../policy';
import { KEY_VK, MOD_VK, parseKeys } from './ui-math';

// Win32 + UIAutomation preamble compiled once per persistent PowerShell worker.
const WIN32_HEAD = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing
$uiaRefs = @(
  [System.Windows.Automation.AutomationElement].Assembly.Location,
  [System.Windows.Automation.ControlType].Assembly.Location,
  [System.Windows.Rect].Assembly.Location,
  [System.Drawing.Bitmap].Assembly.Location
)
Add-Type -ReferencedAssemblies $uiaRefs -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

public static class CouchWin32 {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }

  public static void InitDpi() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {} }

  public static void Click(int x, int y, string btn) {
    InitDpi();
    SetCursorPos(x, y);
    var list = new List<INPUT>();
    uint down = btn == "right" ? 0x0008u : 0x0002u;
    uint up   = btn == "right" ? 0x0010u : 0x0004u;
    int reps  = btn == "double" ? 2 : 1;
    for (int i = 0; i < reps; i++) {
      list.Add(new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = down } } });
      list.Add(new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = up } } });
    }
    var arr = list.ToArray();
    SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Scroll(int delta) {
    var arr = new[] { new INPUT { type = 0, u = new InputUnion { mi = new MOUSEINPUT { dwFlags = 0x0800u, mouseData = unchecked((uint)delta) } } } };
    SendInput(1, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Keys(ushort[] mods, ushort key) {
    var list = new List<INPUT>();
    foreach (var m in mods) list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = m } } });
    list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = key } } });
    list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = key, dwFlags = 2 } } });
    for (int i = mods.Length - 1; i >= 0; i--) list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = mods[i], dwFlags = 2 } } });
    var arr = list.ToArray();
    SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void TypeText(string s, bool enter) {
    var list = new List<INPUT>();
    foreach (char ch in s) {
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wScan = ch, dwFlags = 4 } } });
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wScan = ch, dwFlags = 6 } } });
    }
    if (enter) {
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = 0x0D } } });
      list.Add(new INPUT { type = 1, u = new InputUnion { ki = new KEYBDINPUT { wVk = 0x0D, dwFlags = 2 } } });
    }
    var arr = list.ToArray();
    if (arr.Length > 0) SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));
  }

  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int value, int size);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }

  // Windows may refuse to hand over focus, so borrow the front window's input thread, then check who is really in front.
  public static bool FocusHandle(long hwnd) {
    var h = new IntPtr(hwnd);
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int i = 0; i < 4; i++) {
      var fg = GetForegroundWindow();
      if (fg == h) return true;
      uint pid; uint other = GetWindowThreadProcessId(fg, out pid); uint me = GetCurrentThreadId();
      // Never join a program that hangs: the keyboard of the user would hang with it.
      bool joined = other != 0 && other != me && !IsHungAppWindow(fg) && AttachThreadInput(me, other, true);
      try { BringWindowToTop(h); SetForegroundWindow(h); } finally { if (joined) AttachThreadInput(me, other, false); }
      System.Threading.Thread.Sleep(60);
    }
    return GetForegroundWindow() == h;
  }

  // The wheel goes to the window under the cursor, so put the cursor over the target first.
  public static void ScrollAt(long hwnd, int delta) {
    InitDpi(); POINT was; GetCursorPos(out was);
    var r = AutomationElement.FromHandle(new IntPtr(hwnd)).Current.BoundingRectangle;
    SetCursorPos((int)(r.X + r.Width * 0.6), (int)(r.Y + r.Height * 0.6));
    Scroll(delta); System.Threading.Thread.Sleep(60); SetCursorPos(was.X, was.Y);
  }

  static uint PidOf(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }
  static string ProcOf(uint pid) { try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
  static string Clean(string s) { return (s ?? "").Replace("\\t", " ").Replace("\\r", " ").Replace("\\n", " ").Trim(); }

  // First line: the window the user is working in (top of the stack, not one of ours). Then the others.
  public static string Stack(int ownPid) {
    var rows = new List<string>();
    EnumWindows((h, _) => {
      if (!IsWindowVisible(h) || GetWindowTextLength(h) <= 0) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4); // suspended Store apps look visible but are not
      if (cloaked != 0) return true;
      uint pid = PidOf(h);
      if (pid == ownPid) return true;
      var sb = new StringBuilder(300); GetWindowText(h, sb, sb.Capacity);
      string title = Clean(sb.ToString());
      if (title.Length == 0 || title == "Program Manager" || ProcOf(pid) == "msedgewebview2") return true; // the page inside an app: see PageOf
      rows.Add(h.ToInt64() + "\\t" + ProcOf(pid) + "\\t" + (IsIconic(h) ? "1" : "0") + "\\t" + title);
      return true;
    }, IntPtr.Zero);
    for (int i = 0; i < rows.Count; i++) { var f = rows[i].Split('\\t'); rows[i] = f[0] + "\\t" + f[1] + "\\t" + f[2] + "\\t" + Inner(long.Parse(f[0]), f[1]) + "\\t" + f[3]; }
    return string.Join("\\n", rows);
  }

  // The full name of a browser window. Chrome says only there that it is an Incognito window. "?" = could not be found out.
  static readonly Dictionary<string, string> inner = new Dictionary<string, string>();
  static readonly HashSet<string> Chromium = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "chrome", "msedge", "brave", "opera", "vivaldi", "arc" };
  static string Inner(long hwnd, string proc) {
    if (!Chromium.Contains(proc)) return "";
    string key = hwnd + "/" + PidOf(new IntPtr(hwnd)), name;
    if (inner.TryGetValue(key, out name)) return name; // a window never changes from one kind to the other
    for (int i = 0; i < 3; i++) {
      if (i > 0) System.Threading.Thread.Sleep(120);
      try {
        var el = AutomationElement.FromHandle(new IntPtr(hwnd)).FindFirst(TreeScope.Children, new PropertyCondition(AutomationElement.ClassNameProperty, "BrowserRootView"));
        if (el != null && Clean(el.Current.Name).Length > 0) return inner[key] = Clean(el.Current.Name);
      } catch {}
    }
    return "?";
  }

  [DllImport("user32.dll")] static extern IntPtr GetWindowLongPtr(IntPtr h, int n);
  // Every window you can see, from the top down: where it is, and whether it hides what is under it.
  public static string Places(int ownPid) {
    InitDpi(); var rows = new List<string>();
    EnumWindows((h, _) => {
      if (!IsWindowVisible(h) || IsIconic(h) || PidOf(h) == ownPid) return true;
      int cloaked = 0; DwmGetWindowAttribute(h, 14, out cloaked, 4); if (cloaked != 0) return true;
      RECT r; GetWindowRect(h, out r); if (r.R - r.L < 2 || r.B - r.T < 2) return true;
      bool solid = (GetWindowLongPtr(h, -20).ToInt64() & 0x80020) == 0 && GetWindowTextLength(h) > 0; // layered or click-through ones may be see-through
      rows.Add(h.ToInt64() + "\\t" + r.L + "\\t" + r.T + "\\t" + (r.R - r.L) + "\\t" + (r.B - r.T) + "\\t" + (solid ? "1" : "0"));
      return true;
    }, IntPtr.Zero);
    return string.Join("\\n", rows);
  }

  static AutomationElementCollection Written(long hwnd) {
    var cr = new CacheRequest(); cr.Add(AutomationElement.NameProperty); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.BoundingRectangleProperty); cr.Add(AutomationElement.IsPasswordProperty);
    using (cr.Activate()) return Root(hwnd).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
  }
  static bool Holds(AutomationElement el) { var t = el.Cached.ControlType; return t == ControlType.Document || t == ControlType.Edit; }
  // All the text a window shows, to look for numbers that must not leave this PC.
  public static string Texts(long hwnd) {
    var sb = new StringBuilder();
    foreach (AutomationElement el in Written(hwnd)) {
      if (sb.Length > 300000) break;
      if (el.Cached.IsPassword) continue;
      sb.Append(el.Cached.Name).Append('\\n');
      object p; if (Holds(el)) try { if (el.TryGetCurrentPattern(TextPattern.Pattern, out p)) sb.Append(((TextPattern)p).DocumentRange.GetText(100000)).Append('\\n'); else if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) sb.Append(((ValuePattern)p).Current.Value).Append('\\n'); } catch {}
    }
    return Convert.ToBase64String(Encoding.UTF8.GetBytes(sb.ToString()));
  }
  // Where these texts stand on the screen.
  public static string Spots(long hwnd, string[] finds) {
    var rows = new List<string>();
    Action<System.Windows.Rect> add = r => { if (!r.IsEmpty && r.Width > 0) rows.Add((int)r.X + "\\t" + (int)r.Y + "\\t" + (int)r.Width + "\\t" + (int)r.Height); };
    foreach (AutomationElement el in Written(hwnd)) {
      object p; bool text = false;
      if (Holds(el)) try {
        if (el.TryGetCurrentPattern(TextPattern.Pattern, out p)) {
          text = true; var all = ((TextPattern)p).DocumentRange;
          foreach (var f in finds) {
            var left = all.Clone();
            for (int i = 0; i < 20; i++) {
              var hit = left.FindText(f, false, false); if (hit == null) break;
              foreach (var r in hit.GetBoundingRectangles()) add(r);
              left.MoveEndpointByRange(System.Windows.Automation.Text.TextPatternRangeEndpoint.Start, hit, System.Windows.Automation.Text.TextPatternRangeEndpoint.End);
            }
          }
        } else if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) foreach (var f in finds) if (((ValuePattern)p).Current.Value.Contains(f)) add(el.Cached.BoundingRectangle);
      } catch {}
      if (!text) foreach (var f in finds) if ((el.Cached.Name ?? "").Contains(f)) { add(el.Cached.BoundingRectangle); break; }
    }
    return string.Join("\\n", rows);
  }

  static List<AutomationElement> els = new List<AutomationElement>();
  static readonly HashSet<string> Useful = new HashSet<string> { "Button", "Edit", "ListItem", "Hyperlink", "TabItem", "MenuItem", "CheckBox", "RadioButton", "ComboBox", "TreeItem", "DataItem", "SplitButton", "Document", "Text", "Slider" };

  static string TypeOf(ControlType t) { var n = t.ProgrammaticName; return n.Substring(n.IndexOf('.') + 1); }

  // Open and Save in the file window of Windows say that they are a pane called "File name:". What stands on them is the truth.
  static string Face(AutomationElement el) { var t = new StringBuilder(80); GetWindowText(new IntPtr(el.Current.NativeWindowHandle), t, 80); string s = Clean(t.ToString().Replace("&", "")); return s.Length > 0 ? s : null; }

  // Numbered elements of one window. Position in els = id - 1, valid until the next Snapshot.
  public static string Snapshot(long hwnd, int max, int maxText) {
    InitDpi();
    els.Clear();
    var root = Root(hwnd);
    var cr = new CacheRequest();
    cr.Add(AutomationElement.NameProperty); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.BoundingRectangleProperty);
    cr.Add(AutomationElement.IsEnabledProperty); cr.Add(AutomationElement.IsPasswordProperty); cr.Add(AutomationElement.HasKeyboardFocusProperty); cr.Add(AutomationElement.HelpTextProperty); cr.Add(AutomationElement.ClassNameProperty);
    AutomationElementCollection all;
    using (cr.Activate()) all = root.FindAll(TreeScope.Descendants, new AndCondition(new PropertyCondition(AutomationElement.IsOffscreenProperty, false), new PropertyCondition(AutomationElement.IsControlElementProperty, true)));
    var rows = new List<string>(); int texts = 0; string prevName = "";
    foreach (AutomationElement el in all) {
      if (els.Count >= max) break;
      string type = TypeOf(el.Cached.ControlType);
      string face = type == "Pane" && el.Cached.ClassName == "Button" ? Face(el) : null; if (face != null) type = "Button";
      if (!Useful.Contains(type)) continue;
      var r = el.Cached.BoundingRectangle;
      if (r.IsEmpty || r.Width < 3 || r.Height < 3) continue;
      string name = Clean(el.Cached.Name);
      if (name.Length == 0) name = Clean(el.Cached.HelpText);
      if (face != null) name = face;
      if (type == "Text") { if (name.Length == 0 || name == prevName || ++texts > maxText) continue; }
      prevName = name;
      bool pw = el.Cached.IsPassword;
      string val = "";
      if (!pw && (type == "Edit" || type == "ComboBox" || type == "Document")) {
        try { object p; if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) val = Clean(((ValuePattern)p).Current.Value); } catch {}
        if (val.Length > 300) val = val.Substring(0, 300);
      }
      if (type == "CheckBox" || type == "RadioButton") val = OnOff(el);
      if (name.Length > 200) name = name.Substring(0, 200);
      els.Add(el);
      rows.Add(string.Join("\\t", new string[] { els.Count.ToString(), type, el.Cached.IsEnabled ? "1" : "0", (lastField != null ? Automation.Compare(lastField, el) : el.Cached.HasKeyboardFocus) ? "1" : "0", pw ? "1" : "0",
        ((int)r.X).ToString(), ((int)r.Y).ToString(), ((int)r.Width).ToString(), ((int)r.Height).ToString(), name, val }));
    }
    return string.Join("\\n", rows);
  }

  static string OnOff(AutomationElement el) {
    object p;
    try {
      if (el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) return ((TogglePattern)p).Current.ToggleState == ToggleState.On ? "on" : "off";
      if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) return ((SelectionItemPattern)p).Current.IsSelected ? "on" : "off";
    } catch {}
    return "";
  }

  // Press one element from the last Snapshot. It must still be the same thing, and really be on top at that spot.
  public static string PressEl(long hwnd, int id, string name, string btn) {
    if (id < 1 || id > els.Count) return "gone";
    var el = els[id - 1];
    System.Windows.Rect r; string now; string type;
    try { r = el.Current.BoundingRectangle; now = Clean(el.Current.Name); if (now.Length == 0) now = Clean(el.Current.HelpText); type = TypeOf(el.Current.ControlType); if (type == "Pane") { now = Face(el) ?? now; type = "Button"; } } catch { return "gone"; }
    if (now.Length > 200) now = now.Substring(0, 200);
    if (now != name) return "changed";
    if (r.IsEmpty || r.Width < 1) return "gone";
    if (!FocusHandle(hwnd)) return "nofocus";
    if (type == "Document") { try { el.SetFocus(); return "ok"; } catch { return "nofocus"; } } // the middle of a page could be any link
    int x = (int)(r.X + r.Width / 2); int y = (int)(r.Y + r.Height / 2);
    if (PidOf(WindowFromPoint(new POINT { X = x, Y = y })) != (uint)el.Current.ProcessId && PidOf(WindowFromPoint(new POINT { X = x, Y = y })) != PidOf(new IntPtr(hwnd))) return "covered";
    Click(x, y, btn);
    return "ok";
  }

  // ---------- background hands: act on a window without moving the mouse or taking the front from the user ----------

  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumWindowsProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool GetKeyboardState(byte[] k);
  [DllImport("user32.dll")] static extern bool SetKeyboardState(byte[] k);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }

  static AutomationElement lastField; // where his typing goes: Windows only knows the user's focus
  static IntPtr clickAt = IntPtr.Zero; static POINT clickPt; static int clickTime;

  static void Nap(int ms) { System.Threading.Thread.Sleep(ms); }
  static bool IsEngine(IntPtr h) { var s = new StringBuilder(64); GetClassName(h, s, 64); return s.ToString().StartsWith("Chrome_WidgetWin"); }

  [StructLayout(LayoutKind.Sequential)] struct PROCINFO { public IntPtr a; public IntPtr b; public IntPtr c; public IntPtr d; public IntPtr pid; public IntPtr parent; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr p, int kind, ref PROCINFO info, int size, out int got);
  static uint ParentOf(uint pid) {
    try { using (var p = System.Diagnostics.Process.GetProcessById((int)pid)) { var i = new PROCINFO(); int got; return NtQueryInformationProcess(p.Handle, 0, ref i, Marshal.SizeOf(i), out got) == 0 ? (uint)i.parent.ToInt64() : 0; } } catch { return 0; }
  }

  // Some apps (WhatsApp) draw their page through a separate window that belongs to a helper process of theirs.
  // Their own window then looks empty. Zero when it is an ordinary app.
  static readonly Dictionary<IntPtr, IntPtr> pages = new Dictionary<IntPtr, IntPtr>();
  static IntPtr PageOf(IntPtr top) {
    IntPtr hit; if (pages.TryGetValue(top, out hit) && IsWindowVisible(hit)) return hit;
    hit = IntPtr.Zero; uint app = PidOf(top);
    EnumWindows((h, _) => {
      if (!IsEngine(h) || !IsWindowVisible(h) || PidOf(h) == app) return true;
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 100 || ProcOf(PidOf(h)) != "msedgewebview2" || ParentOf(PidOf(h)) != app) return true;
      hit = h; return false;
    }, IntPtr.Zero);
    if (hit != IntPtr.Zero) pages[top] = hit;
    return hit;
  }
  static AutomationElement Root(long hwnd) { var h = new IntPtr(hwnd); var page = IsEngine(h) ? IntPtr.Zero : PageOf(h); return AutomationElement.FromHandle(page != IntPtr.Zero ? page : h); }

  // The browser engine window at a point: the window itself (Chrome, Edge, Electron apps) or one inside it (WebView2 apps).
  // An engine takes posted mouse and key messages while another window has the front.
  static IntPtr Engine(IntPtr top, int x, int y) {
    if (IsEngine(top)) return top;
    IntPtr hit = IntPtr.Zero;
    EnumChildWindows(top, (c, _) => { RECT r; if (IsEngine(c) && IsWindowVisible(c) && GetWindowRect(c, out r) && x >= r.L && x < r.R && y >= r.T && y < r.B) hit = c; return true; }, IntPtr.Zero);
    return hit != IntPtr.Zero ? hit : PageOf(top);
  }
  static IntPtr Engine(IntPtr top) { RECT r; GetWindowRect(top, out r); return Engine(top, (r.L + r.R) / 2, (r.T + r.B) / 2); }

  [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr h, POINT p, uint flags);
  // Classic controls are windows of their own and take posted clicks too. Selecting a row there would not count as a click.
  static IntPtr Classic(IntPtr top, AutomationElement el, string type, int x, int y) {
    if (Array.IndexOf(new[] { "ListItem", "TreeItem", "DataItem", "TabItem", "Button", "CheckBox", "RadioButton" }, type) < 0) return IntPtr.Zero;
    string kit = ""; try { kit = el.Current.FrameworkId; } catch {}
    if (kit != "Win32" && kit != "WinForm") return IntPtr.Zero;
    // A pop-up or an open list is a window of its own: from the top window the click would land on what is behind it.
    var w = top;
    try { for (var e = el; e != null; e = TreeWalker.RawViewWalker.GetParent(e)) { int own = e.Current.NativeWindowHandle; if (own != 0) { w = new IntPtr(own); break; } } } catch {}
    if (w != top && (type == "Button" || type == "CheckBox" || type == "RadioButton") && el.Current.NativeWindowHandle != 0) return w;
    for (int i = 0; i < 20; i++) { var p = new POINT { X = x, Y = y }; ScreenToClient(w, ref p); var c = ChildWindowFromPointEx(w, p, 1); if (c == IntPtr.Zero || c == w) break; w = c; }
    return w == top ? IntPtr.Zero : w;
  }

  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint how);
  // Behind the window of the user. A window put behind an always-on-top one (Stick himself, the taskbar) becomes always-on-top
  // too and then covers everything the user opens. So: behind the first ordinary window below it.
  static void Under(IntPtr h, IntPtr user) {
    if (user == IntPtr.Zero || user == h) return;
    var w = user;
    while (w != IntPtr.Zero && ((GetWindowLong(w, -20) & 8) != 0 || w == h || !IsWindowVisible(w))) w = GetWindow(w, 2);
    if (w != IntPtr.Zero) SetWindowPos(h, w, 0, 0, 0, 0, 0x13);
  }

  [StructLayout(LayoutKind.Sequential)] struct LASTINPUT { public uint size; public uint time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUT i);
  // Milliseconds since the user last touched the mouse or the keyboard.
  public static int Idle() { var i = new LASTINPUT { size = 8 }; return GetLastInputInfo(ref i) ? unchecked(Environment.TickCount - (int)i.time) : 0; }

  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int what);
  // The main mouse button is down, or was since the last question: a short click falls between two questions. 23 = left and right are swapped.
  public static bool Clicked() { return (GetAsyncKeyState(GetSystemMetrics(23) != 0 ? 2 : 1) & 0x8001) != 0; }
  // The place of this window when it has no title bar: x, y, width, height. A film, a game or slides cover a whole screen that way. The desktop does too, but is none of them.
  public static string Bare(IntPtr h) {
    RECT r; var name = new StringBuilder(64); GetClassName(h, name, 64);
    if (h == IntPtr.Zero || name.ToString() == "Progman" || name.ToString() == "WorkerW" || (GetWindowLong(h, -16) & 0xC00000) == 0xC00000 || !GetWindowRect(h, out r)) return "";
    return r.L + " " + r.T + " " + (r.R - r.L) + " " + (r.B - r.T);
  }
  // The control under a point of the screen: x, y, width, height.
  public static string At(int x, int y) { var r = AutomationElement.FromPoint(new System.Windows.Point(x, y)).Current.BoundingRectangle; return r.IsEmpty ? "" : (int)r.X + " " + (int)r.Y + " " + (int)r.Width + " " + (int)r.Height; }
  public static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
  static int pressed = -100000;
  // A window that comes forward within a moment of a key or a mouse button is the doing of the user. That one is left alone.
  public static bool Theirs() {
    bool now = false; for (int vk = 1; vk < 255; vk++) if ((GetAsyncKeyState(vk) & 0x8001) != 0) now = true;
    if (now && Idle() < 1500) pressed = Environment.TickCount;
    return unchecked(Environment.TickCount - pressed) < 1500;
  }
  // Alt+Tab, Win+Tab and drags are in progress while the key or button is down.
  static void LetSwitch() { for (int i = 0; i < 100 && (Down(0x12) || Down(0x5B) || Down(0x5C) || Down(1)); i++) Nap(30); }

  // Should the app jump forward, the front goes straight back to the window the user was in. Unless the user switched.
  static string Quietly(IntPtr target, Func<string> act) {
    LetSwitch(); Theirs();
    var user = GetForegroundWindow();
    // Two windows of one browser share a single "active" mark. Take it in a gap of the user's typing, and give it back at once.
    bool shared = user != IntPtr.Zero && user != target && PidOf(user) == PidOf(target) && IsEngine(user);
    if (shared && !HandsOff(400, 4000)) return "busy";
    if (Astray(target)) return "changed";
    string r = act();
    if (shared) { Nap(120); Pretend(user); }
    if (user == IntPtr.Zero || user == target) { Nap(150); return r; }
    for (int i = 0; i < 6; i++) {
      Nap(50);
      if (Theirs()) break;
      var now = GetForegroundWindow();
      if (now != user && PidOf(now) == PidOf(target)) { FocusHandle(user.ToInt64()); Under(target, user); }
    }
    return r;
  }

  // The user has touched nothing, the mouse included, for ms. Waits for that at most max ms.
  static bool HandsOff(int ms, int max) {
    for (int t = 0; Idle() < ms; t += 50) { if (t >= max) return false; Nap(50); }
    return true;
  }

  // A browser lists what is on a page only after it had the focus once. It gets it for a moment, see-through, while the user does nothing at all.
  static readonly Dictionary<IntPtr, int> woken = new Dictionary<IntPtr, int>();
  static bool Wake(IntPtr h) {
    int tries; woken.TryGetValue(h, out tries);
    if (tries >= 4 || Engine(h) == IntPtr.Zero || !HandsOff(2500, 0)) return false;
    woken[h] = tries + 1; // the first time often does not take
    var user = GetForegroundWindow();
    SeeThrough(h, 0, () => { FocusHandle(h.ToInt64()); Nap(150); if (user != IntPtr.Zero && !Theirs()) FocusHandle(user.ToInt64()); return 0; }, true);
    return true;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SetProp(IntPtr h, string name, IntPtr v);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetProp(IntPtr h, string name);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr RemoveProp(IntPtr h, string name);
  const string MARK = "StickSeeThrough"; // on the window itself, with its old style: whoever finds it can undo it
  static readonly object gate = new object();
  static void Solid(IntPtr h) {
    lock (gate) {
      long mark = GetProp(h, MARK).ToInt64(); if (mark == 0) return; int was = unchecked((int)mark);
      if ((was & 8) == 0) SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x13); if (h != GetForegroundWindow()) Under(h, GetForegroundWindow());
      SetLayeredWindowAttributes(h, 0, 255, 2); SetWindowLong(h, -20, was); RemoveProp(h, MARK);
    }
  }
  // A helper that was killed half way leaves a window invisible and on top of everything. The next one puts it right.
  public static void Heal() { EnumWindows((h, _) => { Solid(h); return true; }, IntPtr.Zero); }

  // A covered browser window stops updating its page. On top but fully see-through, it wakes up and the user sees nothing.
  static T SeeThrough<T>(IntPtr h, int ms, Func<T> act, bool front = false) {
    int ex = GetWindowLong(h, -20);
    LetSwitch();
    if (h == GetForegroundWindow() || (ex & 0x80000) != 0 || Engine(h) == IntPtr.Zero || PageOf(h) != IntPtr.Zero) return act();
    SetProp(h, MARK, new IntPtr((1L << 32) | (uint)ex)); // the extra bit: never zero
    SetWindowLong(h, -20, ex | 0x80000 | 0x20); SetLayeredWindowAttributes(h, 0, 0, 2);
    bool over = false;
    // Reading a big page takes a while. When the user switches to this window meanwhile, they must see it at once.
    var watch = System.Threading.Tasks.Task.Run(() => { while (!over) { if (GetForegroundWindow() == h && (!front || Theirs())) { Solid(h); return; } Nap(15); } });
    try { SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13); Nap(ms); return act(); }
    finally { over = true; watch.Wait(200); Solid(h); }
  }

  public static string Look(long hwnd, int max, int maxText, int ms) {
    var h = new IntPtr(hwnd);
    string s = SeeThrough(h, ms, () => Snapshot(hwnd, max, maxText));
    while (h != GetForegroundWindow() && s.IndexOf(((char)9) + "Document" + ((char)9)) < 0 && Wake(h)) s = SeeThrough(h, 300, () => Snapshot(hwnd, max, maxText));
    return s;
  }

  // All text of the page or document, not only the part on the screen.
  public static string Read(long hwnd, int max) {
    var h = new IntPtr(hwnd);
    return SeeThrough(h, 200, () => {
      string best = "";
      foreach (AutomationElement d in Root(hwnd).FindAll(TreeScope.Descendants, new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit)))) {
        try { object p; if (d.Current.IsPassword || !d.TryGetCurrentPattern(TextPattern.Pattern, out p)) continue; string t = ((TextPattern)p).DocumentRange.GetText(max); if (t.Length > best.Length) best = t; } catch {}
      }
      return Convert.ToBase64String(Encoding.UTF8.GetBytes(best), Base64FormattingOptions.InsertLineBreaks);
    });
  }


  // Put a window behind the one the user is in. A minimised one is opened there too. "min" = it was minimised.
  public static string Behind(long hwnd, long user) {
    var h = new IntPtr(hwnd); var u = new IntPtr(user); bool min = IsIconic(h);
    if (min) ShowWindow(h, 4);
    if (user != 0 && user != hwnd) { LetSwitch(); if (GetForegroundWindow() == h) { if (Theirs()) return "theirs"; FocusHandle(user); } Under(h, u); } // the user may have moved on to a third window: leave that
    return min ? "min" : "ok";
  }
  public static void Rest(long hwnd, bool min) { var h = new IntPtr(hwnd); var e = Engine(h); if (e != IntPtr.Zero && h != GetForegroundWindow()) { PostMessage(e, 6, IntPtr.Zero, IntPtr.Zero); PostMessage(e, 8, IntPtr.Zero, IntPtr.Zero); } if (min && h != GetForegroundWindow()) ShowWindow(h, 7); lastField = null; }

  // An engine takes keys only while it believes it is the active window. Telling it so moves nothing on the screen.
  static void Pretend(IntPtr w) { PostMessage(w, 6, new IntPtr(1), IntPtr.Zero); PostMessage(w, 7, IntPtr.Zero, IntPtr.Zero); }

  [DllImport("user32.dll")] static extern bool PhysicalToLogicalPointForPerMonitorDPI(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  // An old app on a scaled screen counts in its own, bigger pixels. A click sent in ours lands on the row above or below.
  static POINT Inside(IntPtr w, int x, int y) {
    var p = new POINT { X = x, Y = y }; IntPtr was = IntPtr.Zero;
    try { PhysicalToLogicalPointForPerMonitorDPI(w, ref p); was = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(w)); } catch {}
    ScreenToClient(w, ref p);
    if (was != IntPtr.Zero) SetThreadDpiAwarenessContext(was);
    return p;
  }

  static IntPtr Pt(int x, int y) { return new IntPtr((y << 16) | (x & 0xffff)); }
  static void PostClick(IntPtr w, int x, int y, string btn, bool engine = true) {
    // Two clicks close together in time and place count as a double click.
    if (clickAt == w && Math.Abs(clickPt.X - x) < 10 && Math.Abs(clickPt.Y - y) < 10) Nap(Math.Max(0, 650 - (Environment.TickCount - clickTime)));
    var p = Inside(w, x, y); var at = Pt(p.X, p.Y);
    uint down = btn == "right" ? 0x204u : 0x201u; var held = new IntPtr(btn == "right" ? 2 : 1);
    if (engine) Pretend(w);
    PostMessage(w, 0x200, IntPtr.Zero, at); PostMessage(w, down, held, at); PostMessage(w, down + 1, IntPtr.Zero, at);
    if (btn == "double") { PostMessage(w, 0x203, held, at); PostMessage(w, 0x202, IntPtr.Zero, at); }
    clickAt = w; clickPt = new POINT { X = x, Y = y }; clickTime = Environment.TickCount;
  }
  static void PostChars(IntPtr w, string s) { foreach (char ch in s) PostMessage(w, 0x102, new IntPtr(ch), new IntPtr(1)); }
  // The app reads Ctrl and Shift from its own key state, so that is set for the moment of the press.
  static void PostKey(IntPtr w, ushort[] mods, int vk) {
    uint pid; uint t = GetWindowThreadProcessId(w, out pid); uint me = GetCurrentThreadId();
    bool joined = mods.Length > 0 && !IsHungAppWindow(w) && AttachThreadInput(me, t, true); var old = new byte[256];
    if (joined) { GetKeyboardState(old); var k = (byte[])old.Clone(); foreach (var m in mods) { k[m] = 0x80; k[m == 0x11 ? 0xA2 : 0xA0] = 0x80; } SetKeyboardState(k); }
    try { PostMessage(w, 0x100, new IntPtr(vk), new IntPtr(1)); if (joined) Nap(60); PostMessage(w, 0x101, new IntPtr(vk), new IntPtr(unchecked((int)0xC0000001))); if (joined) Nap(40); }
    finally { if (joined) { foreach (var m in mods) { byte now = (byte)(Down(m) ? 0x80 : 0); old[m] = now; old[m == 0x11 ? 0xA2 : 0xA0] = now; } SetKeyboardState(old); AttachThreadInput(me, t, false); } }
  }

  static string ValueOf(AutomationElement el) { try { object p; if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return ((ValuePattern)p).Current.Value ?? ""; } catch {} return null; }

  // It must still be the thing the brain chose. Empty = fine.
  static string Check(int id, string name, out AutomationElement el, out System.Windows.Rect r, out string type) {
    el = null; r = System.Windows.Rect.Empty; type = "";
    if (id < 1 || id > els.Count) return "gone";
    el = els[id - 1]; string now;
    try { r = el.Current.BoundingRectangle; now = Clean(el.Current.Name); if (now.Length == 0) now = Clean(el.Current.HelpText); type = TypeOf(el.Current.ControlType); if (type == "Pane") { now = Face(el) ?? now; type = "Button"; } } catch { return "gone"; }
    if (now.Length > 200) now = now.Substring(0, 200);
    if (now != name) return "changed";
    try { if (!el.Current.IsEnabled) return "disabled"; } catch { return "gone"; }
    return r.IsEmpty || r.Width < 1 ? "gone" : "";
  }

  static bool Pattern(AutomationElement el, string type) {
    object p; Action go = null;
    bool picks = type == "RadioButton" || type == "TabItem" || type == "TreeItem";
    if (type == "CheckBox" && el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var t = (TogglePattern)p; go = () => t.Toggle(); }
    else if (picks && el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { var s = (SelectionItemPattern)p; go = () => s.Select(); }
    else if (el.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { var i = (InvokePattern)p; go = () => i.Invoke(); }
    else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { var s = (SelectionItemPattern)p; go = () => s.Select(); }
    else if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) { var e = (ExpandCollapsePattern)p; go = () => { if (e.Current.ExpandCollapseState == ExpandCollapseState.Expanded) e.Collapse(); else e.Expand(); }; }
    else if (el.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { var t = (TogglePattern)p; go = () => t.Toggle(); }
    if (go == null) return false;
    // A button that opens a dialog only returns when the dialog closes, so do not wait for it.
    try { System.Threading.Tasks.Task.Run(go).Wait(2000); return true; } catch { return false; }
  }

  // All of these answer "ok", why not, or "front": only possible with the window in front.
  public static string BgPress(long hwnd, int id, string name, string btn) {
    AutomationElement el; System.Windows.Rect r; string type; string bad = Check(id, name, out el, out r, out type);
    if (bad.Length > 0) return bad;
    var top = new IntPtr(hwnd); int x = (int)(r.X + r.Width / 2); int y = (int)(r.Y + r.Height / 2);
    bool field = type == "Edit" || type == "ComboBox" || type == "Document";
    return Quietly(top, () => {
      var eng = Engine(top, x, y);
      lastField = field ? el : null;
      if (type == "Document") return "ok"; // the middle of a page could be any link
      if (eng != IntPtr.Zero) { PostClick(eng, x, y, btn); return "ok"; }
      var own = Classic(top, el, type, x, y);
      if (own != IntPtr.Zero) {
        // Windows can be wrong about where a row is. So: is the right one chosen now? The wrong row is the wrong person.
        object sp; var row = btn == "left" && type != "RadioButton" && el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out sp) ? (SelectionItemPattern)sp : null;
        PostClick(own, x, y, btn, false);
        if (row == null) return "ok";
        try {
          // Only choosing it is not enough: many apps open a chat at the click. So click again, corrected by how far it was off.
          for (int again = 0; ; again++) {
            for (int i = 0; i < 6; i++) { Nap(40); if (row.Current.IsSelected) return "ok"; }
            if (again == 3) return "missed";
            object lp; var list = row.Current.SelectionContainer;
            if (list == null || !list.TryGetCurrentPattern(SelectionPattern.Pattern, out lp)) return "missed";
            var got = ((SelectionPattern)lp).Current.GetSelection(); if (got.Length != 1) return "missed";
            var a = el.Current.BoundingRectangle; var b = got[0].Current.BoundingRectangle;
            x += (int)(a.X - b.X); y += (int)Math.Round(a.Y - b.Y);
            PostClick(own, x, y, btn, false);
          }
        } catch { return "ok"; } // the list went away: the click worked
      }
      if (btn != "left") return "front";
      return type == "Edit" || Pattern(el, type) ? "ok" : "front";
    });
  }

  // Letters typed into a drop-down jump from entry to entry. So the entry is chosen by its name. "" = not that kind of box.
  static string Choose(AutomationElement box, string text) {
    object p; if (!box.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return "";
    var open = (ExpandCollapsePattern)p; string want = text.Trim();
    // Windows often answers the opening only after two seconds, but the entries are there at once.
    try { System.Threading.Tasks.Task.Run(() => open.Expand()).Wait(200); } catch {}
    AutomationElement hit = null;
    for (int n = 0; n < 8 && hit == null; n++, Nap(60)) foreach (AutomationElement i in box.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem)))
      if (string.Equals(Clean(i.Current.Name), want, StringComparison.OrdinalIgnoreCase)) { hit = i; break; }
    bool did = false;
    if (hit != null && hit.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) try { ((SelectionItemPattern)p).Select(); did = true; } catch {}
    try { System.Threading.Tasks.Task.Run(() => open.Collapse()).Wait(200); } catch {}
    if (!did) return "nochoice";
    Nap(60); string now = ValueOf(box);
    return now == null || string.Equals(now.Trim(), want, StringComparison.OrdinalIgnoreCase) ? "ok" : "nochoice";
  }

  public static string BgType(long hwnd, int id, string name, string text, bool clear) {
    AutomationElement el = lastField; System.Windows.Rect r; string type;
    if (id > 0) { string bad = Check(id, name, out el, out r, out type); if (bad.Length > 0) return bad; }
    if (el == null) return "front";
    try { if (el.Current.IsPassword) return "password"; if (el.Current.ClassName.StartsWith("Omnibox")) return "address"; r = el.Current.BoundingRectangle; } catch { return "gone"; }
    var top = new IntPtr(hwnd); int x = (int)(r.X + r.Width / 2); int y = (int)(r.Y + r.Height / 2);
    string old = ValueOf(el); var none = new ushort[0];
    string did = Quietly(top, () => {
      var eng = Engine(top, x, y); int own = 0; try { own = el.Current.NativeWindowHandle; } catch {}
      if (eng != IntPtr.Zero) {
        if (lastField == null || !Automation.Compare(lastField, el)) { PostClick(eng, x, y, "left"); Nap(150); } else { Pretend(eng); Nap(60); }
        if (clear) PostKey(eng, new ushort[] { 0x11 }, 0x41); else if (!string.IsNullOrEmpty(old)) PostKey(eng, new ushort[] { 0x11 }, 0x23);
        var rows = text.Replace("\\r", "").Split('\\n');
        for (int i = 0; i < rows.Length; i++) { if (i > 0) PostKey(eng, new ushort[] { 0x10 }, 0x0D); PostChars(eng, rows[i]); }
      } else {
        object p; bool set = false;
        if (TypeOf(el.Current.ControlType) == "ComboBox") {
          string chose = Choose(el, text);
          bool fixedList = !el.TryGetCurrentPattern(ValuePattern.Pattern, out p) || ((ValuePattern)p).Current.IsReadOnly || el.FindFirst(TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit)) == null;
          if (chose == "ok" || (chose == "nochoice" && fixedList)) return chose;
        }
        if (el.TryGetCurrentPattern(ValuePattern.Pattern, out p) && !((ValuePattern)p).Current.IsReadOnly) {
          string all = (clear || string.IsNullOrEmpty(old) ? "" : old) + text;
          try { ((ValuePattern)p).SetValue(all.Replace("\\r", "").Replace("\\n", "\\r\\n")); set = true; } catch {}
        }
        if (!set) { if (own == 0 || clear) return "front"; PostChars(new IntPtr(own), text.Replace("\\r", "").Replace("\\n", "\\r")); }
      }
      lastField = el;
      return "ok";
    });
    if (did != "ok" || text.Trim().Length == 0 || old == null) return did;
    return SeeThrough(top, 0, () => {
      for (int i = 0; i < 12; i++) { string now = ValueOf(el); if (now != old || (clear && now == text)) return "ok"; Nap(60); }
      // Nothing arrived, as far as Windows can tell. A browser page can be late to report it, and typing it again would double it.
      return Engine(top, x, y) != IntPtr.Zero ? "ok" : "front";
    });
  }

  public static string BgKeys(long hwnd, ushort[] mods, int vk) {
    foreach (var m in mods) if (m != 0x11 && m != 0x10) return "front";
    var top = new IntPtr(hwnd); IntPtr eng = Engine(top); int own = 0;
    if (lastField != null) try { var r = lastField.Current.BoundingRectangle; eng = Engine(top, (int)(r.X + r.Width / 2), (int)(r.Y + r.Height / 2)); own = lastField.Current.NativeWindowHandle; } catch {}
    if (eng == IntPtr.Zero && own == 0) return "front";
    return Quietly(top, () => { if (eng != IntPtr.Zero) { Pretend(eng); Nap(60); } PostKey(eng != IntPtr.Zero ? eng : new IntPtr(own), mods, vk); return "ok"; });
  }

  public static string BgScroll(long hwnd, int delta) {
    var top = new IntPtr(hwnd); RECT r; GetWindowRect(top, out r); int x = r.L + (r.R - r.L) * 6 / 10; int y = r.T + (r.B - r.T) * 6 / 10;
    var eng = Engine(top, x, y);
    if (eng != IntPtr.Zero) return SeeThrough(top, 150, () => { for (int i = 0; i < 5; i++) { PostMessage(eng, 0x20A, new IntPtr((delta / 5) << 16), Pt(x, y)); Nap(40); } Nap(250); return "ok"; });
    var box = AutomationElement.FromHandle(top).FindFirst(TreeScope.Descendants, new PropertyCondition(ScrollPattern.VerticallyScrollableProperty, true));
    if (box == null) return "front";
    ((ScrollPattern)box.GetCurrentPattern(ScrollPattern.Pattern)).ScrollVertical(delta < 0 ? ScrollAmount.LargeIncrement : ScrollAmount.LargeDecrement);
    return "ok";
  }

  public static string BgClickAt(long hwnd, int x, int y) {
    var top = new IntPtr(hwnd); var eng = Engine(top, x, y); if (eng == IntPtr.Zero) return "front";
    lastField = null; return Quietly(top, () => { PostClick(eng, x, y, "left"); return "ok"; });
  }

  // ---------- browser tabs ----------

  static readonly Dictionary<string, AutomationElement> tabEls = new Dictionary<string, AutomationElement>();
  // The tabs and the address bar belong to the browser itself. The page is left out: it can draw tabs and text boxes of its own.
  static void Frame(AutomationElement at, int depth, List<AutomationElement> tabs, ref AutomationElement bar) {
    if (depth > 16) return;
    foreach (AutomationElement el in at.FindAll(TreeScope.Children, Condition.TrueCondition)) {
      var type = el.Cached.ControlType;
      if (type == ControlType.Document) continue;
      if (type == ControlType.TabItem) { tabs.Add(el); continue; }
      if (bar == null && (el.Cached.ClassName.StartsWith("Omnibox") || el.Cached.AutomationId == "urlbar-input") && (type == ControlType.Edit || type == ControlType.ComboBox)) { bar = el; continue; }
      Frame(el, depth + 1, tabs, ref bar);
    }
  }
  static List<AutomationElement> Frame(long hwnd, out AutomationElement bar) {
    var tabs = new List<AutomationElement>(); bar = null;
    var cr = new CacheRequest(); cr.Add(AutomationElement.ControlTypeProperty); cr.Add(AutomationElement.ClassNameProperty); cr.Add(AutomationElement.AutomationIdProperty); cr.Add(AutomationElement.NameProperty);
    using (cr.Activate()) Frame(AutomationElement.FromHandle(new IntPtr(hwnd)), 0, tabs, ref bar);
    return tabs;
  }
  static bool IsOn(AutomationElement tab) { try { object p; return tab.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p) && ((SelectionItemPattern)p).Current.IsSelected; } catch { return false; } }

  // One line for each tab: window, is it the one you see, id, title. A window without tabs (a website installed as an app) has no id.
  public static string Tabs(long[] windows) {
    var rows = new List<string>(); tabEls.Clear();
    foreach (long hwnd in windows) {
      var tabs = new List<AutomationElement>(); AutomationElement bar;
      // A window that is just being opened shows no tabs for a moment.
      for (int i = 0; i < 3 && tabs.Count == 0; i++) { if (i > 0) Nap(150); try { tabs = Frame(hwnd, out bar); } catch {} }
      foreach (var t in tabs) {
        string id = string.Join(".", Array.ConvertAll(t.GetRuntimeId(), n => n.ToString())); tabEls[id] = t;
        rows.Add(hwnd + "\\t" + (IsOn(t) ? "1" : "0") + "\\t" + id + "\\t" + Clean(t.Cached.Name));
      }
      if (tabs.Count == 0) { var sb = new StringBuilder(300); GetWindowText(new IntPtr(hwnd), sb, sb.Capacity); rows.Add(hwnd + "\\t1\\t\\t" + Clean(sb.ToString())); }
    }
    return string.Join("\\n", rows);
  }
  // The tab he works in. The user can switch at any moment, so this is asked again right before every press.
  static string hisTab = ""; static IntPtr hisWindow;
  public static bool Keep(long hwnd, string id) { hisWindow = new IntPtr(hwnd); hisTab = id; return OnTab(id); }
  static bool Astray(IntPtr w) { return hisTab.Length > 0 && w == hisWindow && !OnTab(hisTab); }
  public static bool OnTab(string id) { AutomationElement t; return tabEls.TryGetValue(id, out t) && IsOn(t); }
  // Show this tab in its window. The window itself stays where it is.
  public static bool PickTab(string id) {
    AutomationElement t; object p;
    if (!tabEls.TryGetValue(id, out t)) return false;
    try { if (!t.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) return false; ((SelectionItemPattern)p).Select(); } catch { return false; }
    for (int i = 0; i < 20; i++) { if (IsOn(t)) return true; Nap(50); }
    return false;
  }
  // What the address bar says. Empty = it cannot be read.
  public static string Address(long hwnd) { AutomationElement bar; Frame(hwnd, out bar); return bar == null ? "" : Clean(ValueOf(bar)); }
  // Send the tab that is showing to another address. Only for addresses that our own code made.
  public static bool Steer(long hwnd, string url) {
    AutomationElement bar; object p; Frame(hwnd, out bar);
    if (bar == null || !bar.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return false;
    bar.SetFocus(); ((ValuePattern)p).SetValue(url); Nap(100);
    var h = new IntPtr(hwnd); Pretend(h); Nap(60); PostKey(h, new ushort[0], 0x0D);
    return true;
  }

  // The last resort: wait until the user does nothing, not even moving the mouse, take the front for a moment, and put everything back.
  static string Borrow(long hwnd, Func<string> act) {
    if (!HandsOff(1500, 10000)) return "busy";
    var user = GetForegroundWindow(); POINT c; GetCursorPos(out c);
    if (!FocusHandle(hwnd)) return "nofocus";
    try { return Astray(new IntPtr(hwnd)) ? "changed" : act(); }
    finally { Nap(150); SetCursorPos(c.X, c.Y); if (user != IntPtr.Zero && user != new IntPtr(hwnd)) { FocusHandle(user.ToInt64()); Under(new IntPtr(hwnd), user); } }
  }
  public static string HardPress(long hwnd, int id, string name, string btn) { return Borrow(hwnd, () => PressEl(hwnd, id, name, btn)); }
  public static string HardClickAt(long hwnd, int x, int y) { return Borrow(hwnd, () => { Click(x, y, "left"); return "ok"; }); }
  public static string HardKeys(long hwnd, ushort[] mods, ushort key) { return Borrow(hwnd, () => { Keys(mods, key); return "ok"; }); }
  public static string HardScroll(long hwnd, int delta) { return Borrow(hwnd, () => { ScrollAt(hwnd, delta); return "ok"; }); }
  public static string HardType(long hwnd, int id, string name, string text, bool clear) {
    return Borrow(hwnd, () => {
      if (id > 0) { string did = PressEl(hwnd, id, name, "left"); if (did != "ok") return did; Nap(120); }
      // The click can land in a password box, so ask Windows what is focused now.
      try { if (AutomationElement.FocusedElement.Current.IsPassword) return "password"; } catch {}
      if (clear) Keys(new ushort[] { 0x11 }, 0x41);
      var rows = text.Replace("\\r", "").Split('\\n');
      for (int i = 0; i < rows.Length; i++) {
        if (i > 0) Keys(new ushort[] { 0x10 }, 0x0D);
        for (int at = 0; at < rows[i].Length; at += 400) { if (GetForegroundWindow() != new IntPtr(hwnd)) return "nofocus"; TypeText(rows[i].Substring(at, Math.Min(400, rows[i].Length - at)), false); Nap(30); }
      }
      return "ok";
    });
  }

  // A picture of one window, also when it is covered. "x,y,width,height" on the first line, then a JPEG.
  public static string Picture(long hwnd, int maxWidth) {
    var h = new IntPtr(hwnd); RECT r; GetWindowRect(h, out r); int w = Math.Max(1, r.R - r.L); int ht = Math.Max(1, r.B - r.T);
    SeeThrough(h, 350, () => 0);
    using (var full = new System.Drawing.Bitmap(w, ht)) {
      using (var g = System.Drawing.Graphics.FromImage(full)) { var dc = g.GetHdc(); PrintWindow(h, dc, 2); g.ReleaseHdc(dc); }
      double k = Math.Min(1.0, (double)maxWidth / w);
      using (var small = new System.Drawing.Bitmap(full, new System.Drawing.Size((int)(w * k), (int)(ht * k)))) using (var ms = new System.IO.MemoryStream()) {
        small.Save(ms, System.Drawing.Imaging.ImageFormat.Jpeg);
        return r.L + "," + r.T + "," + w + "," + ht + "\\n" + Convert.ToBase64String(ms.ToArray(), Base64FormattingOptions.InsertLineBreaks);
      }
    }
  }
}
"@
[CouchWin32]::InitDpi()
[CouchWin32]::Heal()
while ($line = [Console]::In.ReadLine()) {
  if ($line -eq "__EXIT__") { break }
  try {
    $cmd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))
    $res = Invoke-Expression $cmd | Out-String -Width 4000
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($res.Trim()))
    [Console]::Out.WriteLine("__OK__:" + $b64)
  } catch {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.Exception.Message))
    [Console]::Out.WriteLine("__ERR__:" + $b64)
  }
  [Console]::Out.Flush()
}
`;

let psProc: ChildProcessWithoutNullStreams | null = null;
let psBuf = '';
let psPending: { res: (v: string) => void; rej: (e: Error) => void; timer: NodeJS.Timeout } | null = null;
let psQueue: Promise<unknown> = Promise.resolve();

function killPs() {
  if (psProc) {
    try { psProc.kill(); } catch {}
    psProc = null;
  }
  psBuf = '';
}
// Not killed: it may hold a window see-through for a moment. It puts that back, then ends by itself.
app?.on?.('before-quit', () => psProc?.stdin.end());

let psWarm = false; // it answered once: from then on it is quick
function ensurePs(): ChildProcessWithoutNullStreams {
  if (psProc && !psProc.killed && psProc.exitCode === null) return psProc;
  psBuf = '';
  psWarm = false;
  // The script goes in as the first line of stdin: a Windows command line stops at 32k characters.
  const boot = 'Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))';
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', boot], { windowsHide: true });
  p.stdin.on('error', () => undefined); // the worker died: its exit handler reports it
  p.stdin.write(`${Buffer.from(WIN32_HEAD, 'utf8').toString('base64')}\n`);
  p.stdout.setEncoding('utf8').on('data', (d: string) => {
    if (psProc !== p) return; // a killed one has nothing to say to the request of the next one
    psBuf += d;
    let nl: number;
    while ((nl = psBuf.indexOf('\n')) >= 0) {
      const line = psBuf.slice(0, nl).trim();
      psBuf = psBuf.slice(nl + 1);
      psWarm = true;
      if (!psPending) continue;
      if (line.startsWith('__OK__:')) {
        const cur = psPending; psPending = null; clearTimeout(cur.timer);
        cur.res(Buffer.from(line.slice(7), 'base64').toString('utf8'));
      } else if (line.startsWith('__ERR__:')) {
        const cur = psPending; psPending = null; clearTimeout(cur.timer);
        cur.rej(new Error(Buffer.from(line.slice(8), 'base64').toString('utf8')));
      }
    }
  });
  const gone = () => {
    if (psProc !== p) return;
    if (psPending) {
      const cur = psPending; psPending = null; clearTimeout(cur.timer);
      cur.rej(new Error('ps-worker-exited'));
    }
    psProc = null;
  };
  p.on('exit', gone);
  p.on('error', gone); // Windows did not let it start: without this the whole app falls over
  psProc = p;
  return p;
}

/** Run a PowerShell snippet against the persistent Win32 worker (< 15 ms after warm-up). */
export const runPs = (script: string, timeout = 8000, signal?: AbortSignal): Promise<string> => {
  const job = psQueue.then(
    () =>
      new Promise<string>((res, rej) => {
        if (signal?.aborted) return rej(new Error('ps-cut'));
        const p = ensurePs();
        const end = (why: string) => {
          if (psPending !== mine) return;
          psPending = null; clearTimeout(timer); killPs(); ensurePs(); rej(new Error(why)); // the new one starts with Heal()
        };
        const timer = setTimeout(() => end('ps-timeout'), psWarm ? timeout : Math.max(timeout, 45_000)); // the first answer waits for its start, and beside a game that took 20 seconds
        // Stop, while it waits for a quiet moment to press something: it must not press any more.
        const cut = () => end('ps-cut');
        signal?.addEventListener('abort', cut, { once: true });
        const mine = { res: (v: string) => (signal?.removeEventListener('abort', cut), res(v)), rej: (e: Error) => (signal?.removeEventListener('abort', cut), rej(e)), timer };
        psPending = mine;
        p.stdin.write(`${Buffer.from(script, 'utf8').toString('base64')}\n`);
      }),
  );
  psQueue = job.catch(() => undefined);
  return job;
};

/** Text for a PowerShell command. Always this, never quotes: PowerShell also ends a string at a curly quote. */
/** Is this key down right now? */
export const keyDown = async (vk: number) => (await runPs(`[CouchWin32]::Down(${vk})`)) === 'True';

export const b64 = (s: string) => `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(s, 'utf8').toString('base64')}'))`;
export const lines = (s: string) => s.split(/\r?\n/).filter(Boolean).map((l) => l.replace(/\r$/, '').split('\t'));

/** hidden = private window or banking page. He may close it or put it away, but nothing in it goes to the brain. */
export type Win = { hwnd: number; app: string; min: boolean; title: string; hidden?: 'private' | 'bank' };
const COVER = { private: 'a private window', bank: 'a banking page' };
/** Open windows front to back, without his own: after typing to him, his dialogue is the one in front. */
export async function stack(): Promise<Win[]> {
  return lines(await runPs(`[CouchWin32]::Stack(${process.pid})`)).map(([h, app = '', min, inner = '', ...t]) => {
    const title = t.join(' ');
    // A browser that does not tell which kind of window it is: private, to be safe.
    const hidden = BROWSER.test(app) && (inner === '?' || isPrivateName(inner) || isPrivateName(title)) ? 'private' : BROWSER.test(app) && isMoneyPage(title) ? 'bank' : undefined;
    return { hwnd: Number(h), app, min: min === '1', title: hidden ? COVER[hidden] : title, hidden };
  });
}
export const front = (rows: Win[]) => rows.find((r) => !r.min);

export const BROWSER = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc)$/i;
/** id is empty for a website that is installed as an app: a window without tabs. on = the tab you see in that window. */
export type Tab = { hwnd: number; on: boolean; id: string; title: string; woken?: boolean }; // woken = its window was minimised
/** Every tab of these windows, or of all browser windows. Titles only: Windows does not tell the address of a tab that is not showing. */
export async function tabs(windows?: number[]): Promise<Tab[]> {
  const from = windows ?? (await stack()).filter((w) => BROWSER.test(w.app) && w.hidden !== 'private').map((w) => w.hwnd);
  if (!from.length) return [];
  return lines(await runPs(`[CouchWin32]::Tabs([long[]]@(${from.join(',')}))`, 15_000)).map(([h, on, id = '', ...t]) => ({ hwnd: Number(h), on: on === '1', id, title: t.join(' ') }));
}
const tabCall = async (method: 'OnTab' | 'PickTab', id: string) => /^[\d.-]+$/.test(id) && (await runPs(`[CouchWin32]::${method}('${id}')`)) === 'True';
export const onTab = (id: string) => tabCall('OnTab', id);
export const pickTab = (id: string) => tabCall('PickTab', id);
/** Boxes of the screen that must not be in a picture for the brain, in real pixels: private windows, banking pages, password managers, and secret numbers in the rest. */
export async function secretBoxes(only?: number): Promise<Box[]> {
  const wins = new Map((await stack()).map((w) => [w.hwnd, w]));
  const places = lines(await runPs(`[CouchWin32]::Places(${process.pid})`)).map(([h, x, y, width, height, solid]) => ({ hwnd: Number(h), solid: solid === '1', box: { x: Number(x), y: Number(y), width: Number(width), height: Number(height) } }));
  const out: Box[] = [];
  const above: Box[] = [];
  let read = 0;
  for (const p of places) {
    const w = wins.get(p.hwnd);
    let open = [p.box];
    if (!only) for (const a of above) open = open.flatMap((b) => minus(b, a));
    if (p.solid) above.push(p.box);
    if (!w || !open.length || (only && only !== p.hwnd)) continue;
    if (w.hidden || isVault(w.app) || (BROWSER.test(w.app) && isMoneyPage('', await addressOf(w.hwnd).catch(() => 'bank.com')))) {
      out.push(...open);
      continue;
    }
    if (++read > 3) continue; // shortcut: numbers are looked for in the three top windows, each costs time. Raise it when he looks at more
    const text = Buffer.from(await runPs(`[CouchWin32]::Texts(${w.hwnd})`, 6000).catch(() => '!'), 'base64').toString('utf8');
    const finds = secretsIn(text).slice(0, 40);
    // Not readable in time, or something is in there and nobody can say where: all of the window.
    const spots = finds.length ? lines(await runPs(`[CouchWin32]::Spots(${w.hwnd}, @(${finds.map((f) => b64(f.value)).join(', ')}))`, 6000).catch(() => '')) : [];
    if (!text || (finds.length && !spots.length)) out.push(...open);
    out.push(...spots.map(([x, y, width, height]) => ({ x: Number(x) - 3, y: Number(y) - 2, width: Number(width) + 6, height: Number(height) + 4 })));
  }
  return out;
}
export const addressOf = (hwnd: number) => runPs(`[CouchWin32]::Address(${hwnd})`);
export const steer = async (hwnd: number, url: string) => (await runPs(`[CouchWin32]::Steer(${hwnd}, ${b64(url)})`)) === 'True';
/** Edge hides the tabs of a minimised window from us. Open it without bringing it forward, and wait for them. False = it has none. */
export async function unfold(hwnd: number) {
  await runPs(`[void][CouchWin32]::ShowWindow(${hwnd}, 4)`);
  for (let i = 0; i < 8; i++) {
    if ((await tabs([hwnd])).some((t) => t.id)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}
export const fold = (hwnd: number) => runPs(`[void][CouchWin32]::ShowWindow(${hwnd}, 7)`);
export const toFrontOf = async (hwnd: number) => (await runPs(`[CouchWin32]::FocusHandle(${hwnd})`)) === 'True';

/** Keys and the wheel go to the window the user was working in. */
async function toFront(): Promise<Win> {
  const top = front(await stack());
  if (!top) throw new ToolError('There is no open window for that. Please open one first.');
  if ((await runPs(`[CouchWin32]::FocusHandle(${top.hwnd})`)) !== 'True') throw new ToolError("I couldn't bring that window up. Please click it in the taskbar.");
  return top;
}

export const uiTools: Record<string, Tool<any>> = {
  'window.list': {
    async run() {
      const wins = (await stack()).slice(0, 9);
      if (!wins.length) throw new ToolError('No windows are open right now.');
      const items: Item[] = ids(
        wins.map((w) => ({ kind: 'app' as const, title: w.title, detail: w.app, data: { hwnd: w.hwnd, title: w.title } })),
      );
      return { items, say: `${wins.length} open windows.` };
    },
  },
  'ui.scroll': {
    async run(a: { direction: 'up' | 'down'; amount?: number }) {
      const n = Math.min(10, Math.max(1, a.amount ?? 3));
      const top = await toFront();
      await runPs(`[CouchWin32]::ScrollAt(${top.hwnd}, ${(a.direction === 'up' ? 120 : -120) * n})`);
      return { say: `Scrolled ${a.direction}.` };
    },
  },
  'ui.key': {
    async prepare(a: { keys: string }) {
      const { mods, key } = parseKeys(a.keys);
      return {
        action: `Press ${[...mods, key].join('+')}`,
        source: 'Keyboard',
        dest: 'Active window',
        size: '1 shortcut',
        fingerprint: async () => `key:${mods.join('+')}+${key}`,
      };
    },
    async run(a: { keys: string }) {
      const { mods, key } = parseKeys(a.keys);
      const modVks = mods.map((m) => MOD_VK[m]).join(',');
      await toFront();
      await runPs(`[CouchWin32]::Keys([uint16[]]@(${modVks}), ${KEY_VK[key]})`);
      return { say: `Pressed ${a.keys}.` };
    },
  },
};
