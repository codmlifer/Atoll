// AtollBridge.exe — міст Atoll до Windows (.NET Framework 4.x, є в кожній Windows 10/11).
// Збирає build/build-native.js. Якщо програма не запускається, Atoll переходить на bridge.ps1.
//
// Протокол: рядок «<id> <черга> <команда> [аргумент]» у stdin -> рядок «<id> <JSON>» у stdout.
// Черги main (мова, музика), notif (сповіщення) і sys (буфер, мікрофон/камера, гучність, Bluetooth)
// працюють в окремих потоках і не чекають одна одну. «0 <черга> reset» починає чергу з чистого аркуша.
// Команди й відповіді — ті самі, що в bridge.ps1: змінюєш тут — зміни й там.
using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Windows.Devices.Enumeration;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;
using Windows.UI.Notifications;
using Windows.UI.Notifications.Management;

[assembly: AssemblyTitle("Atoll")]
[assembly: AssemblyProduct("Atoll")]
[assembly: AssemblyDescription("Зв'язок Atoll із Windows")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.6")]

class Obj : Dictionary<string, object> {}

static class Json {
    public static string Write(object v) { var sb = new StringBuilder(); Put(sb, v); return sb.ToString(); }
    static void Put(StringBuilder sb, object v) {
        if (v == null) sb.Append("null");
        else if (v is string) Str(sb, (string)v);
        else if (v is bool) sb.Append((bool)v ? "true" : "false");
        else if (v is double) {
            double d = (double)v;
            sb.Append(double.IsNaN(d) || double.IsInfinity(d) ? "0" : d.ToString("R", CultureInfo.InvariantCulture));
        }
        else if (v is IDictionary<string, object>) {
            sb.Append('{'); bool first = true;
            foreach (var p in (IDictionary<string, object>)v) {
                if (!first) sb.Append(','); first = false;
                Str(sb, p.Key); sb.Append(':'); Put(sb, p.Value);
            }
            sb.Append('}');
        }
        else if (v is IEnumerable) {
            sb.Append('['); bool first = true;
            foreach (var x in (IEnumerable)v) { if (!first) sb.Append(','); first = false; Put(sb, x); }
            sb.Append(']');
        }
        else sb.Append(Convert.ToString(v, CultureInfo.InvariantCulture));   // цілі числа
    }
    static void Str(StringBuilder sb, string s) {
        sb.Append('"');
        foreach (char c in s) {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < ' ' || c == '\u2028' || c == '\u2029' || char.IsSurrogate(c)) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        sb.Append('"');
    }
    // Аргументи — пласкі об'єкти від JSON.stringify, повний розбір не потрібен
    public static bool Flag(string json, string key) { return json.Contains("\"" + key + "\":true"); }
}

abstract class Lane {
    readonly BlockingCollection<string[]> queue = new BlockingCollection<string[]>();
    volatile bool dead;
    protected bool stale;   // Windows не відповіла вчасно

    public void Start(string name) {
        var t = new Thread(Loop) { IsBackground = true, Name = name };
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
    }
    public void Add(string id, string cmd, string arg) { queue.Add(new[] { id, cmd, arg }); }
    // Потік, що завис у виклику Windows, перервати не можна: він закінчиться сам, а відповідь відкинемо
    public void Drop() { dead = true; queue.CompleteAdding(); }

    void Loop() {
        try { Init(); } catch {}
        stale = false;
        foreach (var r in queue.GetConsumingEnumerable()) {
            if (dead) return;
            Obj o;
            try { o = Run(r[1], r[2]) ?? new Obj { { "ok", false }, { "error", "unknown: " + r[1] } }; }
            catch (Exception e) { o = new Obj { { "ok", false }, { "error", e.Message } }; }
            if (stale && r[1] == "media") { o["stale"] = true; stale = false; }
            if (!dead) Program.Reply(r[0], o);
        }
    }
    protected virtual void Init() {}
    protected abstract Obj Run(string cmd, string arg);

    protected T Await<T>(IAsyncOperation<T> op, int timeoutMs = 2000) {
        var sw = Stopwatch.StartNew();
        while (op.Status == AsyncStatus.Started) {
            if (sw.ElapsedMilliseconds > timeoutMs) { stale = true; try { op.Cancel(); } catch {} return default(T); }
            Thread.Sleep(2);
        }
        if (op.Status != AsyncStatus.Completed) { stale = true; return default(T); }
        return op.GetResults();
    }

    protected string imgErr = "";
    // Зображення (обкладинка, значок) -> base64. Повільне зображення — не привід перезапускати чергу
    protected Obj ReadImage(IRandomAccessStreamReference src, int timeoutMs) {
        const int Max = 3 * 1024 * 1024;
        bool prev = stale;
        imgErr = "";
        if (src == null) { imgErr = "no thumbnail"; return null; }
        try {
            using (var stream = Await(src.OpenReadAsync(), timeoutMs)) {
                if (stream == null) { imgErr = "open: timeout"; return null; }
                if (stream.Size > Max) { imgErr = "too big"; return null; }
                string mime = "";
                try { mime = stream.ContentType; } catch {}
                // деякі програми не повідомляють розмір — тоді читаємо частинами до кінця
                uint chunk = stream.Size > 0 ? (uint)stream.Size : 65536;
                using (var ms = new MemoryStream())
                using (var reader = new DataReader(stream.GetInputStreamAt(0))) {
                    while (true) {
                        uint n = Await(reader.LoadAsync(chunk), timeoutMs);
                        if (n == 0) break;
                        var buf = new byte[n];
                        reader.ReadBytes(buf);
                        ms.Write(buf, 0, buf.Length);
                        if (ms.Length > Max) { imgErr = "too big"; return null; }
                        if (stream.Size > 0 && (ulong)ms.Length >= stream.Size) break;
                    }
                    if (ms.Length == 0) { imgErr = "empty"; return null; }
                    return new Obj {
                        { "data", Convert.ToBase64String(ms.GetBuffer(), 0, (int)ms.Length) },
                        { "mime", string.IsNullOrEmpty(mime) ? "image/jpeg" : mime }
                    };
                }
            }
        }
        catch (Exception e) { imgErr = e.Message; return null; }
        finally { stale = prev; }
    }
}

// ───────── Мова розкладки, музика, гучність ─────────
class MainLane : Lane {
    GlobalSystemMediaTransportControlsSessionManager mgr;
    readonly Dictionary<int, string[]> cultures = new Dictionary<int, string[]>();
    string coverKey = "";
    int coverTries;
    bool coverDone;

    protected override void Init() { mgr = Await(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 8000); }

    protected override Obj Run(string cmd, string arg) {
        switch (cmd) {
            case "ping": return new Obj { { "ok", true }, { "smtc", mgr != null } };
            case "lang": return Lang();
            case "media": return Media();
            case "toggle": case "next": case "prev": return MediaCmd(cmd);
            case "vol": { var v = Vol(AppKey(Session())); v["ok"] = true; return v; }
            case "setvol": return SetVol(arg);
            case "tgstatus": return Telegram();
        }
        return null;
    }

    Obj Lang() {
        int id = MyLandNative.CurrentLangId();
        if (id == 0) return new Obj { { "id", 0 }, { "caps", MyLandNative.CapsOn() } };
        string[] c;
        if (!cultures.TryGetValue(id, out c)) {
            string hex = id.ToString("X4");
            c = new[] { hex, hex };
            try {
                var ci = CultureInfo.GetCultureInfo(id);
                c = new[] { ci.TwoLetterISOLanguageName.ToUpperInvariant(), ci.NativeName };
            } catch {}
            cultures[id] = c;
        }
        return new Obj { { "id", id }, { "code", c[0] }, { "name", c[1] }, { "caps", MyLandNative.CapsOn() } };
    }

    GlobalSystemMediaTransportControlsSession Session() {
        if (mgr == null) return null;
        try { return mgr.GetCurrentSession(); } catch { return null; }
    }
    // Ключ програми для пошуку її аудіосесії: Spotify.exe → spotify, …!Spotify → spotify, Chrome → chrome
    static string AppKey(GlobalSystemMediaTransportControlsSession s) {
        string k = null;
        try { if (s != null) k = s.SourceAppUserModelId; } catch {}
        if (string.IsNullOrEmpty(k)) return "";
        k = k.Substring(k.LastIndexOf('!') + 1);
        k = k.Substring(k.LastIndexOf('\\') + 1);
        k = Regex.Replace(k, @"\.exe$", "", RegexOptions.IgnoreCase);
        if (Regex.IsMatch(k, "^[0-9A-Fa-f]{16}$")) k = "firefox";   // Firefox реєструється хешем
        return k.ToLowerInvariant();
    }
    static Obj Vol(string key) {
        float app = key == "" ? -1 : AtollAudio.GetApp(key);
        return new Obj {
            { "app", Math.Round((double)app, 3) },
            { "master", Math.Round((double)AtollAudio.GetMaster(), 3) },
            { "masterMute", AtollAudio.GetMasterMute() }
        };
    }
    Obj SetVol(string json) {
        var m = Regex.Match(json, "\"v\":\\s*(-?[0-9.]+(?:[eE][-+]?[0-9]+)?)");
        float v;
        if (!m.Success || !float.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v))
            return new Obj { { "ok", false } };
        string key = AppKey(Session());
        if (json.Contains("\"t\":\"app\"") && key != "" && AtollAudio.SetApp(key, v))
            return new Obj { { "ok", true }, { "target", "app" }, { "key", key } };
        return new Obj { { "ok", AtollAudio.SetMaster(v) }, { "target", "master" }, { "key", key } };
    }

    Obj Media() {
        var s = Session();
        if (s == null) return new Obj { { "ok", false }, { "smtc", mgr != null } };
        var p = Await(s.TryGetMediaPropertiesAsync());
        if (p == null) return new Obj { { "ok", false }, { "smtc", true } };

        var pb = s.GetPlaybackInfo();
        bool playing = pb != null && pb.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
        double pos = 0, dur = 0, upd = 0;
        try {
            var tl = s.GetTimelineProperties();
            pos = tl.Position.TotalSeconds;
            dur = tl.EndTime.TotalSeconds - tl.StartTime.TotalSeconds;
            upd = tl.LastUpdatedTime.ToUnixTimeMilliseconds();
        } catch {}
        string app = "", genres = "";
        try { app = s.SourceAppUserModelId ?? ""; } catch {}
        try {
            var g = new List<string>();
            foreach (var x in p.Genres) if (!string.IsNullOrEmpty(x)) g.Add(x);
            genres = string.Join(", ", g);
        } catch {}

        string key = p.Title + "|" + p.Artist + "|" + app;
        if (key != coverKey) { coverKey = key; coverTries = 0; coverDone = false; }
        bool changed = false;
        string coverErr = "";
        Obj cover = null;
        if (!coverDone && coverTries < 8) {
            coverTries++;
            cover = ReadImage(p.Thumbnail, 3000);
            if (cover != null) { coverDone = true; changed = true; }
            else {
                coverErr = imgErr;
                if (coverTries == 1) changed = true;   // стара обкладинка більше не актуальна
            }
        }
        return new Obj {
            { "ok", true },
            { "title", p.Title ?? "" }, { "artist", p.Artist ?? "" }, { "album", p.AlbumTitle ?? "" },
            { "app", app }, { "vol", Vol(AppKey(s)) }, { "playing", playing },
            { "position", pos }, { "duration", dur }, { "updated", upd }, { "genres", genres },
            { "coverErr", coverErr }, { "coverDone", coverDone }, { "coverTries", coverTries }, { "coverChanged", changed },
            { "cover", cover == null ? null : cover["data"] }, { "mime", cover == null ? null : cover["mime"] }
        };
    }

    Obj MediaCmd(string cmd) {
        var s = Session();
        if (s != null) {
            var op = cmd == "toggle" ? s.TryTogglePlayPauseAsync() : cmd == "next" ? s.TrySkipNextAsync() : s.TrySkipPreviousAsync();
            if (Await(op)) return new Obj { { "ok", true }, { "via", "smtc" } };
        }
        // Запасний варіант — системні медіа-клавіші
        MyLandNative.Key((byte)(cmd == "toggle" ? 0xB3 : cmd == "next" ? 0xB0 : 0xB1));
        return new Obj { { "ok", true }, { "via", "keys" } };
    }

    static Obj Telegram() {
        var ps = Process.GetProcessesByName("Telegram");
        string path = "";
        try { if (ps.Length > 0) path = ps[0].MainModule.FileName; } catch {}
        foreach (var p in ps) p.Dispose();
        return new Obj { { "running", ps.Length > 0 }, { "path", path } };
    }
}

// ───────── Сповіщення Windows ─────────
// Потрібен дозвіл: Параметри → Конфіденційність → Сповіщення → доступ для класичних програм.
class NotifLane : Lane {
    UserNotificationListener listener;
    string access = "Unavailable";
    readonly HashSet<uint> seen = new HashSet<uint>();
    readonly HashSet<string> logoSent = new HashSet<string>();
    readonly Queue<KeyValuePair<string, Windows.ApplicationModel.AppInfo>> logos = new Queue<KeyValuePair<string, Windows.ApplicationModel.AppInfo>>();

    protected override void Init() { listener = UserNotificationListener.Current; UpdateAccess(); }

    protected override Obj Run(string cmd, string arg) {
        switch (cmd) {
            case "notifs": return List();
            case "naccess": UpdateAccess(); return new Obj { { "access", access } };
            case "nremove":
                if (listener == null) return new Obj { { "ok", false } };
                listener.RemoveNotification(uint.Parse(arg, CultureInfo.InvariantCulture));
                return new Obj { { "ok", true } };
        }
        return null;
    }

    void UpdateAccess() {
        if (listener == null) { access = "Unavailable"; return; }
        try {
            var st = listener.GetAccessStatus();
            if (st != UserNotificationListenerAccessStatus.Allowed) {
                var op = listener.RequestAccessAsync();
                var r = Await(op, 8000);
                if (op.Status == AsyncStatus.Completed) st = r;
            }
            access = st.ToString();
        } catch { access = "Error"; }
    }

    Obj List() {
        var items = new List<Obj>();
        var icons = new List<Obj>();
        var res = new Obj { { "access", access }, { "items", items }, { "logos", icons } };
        if (listener == null || access != "Allowed") return res;
        var list = Await(listener.GetNotificationsAsync(NotificationKinds.Toast), 3000);
        if (list != null) foreach (var n in list) {
            if (!seen.Add(n.Id)) continue;
            string aumid = "", app = "";
            try { aumid = n.AppInfo.AppUserModelId ?? ""; } catch {}
            try { app = n.AppInfo.DisplayInfo.DisplayName ?? ""; } catch {}
            var texts = new List<string>();
            try {
                var b = n.Notification.Visual.GetBinding(KnownNotificationBindings.ToastGeneric);
                if (b != null) foreach (var t in b.GetTextElements()) if (!string.IsNullOrEmpty(t.Text)) texts.Add(t.Text);
            } catch {}
            double time = 0;
            try { time = n.CreationTime.ToUnixTimeMilliseconds(); } catch {}
            // значок надішлемо пізніше, окремим кроком — сповіщення не має його чекати
            string key = aumid != "" ? aumid : app;
            if (key != "" && logoSent.Add(key)) {
                try { logos.Enqueue(new KeyValuePair<string, Windows.ApplicationModel.AppInfo>(key, n.AppInfo)); } catch {}
            }
            items.Add(new Obj {
                { "id", n.Id }, { "aumid", aumid }, { "app", app },
                { "title", texts.Count > 0 ? texts[0] : "" },
                { "body", texts.Count > 1 ? string.Join("\n", texts.GetRange(1, texts.Count - 1)) : "" },
                { "time", time }
            });
        }
        if (items.Count == 0 && logos.Count > 0) {
            var l = logos.Dequeue();
            try {
                var img = ReadImage(l.Value.DisplayInfo.GetLogo(new Size(64, 64)), 2000);
                if (img != null) { img["key"] = l.Key; icons.Add(img); }
            } catch {}
        }
        return res;
    }
}

// ───────── Буфер обміну, мікрофон/камера, гучність, яскравість, Bluetooth ─────────
class SysLane : Lane {
    const string Battery = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";
    const string Aep = "System.Devices.Aep.";
    IAsyncOperation<DeviceInformationCollection> aepOp, batOp;
    readonly Stopwatch btTime = new Stopwatch();
    List<Obj> btLast = new List<Obj>();
    string btErr = "";

    protected override Obj Run(string cmd, string arg) {
        switch (cmd) {
            case "tick": return Tick(arg);
            case "privacy": return new Obj { { "ok", true }, { "mic", AtollSys.Users("microphone", arg) }, { "cam", AtollSys.Users("webcam", arg) } };
            case "bt": return Bt();
        }
        return null;
    }

    static Obj Tick(string json) {
        if (Json.Flag(json, "hideOsd")) AtollSys.HideNativeOsd(true);
        else if (Json.Flag(json, "restoreOsd")) AtollSys.HideNativeOsd(false);
        return new Obj {
            { "ok", true },
            { "clipSeq", AtollSys.GetClipboardSequenceNumber() }, { "clipImg", AtollSys.ClipHasImage() },
            { "clipText", AtollSys.ClipHasText() }, { "clipPriv", AtollSys.ClipPrivate() },
            { "vol", Math.Round((double)AtollAudio.GetMaster(), 3) }, { "muted", AtollAudio.GetMasterMute() },
            { "br", Json.Flag(json, "br") ? AtollSys.Brightness() : -1 }
        };
    }

    // Без блокування: запит запускається, результат забираємо наступним викликом
    Obj Bt() {
        if (aepOp == null) {
            try {
                aepOp = DeviceInformation.FindAllAsync(
                    Aep + "IsPaired:=System.StructuredQueryType.Boolean#True AND (" + Aep + "ProtocolId:=\"{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}\" OR " + Aep + "ProtocolId:=\"{bb7bb05e-5972-42b5-94fc-76eaa7084d49}\")",
                    new[] { Aep + "IsConnected", Aep + "DeviceAddress", Aep + "Bluetooth.Cod.Major", Aep + "ProtocolId" },
                    DeviceInformationKind.AssociationEndpoint);
                btTime.Restart();
                // заряд — окремим запитом; якщо Windows його не підтримує, просто без відсотків
                try { batOp = DeviceInformation.FindAllAsync("\"" + Battery + "\":<>[]", new[] { Battery }, DeviceInformationKind.Device); }
                catch { batOp = null; }
            } catch (Exception e) { btErr = e.Message; }
            return Pending();
        }
        if (aepOp.Status == AsyncStatus.Started || (batOp != null && batOp.Status == AsyncStatus.Started)) {
            if (btTime.Elapsed.TotalSeconds > 15) { aepOp = batOp = null; btErr = "timeout"; }
            return Pending();
        }
        var bat = new Dictionary<string, int>();
        if (batOp != null && batOp.Status == AsyncStatus.Completed) foreach (var d in batOp.GetResults()) {
            try {
                object v = Prop(d, Battery);
                var m = Regex.Match(d.Id, @"([0-9A-Fa-f]{12})(?:_|&|$|\\)");
                if (v != null && m.Success) bat[m.Groups[1].Value.ToLowerInvariant()] = Convert.ToInt32(v);
            } catch {}
        }
        var list = new List<Obj>();
        if (aepOp.Status == AsyncStatus.Completed) {
            foreach (var d in aepOp.GetResults()) {
                try {
                    if (!Convert.ToBoolean(Prop(d, Aep + "IsConnected"))) continue;
                    string addr = Regex.Replace(Convert.ToString(Prop(d, Aep + "DeviceAddress")), "[:-]", "").ToLowerInvariant();
                    object major = Prop(d, Aep + "Bluetooth.Cod.Major");
                    int b;
                    list.Add(new Obj {
                        { "id", addr }, { "name", d.Name ?? "" }, { "major", major == null ? -1 : Convert.ToInt32(major) },
                        { "le", Convert.ToString(Prop(d, Aep + "ProtocolId")).ToLowerInvariant().Contains("bb7bb05e") },
                        { "battery", bat.TryGetValue(addr, out b) ? b : -1 }
                    });
                } catch {}
            }
            btErr = "";
        } else btErr = aepOp.ErrorCode == null ? "error" : aepOp.ErrorCode.Message;
        btLast = list;
        aepOp = batOp = null;
        return new Obj { { "ok", true }, { "devices", list }, { "error", btErr } };
    }
    Obj Pending() { return new Obj { { "ok", true }, { "pending", true }, { "devices", btLast }, { "error", btErr } }; }
    static object Prop(DeviceInformation d, string key) { object v; return d.Properties.TryGetValue(key, out v) ? v : null; }
}

static class Program {
    static readonly object gate = new object();
    static StreamWriter output;

    public static void Reply(string id, Obj o) {
        string line = id + " " + Json.Write(o);
        try { lock (gate) { output.WriteLine(line); output.Flush(); } }
        catch (IOException) { Environment.Exit(0); }   // Atoll уже закрився
    }

    [MTAThread]
    static void Main() {
        var utf8 = new UTF8Encoding(false);
        output = new StreamWriter(Console.OpenStandardOutput(), utf8) { NewLine = "\n" };
        var input = new StreamReader(Console.OpenStandardInput(), utf8);
        // Об'єкти Windows (COM) збирач сміття вважає крихітними й не поспішає звільняти — нагадуємо сам
        using (new Timer(_ => GC.Collect(), null, 20000, 20000)) {
            var lanes = new Dictionary<string, Lane>();
            string line;
            while ((line = input.ReadLine()) != null) {
                var p = line.Split(new[] { ' ' }, 4);
                if (p.Length < 3) continue;
                Lane lane;
                lanes.TryGetValue(p[1], out lane);
                if (p[2] == "reset") {
                    if (lane != null) { lane.Drop(); lanes.Remove(p[1]); }
                    continue;
                }
                if (lane == null) {
                    lane = p[1] == "main" ? new MainLane() : p[1] == "notif" ? new NotifLane() : p[1] == "sys" ? (Lane)new SysLane() : null;
                    if (lane == null) continue;
                    lanes[p[1]] = lane;
                    lane.Start(p[1]);
                }
                lane.Add(p[0], p[2], p.Length > 3 ? p[3] : "");
            }
        }
    }
}
