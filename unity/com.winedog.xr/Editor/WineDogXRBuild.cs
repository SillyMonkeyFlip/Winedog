// WineDog XR: builds the game straight into a WineDog Games folder, ready to push.
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace WineDog.XR.Editor
{
    public static class WineDogXRBuild
    {
        const string GamesFolderKey = "WineDogXR.GamesFolder";
        const string SpecialKey = "WineDogXR.Special";
        // GitHub refuses files over 100 MB and warns over 50 MB, so big files are cut into 45 MB parts.
        const long PartSize = 45L * 1024 * 1024;

        [MenuItem("WineDog XR/4. Build for WineDog", priority = 4)]
        public static void Build()
        {
            var games = EditorPrefs.GetString(GamesFolderKey, "");
            if (!Directory.Exists(games))
            {
                games = EditorUtility.OpenFolderPanel("Pick your WineDog Games folder (for example Videos\\Winedog\\Games)", "", "");
                if (string.IsNullOrEmpty(games)) return;
                EditorPrefs.SetString(GamesFolderKey, games);
            }
            var name = string.Join("", PlayerSettings.productName.Split(Path.GetInvalidFileNameChars())).Trim();
            var output = Path.Combine(games, name);
            if (Directory.Exists(output))
            {
                if (!EditorUtility.DisplayDialog("WineDog XR", "Replace the game in\n" + output + "?", "Replace", "Cancel")) return;
                if (Directory.Exists(Path.Combine(output, "Build"))) Directory.Delete(Path.Combine(output, "Build"), true);
            }

            var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
            if (scenes.Length == 0)
            {
                EditorUtility.DisplayDialog("WineDog XR", "Add your scenes in File > Build Settings first.", "OK");
                return;
            }
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = output,
                target = BuildTarget.WebGL,
                options = BuildOptions.None,
            });
            if (report.summary.result != BuildResult.Succeeded)
            {
                EditorUtility.DisplayDialog("WineDog XR", "The build failed. Check the Console for errors.", "OK");
                return;
            }
            Finish(output);
            EditorUtility.RevealInFinder(Path.Combine(output, "index.html"));
            EditorUtility.DisplayDialog("WineDog XR",
                "Built " + name + " into your Games folder.\n\nNext: run Update Games (or the WineDog Panel) and push. On a headset it shows in the VR tab.", "OK");
        }

        // After the build: split big files, write vr.txt, copy the cover.
        public static void Finish(string output)
        {
            var parts = new List<string>();
            foreach (var file in Directory.GetFiles(Path.Combine(output, "Build")))
            {
                var size = new FileInfo(file).Length;
                if (size <= PartSize) continue;
                var count = Split(file);
                parts.Add($"\"{Path.GetFileName(file)}\":[{count},{size}]");
            }
            var index = Path.Combine(output, "index.html");
            var html = File.ReadAllText(index);
            html = html.Replace("/*WINEDOG_PARTS*/{}", "/*WINEDOG_PARTS*/{" + string.Join(",", parts) + "}");
            File.WriteAllText(index, html, new UTF8Encoding(false));

            File.WriteAllText(Path.Combine(output, "vr.txt"), "This is a VR (WebXR) game. On a VR headset it shows in the VR tab.");
            var special = Path.Combine(output, "special.txt");
            if (EditorPrefs.GetBool(SpecialKey, false)) File.WriteAllText(special, "Only Special and Admin accounts see this game.");
            else if (File.Exists(special)) File.Delete(special);

            foreach (var ext in new[] { "png", "jpg" })
            {
                var cover = Path.Combine("Assets", "WineDogXR", "cover." + ext);
                if (File.Exists(cover)) { File.Copy(cover, Path.Combine(output, "cover." + ext), true); break; }
            }
        }

        static int Split(string file)
        {
            var buffer = new byte[1024 * 1024];
            var count = 0;
            using (var input = File.OpenRead(file))
            {
                while (input.Position < input.Length)
                {
                    using (var part = File.Create(file + ".part" + count++))
                    {
                        long written = 0;
                        int read;
                        while (written < PartSize && (read = input.Read(buffer, 0, (int)System.Math.Min(buffer.Length, PartSize - written))) > 0)
                        {
                            part.Write(buffer, 0, read);
                            written += read;
                        }
                    }
                }
            }
            File.Delete(file);
            return count;
        }

        [MenuItem("WineDog XR/Settings/Only show to Special accounts", priority = 50)]
        static void ToggleSpecial() => EditorPrefs.SetBool(SpecialKey, !EditorPrefs.GetBool(SpecialKey, false));
        [MenuItem("WineDog XR/Settings/Only show to Special accounts", true)]
        static bool ToggleSpecialCheck() { Menu.SetChecked("WineDog XR/Settings/Only show to Special accounts", EditorPrefs.GetBool(SpecialKey, false)); return true; }

        [MenuItem("WineDog XR/Settings/Change Games folder", priority = 51)]
        static void ChangeFolder()
        {
            var games = EditorUtility.OpenFolderPanel("Pick your WineDog Games folder", EditorPrefs.GetString(GamesFolderKey, ""), "");
            if (!string.IsNullOrEmpty(games)) EditorPrefs.SetString(GamesFolderKey, games);
        }
    }
}
