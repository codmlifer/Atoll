# Atoll: справжні значки програм, файлів і папок — так само, як їх показує Windows (Провідник, меню «Пуск»).
# Використовує IShellItemImageFactory; працює і для програм з Microsoft Store (shell:AppsFolder\<AppID>).
# Вхід: шлях до JSON-файлу зі списком «імен» (шляхи або shell:AppsFolder\...), розмір у пікселях.
# Вихід: по рядку JSON на кожне ім'я: {"k": ім'я, "v": base64 PNG або null}
param([string]$ListFile, [int]$Size = 64)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class AtollIcons {
    [StructLayout(LayoutKind.Sequential)]
    public struct SIZE { public int cx; public int cy; }

    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory {
        [PreserveSig] int GetImage([In, MarshalAs(UnmanagedType.Struct)] SIZE size, [In] int flags, [Out] out IntPtr phbm);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName([MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr pbc,
        [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);

    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);

    const int SIIGBF_RESIZETOFIT = 0x0;
    const int SIIGBF_ICONONLY = 0x4;

    public static string Get(string name, int size) {
        IShellItemImageFactory f = null;
        IntPtr hbm = IntPtr.Zero;
        try {
            SHCreateItemFromParsingName(name, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
            SIZE s; s.cx = size; s.cy = size;
            int hr = f.GetImage(s, SIIGBF_ICONONLY, out hbm);           // лише значок, без мініатюри вмісту
            if (hr != 0 || hbm == IntPtr.Zero) hr = f.GetImage(s, SIIGBF_RESIZETOFIT, out hbm);
            if (hr != 0 || hbm == IntPtr.Zero) return null;
            using (Bitmap src = Image.FromHbitmap(hbm))
            using (Bitmap bmp = WithAlpha(src))
            using (MemoryStream ms = new MemoryStream()) {
                bmp.Save(ms, ImageFormat.Png);
                return Convert.ToBase64String(ms.ToArray());
            }
        } catch {
            return null;
        } finally {
            if (hbm != IntPtr.Zero) DeleteObject(hbm);
            if (f != null) Marshal.ReleaseComObject(f);
        }
    }

    // Image.FromHbitmap дає 32bppRgb (Windows не вважає альфу «справжньою»), хоча байти альфи на місці.
    // Копіюємо порядково з урахуванням знака Stride: значки від оболонки часто «знизу догори»
    // (від'ємний Stride), і копіювання одним шматком читало б чужу пам'ять — звідси були «порожні» значки.
    // Потім переводимо з попередньо помноженої альфи у звичайну.
    static Bitmap WithAlpha(Bitmap src) {
        int w = src.Width, h = src.Height;
        Rectangle r = new Rectangle(0, 0, w, h);
        Bitmap dst = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        if (Image.GetPixelFormatSize(src.PixelFormat) < 32) {
            using (Graphics g = Graphics.FromImage(dst)) g.DrawImage(src, r);
            return dst;
        }
        BitmapData sd = src.LockBits(r, ImageLockMode.ReadOnly, src.PixelFormat);
        BitmapData dd = dst.LockBits(r, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try {
            int rowBytes = w * 4;
            byte[] buf = new byte[rowBytes * h];
            for (int y = 0; y < h; y++) {
                IntPtr row = new IntPtr(sd.Scan0.ToInt64() + (long)y * sd.Stride);
                Marshal.Copy(row, buf, y * rowBytes, rowBytes);
            }
            bool hasAlpha = false;
            for (int i = 3; i < buf.Length; i += 4) if (buf[i] != 0) { hasAlpha = true; break; }
            for (int i = 0; i + 3 < buf.Length; i += 4) {
                byte a = buf[i + 3];
                if (!hasAlpha) { buf[i + 3] = 255; continue; }
                if (a > 0 && a < 255) {
                    buf[i]     = (byte)Math.Min(255, buf[i]     * 255 / a);
                    buf[i + 1] = (byte)Math.Min(255, buf[i + 1] * 255 / a);
                    buf[i + 2] = (byte)Math.Min(255, buf[i + 2] * 255 / a);
                }
            }
            for (int y = 0; y < h; y++) {
                IntPtr row = new IntPtr(dd.Scan0.ToInt64() + (long)y * dd.Stride);
                Marshal.Copy(buf, y * rowBytes, row, rowBytes);
            }
        } finally {
            src.UnlockBits(sd);
            dst.UnlockBits(dd);
        }
        return dst;
    }
}
"@

$names = @()
try { $names = Get-Content -Raw -Encoding UTF8 $ListFile | ConvertFrom-Json } catch {}
foreach ($n in @($names)) {
    if (-not $n) { continue }
    $v = $null
    try { $v = [AtollIcons]::Get([string]$n, $Size) } catch {}
    [Console]::Out.WriteLine((@{ k = [string]$n; v = $v } | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
}
