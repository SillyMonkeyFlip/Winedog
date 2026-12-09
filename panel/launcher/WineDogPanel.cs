// WineDog Panel.exe: a small launcher with the panel inside it.
// It unpacks panel\WineDogPanel.ps1 and panel\app\* (built into the exe) to
// %LOCALAPPDATA%\WineDogPanel\app-<build>, then starts the script hidden. The script finds the
// Winedog folder by itself, or asks for it once. See build.sh to rebuild the exe.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;

[assembly: AssemblyTitle("WineDog Panel")]
[assembly: AssemblyProduct("WineDog Panel")]
[assembly: AssemblyDescription("Manage WineDog games, categories and tabs")]
[assembly: AssemblyVersion("1.0.0.0")]

static class WineDogPanel
{
    static void Main()
    {
        Assembly asm = Assembly.GetExecutingAssembly();
        string[] names = asm.GetManifestResourceNames();
        Array.Sort(names, StringComparer.Ordinal);

        // A folder per build, named by a hash of the files, so a newer exe never uses older files.
        string build;
        using (SHA1 sha = SHA1.Create())
        {
            foreach (string n in names)
            {
                byte[] b = Read(asm, n);
                sha.TransformBlock(b, 0, b.Length, null, 0);
            }
            sha.TransformFinalBlock(new byte[0], 0, 0);
            build = BitConverter.ToString(sha.Hash).Replace("-", "").Substring(0, 12).ToLowerInvariant();
        }
        string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WineDogPanel", "app-" + build);
        foreach (string n in names)
        {
            // Resource names are paths with '/' (panel/app/app.js).
            string file = Path.Combine(dir, n.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllBytes(file, Read(asm, n));
        }

        string ps1 = Path.Combine(dir, "panel", "WineDogPanel.ps1");
        string exe = asm.Location;
        ProcessStartInfo psi = new ProcessStartInfo("powershell.exe",
            "-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File \"" + ps1 + "\" -Launcher \"" + exe + "\"");
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        Process.Start(psi);
    }

    static byte[] Read(Assembly asm, string name)
    {
        using (Stream s = asm.GetManifestResourceStream(name))
        using (MemoryStream m = new MemoryStream())
        {
            s.CopyTo(m);
            return m.ToArray();
        }
    }
}
