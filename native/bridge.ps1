# MyLand native bridge (Windows PowerShell 5.1)
# Протокол: одна команда в рядку на stdin -> один рядок JSON на stdout.
# Команди: lang | media | toggle | next | prev | ping | vol | setvol {json} | notifs | nremove <id> | naccess | tgstatus
# Режими: main (мова, музика) і notif (лише сповіщення — окремий процес, щоб не чекати в черзі)
param([string]$Mode = 'main')

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type @"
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
"@

# ---------- WinRT async helper ----------
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

$script:stale = $false
function Await($WinRtTask, $ResultType, $TimeoutMs = 2000) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $null = $netTask.Wait($TimeoutMs)
    if ($netTask.IsCompleted -and -not $netTask.IsFaulted) { return $netTask.Result }
    $script:stale = $true   # медіа-сесія не відповідає — Node перезапустить міст
    return $null
}

$mgr = $null
if ($Mode -ne 'notif') { try {
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
    $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]) 8000
    $script:stale = $false
} catch { $mgr = $null } }

# ---------- Мова розкладки ----------
$script:cultureCache = @{}
function Get-Lang {
    $id = [MyLandNative]::CurrentLangId()
    if ($id -eq 0) { return @{ id = 0; caps = [MyLandNative]::CapsOn() } }
    if (-not $script:cultureCache.ContainsKey($id)) {
        $code = ('{0:X4}' -f $id); $name = $code
        try {
            $ci = [System.Globalization.CultureInfo]::GetCultureInfo($id)
            $code = $ci.TwoLetterISOLanguageName.ToUpper()
            $name = $ci.NativeName
        } catch {}
        $script:cultureCache[$id] = @{ code = $code; name = $name }
    }
    $c = $script:cultureCache[$id]
    return @{ id = $id; code = $c.code; name = $c.name; caps = [MyLandNative]::CapsOn() }
}

# ---------- Медіа ----------
function Get-Session {
    if (-not $mgr) { return $null }
    try { return $mgr.GetCurrentSession() } catch { return $null }
}

# Ключ програми для пошуку її аудіосесії: Spotify.exe → spotify, …!Spotify → spotify, Chrome → chrome
function Get-AppKey($aumid) {
    if (-not $aumid) { return '' }
    $k = [string]$aumid
    if ($k -match '!') { $k = $k.Split('!')[-1] }
    $k = ($k -split '\\')[-1]
    $k = $k -replace '\.exe$', ''
    if ($k -match '^[0-9A-Fa-f]{16}$') { $k = 'firefox' }   # Firefox реєструється хешем
    return $k.ToLower()
}
function Get-Vol($appKey) {
    $app = -1
    if ($appKey) { $app = [AtollAudio]::GetApp($appKey) }
    return @{ app = [math]::Round($app, 3); master = [math]::Round([AtollAudio]::GetMaster(), 3); masterMute = [AtollAudio]::GetMasterMute() }
}
function Set-Vol($json) {
    $o = $null
    try { $o = $json | ConvertFrom-Json } catch {}
    if (-not $o) { return @{ ok = $false } }
    $v = [float]$o.v
    $key = ''
    $s = Get-Session
    if ($s) { try { $key = Get-AppKey $s.SourceAppUserModelId } catch {} }
    if ($o.t -eq 'app' -and $key) {
        if ([AtollAudio]::SetApp($key, $v)) { return @{ ok = $true; target = 'app'; key = $key } }
    }
    $ok = [AtollAudio]::SetMaster($v)
    return @{ ok = $ok; target = 'master'; key = $key }
}

function Get-Cover($props) {
    try { return Read-StreamRef $props.Thumbnail 3000 } catch { return $null }
}

# Зображення з RandomAccessStreamReference -> base64 (обкладинки)
# Основний спосіб — DataReader (рідний для WinRT); запасний — AsStreamForRead.
# Причину невдачі зберігаємо в $script:imgErr, щоб вона потрапила в лог.
$script:imgErr = ''
try { $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] } catch {}
try { $null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime] } catch {}
try { $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] } catch {}
function Read-StreamRef($ref, $timeout) {
    $script:imgErr = ''
    if (-not $ref) { $script:imgErr = 'no thumbnail'; return $null }
    $prevStale = $script:stale   # повільне зображення — не привід перезапускати міст
    $stream = $null
    try {
        $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]) $timeout
    } catch { $script:imgErr = 'open: ' + $_.Exception.Message }
    $script:stale = $prevStale
    if (-not $stream) { if (-not $script:imgErr) { $script:imgErr = 'open: timeout' }; return $null }

    $bytes = $null
    $mime = ''
    try { $mime = [string]$stream.ContentType } catch {}

    # 1) DataReader
    $size = 0; $loaded = $null
    try {
        $size = [uint32]$stream.Size
        if ($size -gt 0 -and $size -lt 3MB) {
            $inStream = $stream.GetInputStreamAt(0)
            $reader = [Windows.Storage.Streams.DataReader]::new($inStream)
            $loaded = Await ($reader.LoadAsync($size)) ([uint32]) $timeout
            $script:stale = $prevStale
            if ($loaded -gt 0) {
                $buf = New-Object byte[] $loaded
                $reader.ReadBytes($buf)
                $bytes = $buf
            }
            try { $reader.Dispose() } catch {}
        }
        if (-not $bytes) { $script:imgErr = "datareader: size=$size loaded=$loaded" }
    } catch { $script:imgErr = 'datareader: ' + $_.Exception.Message }

    # 2) AsStreamForRead через рефлексію: PowerShell сам не може вибрати перевантаження для об'єкта WinRT
    if (-not $bytes) {
        foreach ($m in @(
            @('AsStreamForRead', [Windows.Storage.Streams.IInputStream]),
            @('AsStream', [Windows.Storage.Streams.IRandomAccessStream])
        )) {
            if ($bytes) { break }
            try {
                $mi = [System.IO.WindowsRuntimeStreamExtensions].GetMethod($m[0], [Type[]]@($m[1]))
                $netStream = $mi.Invoke($null, @($stream))
                $ms = New-Object System.IO.MemoryStream
                $netStream.CopyTo($ms)
                if ($ms.Length -gt 0) { $bytes = $ms.ToArray() }
                $netStream.Dispose(); $ms.Dispose()
            } catch { $script:imgErr = $script:imgErr + ' | ' + $m[0] + ': ' + $_.Exception.InnerException.Message + $_.Exception.Message }
        }
    }
    try { $stream.Dispose() } catch {}

    if (-not $bytes -or $bytes.Length -eq 0) { if (-not $script:imgErr) { $script:imgErr = 'empty' }; return $null }
    if ($bytes.Length -gt 3MB) { $script:imgErr = 'too big'; return $null }
    if (-not $mime) { $mime = 'image/jpeg' }
    $script:imgErr = ''
    return @{ data = [Convert]::ToBase64String($bytes); mime = $mime }
}

$script:coverKey = ''
$script:coverTries = 0
$script:coverDone = $false

function Get-Media {
    $s = Get-Session
    if (-not $s) { return @{ ok = $false; smtc = [bool]$mgr } }

    $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    if (-not $p) { return @{ ok = $false; smtc = $true } }

    $pb = $s.GetPlaybackInfo()
    $playing = $false
    if ($pb) { $playing = ($pb.PlaybackStatus.ToString() -eq 'Playing') }

    $pos = 0; $dur = 0; $upd = 0
    try {
        $tl = $s.GetTimelineProperties()
        $pos = [double]$tl.Position.TotalSeconds
        $dur = [double]($tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds)
        $upd = [double]$tl.LastUpdatedTime.ToUnixTimeMilliseconds()
    } catch {}

    $app = ''
    try { $app = $s.SourceAppUserModelId } catch {}

    $genres = ''
    try { $genres = (@($p.Genres) | Where-Object { $_ }) -join ', ' } catch {}

    $key = "$($p.Title)|$($p.Artist)|$app"
    if ($key -ne $script:coverKey) {
        $script:coverKey = $key; $script:coverTries = 0; $script:coverDone = $false
    }

    $coverChanged = $false; $cover = $null; $mime = $null; $coverErr = ''; $c = $null
    if (-not $script:coverDone -and $script:coverTries -lt 8) {
        $script:coverTries++
        $c = Get-Cover $p
        if ($c) {
            $script:coverDone = $true; $coverChanged = $true
            $cover = $c.data; $mime = $c.mime
        } else {
            $coverErr = $script:imgErr
        }
        if (-not $c -and $script:coverTries -eq 1) {
            $coverChanged = $true   # стара обкладинка більше не актуальна
        }
    }

    return @{
        ok = $true
        title = [string]$p.Title
        artist = [string]$p.Artist
        album = [string]$p.AlbumTitle
        app = [string]$app
        vol = (Get-Vol (Get-AppKey $app))
        playing = $playing
        position = $pos
        duration = $dur
        updated = $upd
        genres = $genres
        coverErr = $coverErr
        coverDone = $script:coverDone
        coverTries = $script:coverTries
        coverChanged = $coverChanged
        cover = $cover
        mime = $mime
    }
}

function Invoke-MediaCmd($name) {
    $s = Get-Session
    if ($s) {
        $op = $null
        switch ($name) {
            'toggle' { $op = $s.TryTogglePlayPauseAsync() }
            'next'   { $op = $s.TrySkipNextAsync() }
            'prev'   { $op = $s.TrySkipPreviousAsync() }
        }
        if ($op) {
            $ok = Await $op ([bool])
            if ($ok) { return @{ ok = $true; via = 'smtc' } }
        }
    }
    # Запасний варіант — системні медіа-клавіші
    $vk = @{ toggle = 0xB3; next = 0xB0; prev = 0xB1 }[$name]
    if ($vk) { [MyLandNative]::Key([byte]$vk) }
    return @{ ok = $true; via = 'keys' }
}

# ---------- Сповіщення Windows ----------
# Працює для звичайних (не MSIX) програм, якщо у Windows дозволено:
# Параметри → Конфіденційність і захист → Сповіщення → доступ для класичних програм.
$listener = $null
$script:pendingLogos = [ordered]@{}
$script:notifAccess = 'Unavailable'
$script:seenIds = New-Object 'System.Collections.Generic.HashSet[uint32]'
$script:logoSent = @{}
try {
    $null = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $null = [Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $null = [Windows.UI.Notifications.NotificationKinds, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $null = [Windows.UI.Notifications.KnownNotificationBindings, Windows.UI.Notifications, ContentType = WindowsRuntime]
    $listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
} catch { $listener = $null }
if ($Mode -ne 'notif') { $listener = $null }   # у головному процесі сповіщення не потрібні

function Update-NotifAccess {
    if (-not $listener) { $script:notifAccess = 'Unavailable'; return }
    try {
        $st = $listener.GetAccessStatus()
        if ($st.ToString() -ne 'Allowed') {
            $prev = $script:stale
            $r = Await ($listener.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus]) 8000
            $script:stale = $prev
            if ($null -ne $r) { $st = $r }
        }
        $script:notifAccess = $st.ToString()
    } catch {
        $script:notifAccess = 'Error'
    }
}
if ($listener) { Update-NotifAccess }

function Get-Notifs {
    if (-not $listener -or $script:notifAccess -ne 'Allowed') {
        return @{ access = $script:notifAccess; items = @() }
    }
    $prev = $script:stale
    $list = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]]) 3000
    $script:stale = $prev

    $items = @()
    if ($list) {
        foreach ($n in $list) {
            $id = [uint32]$n.Id
            if ($script:seenIds.Contains($id)) { continue }
            $null = $script:seenIds.Add($id)

            $aumid = ''; $app = ''
            try { $aumid = [string]$n.AppInfo.AppUserModelId } catch {}
            try { $app = [string]$n.AppInfo.DisplayInfo.DisplayName } catch {}

            $texts = @()
            try {
                $b = $n.Notification.Visual.GetBinding([Windows.UI.Notifications.KnownNotificationBindings]::ToastGeneric)
                if ($b) { foreach ($t in $b.GetTextElements()) { if ($t.Text) { $texts += [string]$t.Text } } }
            } catch {}

            $time = 0
            try { $time = [double]$n.CreationTime.ToUnixTimeMilliseconds() } catch {}

            # значок завантажимо пізніше, окремим кроком — сповіщення не має його чекати
            $logoKey = if ($aumid) { $aumid } else { $app }
            if ($logoKey -and -not $script:logoSent.ContainsKey($logoKey)) {
                $script:logoSent[$logoKey] = $true
                try { $script:pendingLogos[$logoKey] = $n.AppInfo } catch {}
            }

            $title = ''; $body = ''
            if ($texts.Count -gt 0) { $title = $texts[0] }
            if ($texts.Count -gt 1) { $body = ($texts[1..($texts.Count - 1)] -join "`n") }

            $items += , @{
                id = $id; aumid = $aumid; app = $app
                title = $title; body = $body; time = $time
            }
        }
    }

    # Якщо нових сповіщень немає — дозавантажуємо один значок програми
    $logos = @()
    if ($items.Count -eq 0 -and $script:pendingLogos.Count -gt 0) {
        $k = @($script:pendingLogos.Keys)[0]
        $info = $script:pendingLogos[$k]
        $script:pendingLogos.Remove($k)
        try {
            $ref = $info.DisplayInfo.GetLogo((New-Object Windows.Foundation.Size 64, 64))
            $l = Read-StreamRef $ref 2000
            if ($l) { $logos += , @{ key = $k; data = $l.data; mime = $l.mime } }
        } catch {}
    }
    return @{ access = $script:notifAccess; items = $items; logos = $logos }
}

function Remove-Notif($id) {
    if (-not $listener) { return @{ ok = $false } }
    try { $listener.RemoveNotification([uint32]$id); return @{ ok = $true } }
    catch { return @{ ok = $false; error = $_.Exception.Message } }
}

# ---------- Головний цикл ----------
while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $parts = $line.Trim() -split ' ', 2
    $cmd = $parts[0]
    $arg = if ($parts.Count -gt 1) { $parts[1] } else { '' }
    $out = $null
    try {
        switch ($cmd) {
            'notifs'  { $out = Get-Notifs }
            'nremove' { $out = Remove-Notif $arg }
            'naccess' { Update-NotifAccess; $out = @{ access = $script:notifAccess } }
            'tgstatus' {
                $p = Get-Process -Name 'Telegram' -ErrorAction SilentlyContinue | Select-Object -First 1
                $tgPath = ''
                if ($p) { try { $tgPath = [string]$p.Path } catch {} }
                $out = @{ running = [bool]$p; path = $tgPath }
            }
            'ping'   { $out = @{ ok = $true; smtc = [bool]$mgr } }
            'lang'   { $out = Get-Lang }
            'vol'    { $k = ''; $ss = Get-Session; if ($ss) { try { $k = Get-AppKey $ss.SourceAppUserModelId } catch {} }; $out = Get-Vol $k; $out.ok = $true }
            'setvol' { $out = Set-Vol $arg }
            'media'  { $out = Get-Media }
            'toggle' { $out = Invoke-MediaCmd 'toggle' }
            'next'   { $out = Invoke-MediaCmd 'next' }
            'prev'   { $out = Invoke-MediaCmd 'prev' }
            default  { $out = @{ ok = $false; error = "unknown: $cmd" } }
        }
    } catch {
        $out = @{ ok = $false; error = $_.Exception.Message }
    }
    if ($null -eq $out) { $out = @{ ok = $false } }
    if ($script:stale -and $cmd -eq 'media') { $out.stale = $true; $script:stale = $false }
    [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 5))
    [Console]::Out.Flush()
}
