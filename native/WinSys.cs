// Спільний код: його компілюють і AtollBridge.exe, і запасний bridge.ps1 (через Add-Type), тому лише C# 5.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32;
public static class AtollSys {
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] public static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);

    // ── буфер обміну: чи з'явилось нове зображення ──
    public static bool ClipHasImage() { return IsClipboardFormatAvailable(8) || IsClipboardFormatAvailable(17) || IsClipboardFormatAvailable(2); }
    public static bool ClipHasText() { return IsClipboardFormatAvailable(13) || IsClipboardFormatAvailable(1); }   // CF_UNICODETEXT, CF_TEXT

    // ── приватний вміст: менеджери паролів (KeePass, 1Password…) позначають його цими форматами,
    //    щоб програми історії буфера його не зберігали ──
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    static uint[] privFormats;
    public static bool ClipPrivate() {
        if (privFormats == null) privFormats = new uint[] {
            RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing"),
            RegisterClipboardFormat("CanIncludeInClipboardHistory"),
            RegisterClipboardFormat("Clipboard Viewer Ignore") };
        foreach (var f in privFormats) if (f != 0 && IsClipboardFormatAvailable(f)) return true;
        return false;
    }

    // ── хто зараз використовує мікрофон / камеру (журнал доступу Windows) ──
    static Dictionary<string, string> nameCache = new Dictionary<string, string>();
    static string Pretty(string key, bool nonPackaged) {
        string n;
        if (nameCache.TryGetValue(key, out n)) return n;
        if (nonPackaged) {
            string path = key.Replace('#', '\\');
            n = System.IO.Path.GetFileNameWithoutExtension(path);
            try {
                if (System.IO.File.Exists(path)) {
                    var vi = System.Diagnostics.FileVersionInfo.GetVersionInfo(path);
                    if (!string.IsNullOrWhiteSpace(vi.FileDescription)) n = vi.FileDescription.Trim();
                }
            } catch {}
        } else {
            n = key.Split('_')[0];
            int dot = n.LastIndexOf('.');
            if (dot >= 0 && dot < n.Length - 1) n = n.Substring(dot + 1);
        }
        nameCache[key] = n;
        return n;
    }
    static bool InUse(RegistryKey k) {
        try {
            object s = k.GetValue("LastUsedTimeStart"), e = k.GetValue("LastUsedTimeStop");
            return s != null && Convert.ToInt64(s) > 0 && e != null && Convert.ToInt64(e) == 0;
        } catch { return false; }
    }
    public static string[] Users(string cap, string selfName) {
        var res = new List<string>();
        string root = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\" + cap;
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine }) {
            try {
                using (var rk = hive.OpenSubKey(root)) {
                    if (rk == null) continue;
                    foreach (var sub in rk.GetSubKeyNames()) {
                        using (var k = rk.OpenSubKey(sub)) {
                            if (k == null) continue;
                            if (sub == "NonPackaged") {
                                foreach (var np in k.GetSubKeyNames()) {
                                    if (!string.IsNullOrEmpty(selfName) && np.ToLowerInvariant().Contains(selfName)) continue;
                                    using (var kk = k.OpenSubKey(np)) if (kk != null && InUse(kk)) { var p = Pretty(np, true); if (!res.Contains(p)) res.Add(p); }
                                }
                            } else if (InUse(k)) { var p = Pretty(sub, false); if (!res.Contains(p)) res.Add(p); }
                        }
                    }
                }
            } catch {}
        }
        return res.ToArray();
    }

    // ── яскравість вбудованого екрана (ноутбуки); зовнішні монітори Windows так не віддає ──
    static bool brOk = true; static int brLast = -1; static DateTime brAt = DateTime.MinValue;
    public static int Brightness() {
        if (!brOk) return -1;
        if ((DateTime.Now - brAt).TotalMilliseconds < 700) return brLast;
        brAt = DateTime.Now;
        try {
            using (var s = new System.Management.ManagementObjectSearcher(@"root\WMI", "SELECT CurrentBrightness FROM WmiMonitorBrightness")) {
                foreach (System.Management.ManagementObject o in s.Get()) { brLast = Convert.ToInt32(o["CurrentBrightness"]); return brLast; }
            }
            brOk = false;
        } catch { brOk = false; }
        return -1;
    }

    // ── стандартне вікно гучності Windows 10 (у Windows 11 його так сховати не можна) ──
    public static int HideNativeOsd(bool hide) {
        IntPtr host = IntPtr.Zero;
        while ((host = FindWindowEx(IntPtr.Zero, host, "NativeHWNDHost", "")) != IntPtr.Zero) {
            if (FindWindowEx(host, IntPtr.Zero, "DirectUIHWND", "") != IntPtr.Zero) {
                if (hide) { if (IsWindowVisible(host)) ShowWindow(host, 6); }   // SW_MINIMIZE
                else ShowWindow(host, 9);                                     // SW_RESTORE
                return 1;
            }
        }
        return 0;
    }
}
