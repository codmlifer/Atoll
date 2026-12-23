# MyLand native bridge (Windows PowerShell 5.1)
# Запасний варіант: працює, лише якщо AtollBridge.exe немає або він не запускається.
# Протокол: одна команда в рядку на stdin -> один рядок JSON на stdout.
# Команди: lang | media | toggle | next | prev | ping | vol | setvol {json} | notifs | nremove <id> | naccess | tgstatus
#          tick {json} | privacy <self> | bt
# Режими: main (мова, музика), notif (лише сповіщення) і sys (буфер обміну, мікрофон/камера, гучність,
#         яскравість, Bluetooth) — окремі процеси, щоб не чекати одне одного в черзі
param([string]$Mode = 'main')

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type -Path (Join-Path $PSScriptRoot 'WinAudio.cs')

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
if ($Mode -eq 'main') { try {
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

# ---------- Системні датчики (режим sys): буфер обміну, мікрофон/камера, гучність, яскравість, Bluetooth ----------
if ($Mode -eq 'sys') {
Add-Type -ReferencedAssemblies 'System.Management' -Path (Join-Path $PSScriptRoot 'WinSys.cs')

# Bluetooth через WinRT, без блокування: запит запускається, результат забираємо наступним викликом
$null = [Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime]
$null = [Windows.Devices.Enumeration.DeviceInformationCollection, Windows.Devices.Enumeration, ContentType = WindowsRuntime]
$script:btAep = $null; $script:btBat = $null; $script:btLast = @(); $script:btErr = ''
$asTaskColl = $asTaskGeneric.MakeGenericMethod([Windows.Devices.Enumeration.DeviceInformationCollection])
function Start-BtQuery {
    $aqs = 'System.Devices.Aep.IsPaired:=System.StructuredQueryType.Boolean#True AND (System.Devices.Aep.ProtocolId:="{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}" OR System.Devices.Aep.ProtocolId:="{bb7bb05e-5972-42b5-94fc-76eaa7084d49}")'
    [string[]]$props = @('System.Devices.Aep.IsConnected', 'System.Devices.Aep.DeviceAddress', 'System.Devices.Aep.Bluetooth.Cod.Major', 'System.Devices.Aep.ProtocolId')
    $op = [Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($aqs, $props, [Windows.Devices.Enumeration.DeviceInformationKind]::AssociationEndpoint)
    $script:btAep = $asTaskColl.Invoke($null, @($op))
    $script:btStart = Get-Date
    # заряд — окремим запитом; якщо Windows його не підтримує, просто без відсотків
    $script:btBat = $null
    try {
        [string[]]$bprops = @('{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2')
        $op2 = [Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync('"{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2":<>[]', $bprops, [Windows.Devices.Enumeration.DeviceInformationKind]::Device)
        $script:btBat = $asTaskColl.Invoke($null, @($op2))
    } catch { $script:btBat = $null }
}
function Get-Bt {
    if ($null -eq $script:btAep) { try { Start-BtQuery } catch { $script:btErr = $_.Exception.Message }; return @{ ok = $true; pending = $true; devices = $script:btLast; error = $script:btErr } }
    if (-not $script:btAep.IsCompleted -or ($script:btBat -and -not $script:btBat.IsCompleted)) {
        if (((Get-Date) - $script:btStart).TotalSeconds -gt 15) { $script:btAep = $null; $script:btBat = $null; $script:btErr = 'timeout' }
        return @{ ok = $true; pending = $true; devices = $script:btLast }
    }
    $bat = @{}
    if ($script:btBat -and -not $script:btBat.IsFaulted) {
        foreach ($d in $script:btBat.Result) {
            try {
                $v = $d.Properties['{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2']
                $m = [regex]::Match($d.Id, '([0-9A-Fa-f]{12})(?:_|&|$|\\)')
                if ($null -ne $v -and $m.Success) { $bat[$m.Groups[1].Value.ToLower()] = [int]$v }
            } catch {}
        }
    }
    $list = @()
    if (-not $script:btAep.IsFaulted) {
        foreach ($d in $script:btAep.Result) {
            try {
                $conn = [bool]$d.Properties['System.Devices.Aep.IsConnected']
                if (-not $conn) { continue }
                $addr = ([string]$d.Properties['System.Devices.Aep.DeviceAddress']) -replace '[:\-]', ''
                $addr = $addr.ToLower()
                $major = $d.Properties['System.Devices.Aep.Bluetooth.Cod.Major']
                $le = ([string]$d.Properties['System.Devices.Aep.ProtocolId']) -match 'bb7bb05e'
                $b = if ($bat.ContainsKey($addr)) { $bat[$addr] } else { -1 }
                $list += @{ id = $addr; name = [string]$d.Name; major = if ($null -ne $major) { [int]$major } else { -1 }; le = $le; battery = $b }
            } catch {}
        }
        $script:btErr = ''
    } else { $script:btErr = [string]$script:btAep.Exception.InnerException.Message }
    $script:btLast = $list
    $script:btAep = $null; $script:btBat = $null
    return @{ ok = $true; devices = $list; error = $script:btErr }
}
}

function Get-Tick($json) {
    $o = @{}; try { $o = $json | ConvertFrom-Json } catch {}
    if ($o.hideOsd) { $null = [AtollSys]::HideNativeOsd($true) }
    elseif ($o.restoreOsd) { $null = [AtollSys]::HideNativeOsd($false) }
    return @{
        ok = $true
        clipSeq = [AtollSys]::GetClipboardSequenceNumber()
        clipImg = [AtollSys]::ClipHasImage()
        clipText = [AtollSys]::ClipHasText()
        clipPriv = [AtollSys]::ClipPrivate()
        vol = [math]::Round([AtollAudio]::GetMaster(), 3)
        muted = [AtollAudio]::GetMasterMute()
        br = if ($o.br) { [AtollSys]::Brightness() } else { -1 }
    }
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
            'tick'   { $out = Get-Tick $arg }
            'privacy' { $out = @{ ok = $true; mic = @([AtollSys]::Users('microphone', $arg)); cam = @([AtollSys]::Users('webcam', $arg)) } }
            'bt'     { $out = Get-Bt }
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
