// Спільний код: його компілюють і AtollBridge.exe, і запасний bridge.ps1 (через Add-Type), тому лише C# 5.
using System;
using System.Runtime.InteropServices;
public static class MyLandNative {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr pid);
    [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

    public static int CurrentLangId() {
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return 0;
        uint tid = GetWindowThreadProcessId(hwnd, IntPtr.Zero);
        IntPtr hkl = GetKeyboardLayout(tid);
        return (int)((long)hkl & 0xFFFF);
    }

    public static void Key(byte vk) {
        keybd_event(vk, 0, 1, UIntPtr.Zero);      // KEYEVENTF_EXTENDEDKEY
        keybd_event(vk, 0, 3, UIntPtr.Zero);      // EXTENDEDKEY | KEYUP
    }

    [DllImport("user32.dll")] public static extern short GetKeyState(int vk);
    public static bool CapsOn() { return (GetKeyState(0x14) & 1) != 0; }   // VK_CAPITAL
}

// Гучність через Windows Core Audio: системна (endpoint) і окремої програми (аудіосесії)
public static class AtollAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        int EnumAudioEndpoints_();
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    }
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        int RegisterControlChangeNotify_(); int UnregisterControlChangeNotify_(); int GetChannelCount_(); int SetMasterVolumeLevel_();
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
        int GetMasterVolumeLevel_();
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        int SetChannelVolumeLevel_(); int SetChannelVolumeLevelScalar_(); int GetChannelVolumeLevel_(); int GetChannelVolumeLevelScalar_();
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2 {
        int GetAudioSessionControl_(); int GetSimpleAudioVolume_();
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }
    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2 {
        // IAudioSessionControl (9 методів)
        int GetState_(); int GetDisplayName_(); int SetDisplayName_(); int GetIconPath_(); int SetIconPath_();
        int GetGroupingParam_(); int SetGroupingParam_(); int RegisterAudioSessionNotification_(); int UnregisterAudioSessionNotification_();
        // IAudioSessionControl2
        int GetSessionIdentifier_(); int GetSessionInstanceIdentifier_();
        [PreserveSig] int GetProcessId(out uint pid);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume {
        [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    const int CLSCTX_ALL = 23;
    static float Clamp(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

    static IMMDevice Device() {
        IMMDeviceEnumerator en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCo());
        IMMDevice d;
        Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out d));
        return d;
    }
    static IAudioEndpointVolume Endpoint() {
        Guid iid = typeof(IAudioEndpointVolume).GUID; object o;
        Marshal.ThrowExceptionForHR(Device().Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o));
        return (IAudioEndpointVolume)o;
    }

    public static float GetMaster() { try { float v; Endpoint().GetMasterVolumeLevelScalar(out v); return v; } catch { return -1; } }
    public static bool GetMasterMute() { try { bool m; Endpoint().GetMute(out m); return m; } catch { return false; } }
    public static bool SetMaster(float v) {
        try { Guid g = Guid.Empty; var ep = Endpoint(); if (v > 0) ep.SetMute(false, ref g); return ep.SetMasterVolumeLevelScalar(Clamp(v), ref g) == 0; }
        catch { return false; }
    }

    // Сесії програми: збіг імені процесу з ключем програми (spotify, chrome, msedge, telegram…)
    static System.Collections.Generic.List<ISimpleAudioVolume> AppVolumes(string key) {
        var list = new System.Collections.Generic.List<ISimpleAudioVolume>();
        if (string.IsNullOrEmpty(key)) return list;
        try {
            Guid iid = typeof(IAudioSessionManager2).GUID; object o;
            if (Device().Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out o) != 0) return list;
            IAudioSessionEnumerator en;
            if (((IAudioSessionManager2)o).GetSessionEnumerator(out en) != 0) return list;
            int n; en.GetCount(out n);
            for (int i = 0; i < n; i++) {
                IAudioSessionControl2 c;
                if (en.GetSession(i, out c) != 0 || c == null) continue;
                uint pid;
                if (c.GetProcessId(out pid) != 0 || pid == 0) continue;
                string name;
                try { name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch { continue; }
                if (name == key || name.StartsWith(key) || (name.Length >= 4 && key.StartsWith(name))) list.Add((ISimpleAudioVolume)c);
            }
        } catch {}
        return list;
    }
    public static float GetApp(string key) {
        foreach (var v in AppVolumes(key)) { float x; if (v.GetMasterVolume(out x) == 0) return x; }
        return -1;
    }
    public static bool SetApp(string key, float val) {
        bool ok = false;
        foreach (var v in AppVolumes(key)) {
            Guid g = Guid.Empty;
            if (val > 0) v.SetMute(false, ref g);
            if (v.SetMasterVolume(Clamp(val), ref g) == 0) ok = true;
        }
        return ok;
    }
}
