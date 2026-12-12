// WineDog XR Auto Setup: one click runs every setup step, then offers to build.
// Installing packages reloads Unity's scripts, so the current step is kept in SessionState
// and picked up again after the reload.
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace WineDog.XR.Editor
{
    [InitializeOnLoad]
    public static class WineDogXRAuto
    {
        const string StepKey = "WineDogXR.AutoStep";
        const string ReportKey = "WineDogXR.AutoReport";
        const string ModeKey = "WineDogXR.AutoAllVR";

        static WineDogXRAuto()
        {
            if (SessionState.GetInt(StepKey, 0) > 0) EditorApplication.delayCall += Continue;
        }

        [MenuItem("WineDog XR/Auto Setup (does everything)", priority = 0)]
        public static void Run()
        {
            if (!EditorUtility.DisplayDialog("WineDog XR Auto Setup",
                "This will:\n\n• Install WebXR Export and WebXR Interactions\n• Switch to WebGL and set up the project for VR\n• Add a VR rig to every scene in Build Settings\n• Offer to build into your WineDog Games folder\n\nSave your work first. Unity may reload a few times.",
                "Start", "Cancel")) return;
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            SessionState.SetString(ReportKey, "");
            SessionState.SetBool(ModeKey, false);
            Go(1);
        }

        [MenuItem("WineDog XR/Auto Setup All VR Scenes", priority = 0)]
        public static void RunAllVR()
        {
            if (!EditorUtility.DisplayDialog("WineDog XR: Auto Setup All VR Scenes",
                "This will:\n\n• Install WebXR Export and WebXR Interactions\n• Switch to WebGL and set up the project for VR\n• Open every scene in your Assets folder, and in each one that has any kind of VR rig (XR Origin, OVRCameraRig, SteamVR and more), put a WebXR rig in its place and turn the old rig off\n• Add those scenes to Build Settings\n• Offer to build into your WineDog Games folder\n\nSave your work first. Unity may reload a few times.",
                "Start", "Cancel")) return;
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            SessionState.SetString(ReportKey, "");
            SessionState.SetBool(ModeKey, true);
            Go(1);
        }

        static void Go(int step)
        {
            SessionState.SetInt(StepKey, step);
            EditorApplication.delayCall += Continue;
        }

        static void Note(string line) => SessionState.SetString(ReportKey, SessionState.GetString(ReportKey, "") + "\n• " + line);

        static void Stop(string why)
        {
            SessionState.EraseInt(StepKey);
            EditorUtility.ClearProgressBar();
            EditorUtility.DisplayDialog("WineDog XR Auto Setup", why + "\n\nDone so far:" + SessionState.GetString(ReportKey, ""), "OK");
        }

        static void Continue()
        {
            // Wait until Unity has finished compiling or importing.
            if (EditorApplication.isCompiling || EditorApplication.isUpdating) { EditorApplication.delayCall += Continue; return; }
            var step = SessionState.GetInt(StepKey, 0);
            switch (step)
            {
                case 1: // Install WebXR
                    if (WineDogXRSetup.WebXRInstalled) { Note("WebXR was already installed"); Go(2); return; }
                    EditorUtility.DisplayProgressBar("WineDog XR Auto Setup", "Installing WebXR (step 1 of 4)…", 0.1f);
                    SessionState.SetInt(StepKey, 2); // the install reloads scripts; carry on at step 2
                    WineDogXRSetup.InstallCore(ok =>
                    {
                        EditorUtility.ClearProgressBar();
                        if (!ok) { Stop("Installing WebXR failed. See the Console, or add it by hand (setup guide, Install the package)."); return; }
                        Note("Installed WebXR Export and WebXR Interactions");
                        Go(2);
                    });
                    return;

                case 2: // WebGL + project settings
                    EditorUtility.DisplayProgressBar("WineDog XR Auto Setup", "Switching to WebGL (step 2 of 4)…", 0.35f);
                    SessionState.SetInt(StepKey, 3);
                    if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.WebGL)
                    {
                        // Switching can reload scripts too; the next run picks up at step 3.
                        if (!EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.WebGL, BuildTarget.WebGL))
                        { Stop("Couldn't switch to WebGL. Install the WebGL Build Support module in Unity Hub, then run Auto Setup again."); return; }
                        Note("Switched the build target to WebGL");
                    }
                    Go(3);
                    return;

                case 3:
                    EditorUtility.DisplayProgressBar("WineDog XR Auto Setup", "Setting up the project (step 3 of 4)…", 0.6f);
                    var problems = WineDogXRSetup.SetUpCore(out var loaderOk);
                    Note("Set the WineDog XR template, Gamma color and gzip with fallback");
                    if (loaderOk) Note("Turned on the WebXR loader");
                    if (problems != "") SessionState.SetString("WineDogXR.AutoProblems", problems);
                    Go(4);
                    return;

                case 4: // VR rig in every build scene
                    EditorUtility.DisplayProgressBar("WineDog XR Auto Setup", "Adding the VR rig (step 4 of 4)…", 0.85f);
                    if (SessionState.GetBool(ModeKey, false)) SetUpAllVRScenes(); else AddRigToScenes();
                    SessionState.EraseInt(StepKey);
                    EditorUtility.ClearProgressBar();
                    Finish();
                    return;
            }
        }

        static void AddRigToScenes()
        {
            var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToList();
            if (scenes.Count == 0)
            {
                // No scenes listed yet: use the open one and add it to Build Settings.
                var active = EditorSceneManager.GetActiveScene();
                if (string.IsNullOrEmpty(active.path)) { Note("Skipped the VR rig: save your scene first, then run 3. Add VR Rig to Scene"); return; }
                EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(active.path, true) };
                scenes.Add(active.path);
                Note("Added " + Path.GetFileNameWithoutExtension(active.path) + " to Build Settings");
            }
            var first = true;
            foreach (var path in scenes)
            {
                var scene = EditorSceneManager.OpenScene(path, OpenSceneMode.Single);
                var name = Path.GetFileNameWithoutExtension(path);
                // Only scenes with a camera need a rig (menus and gameplay); loading scenes without one are left alone.
                if (WineDogXRSetup.SceneHasRig()) { Note(name + " already has a WebXR rig"); continue; }
                if (!WineDogXRSetup.SceneHasAnyRig() && Camera.main == null && !first) { Note(name + " has no VR rig or main camera, so it was left alone"); continue; }
                var msg = WineDogXRSetup.AddRigCore(quiet: true);
                if (msg != null) { Note(name + ": " + msg); continue; }
                EditorSceneManager.SaveScene(scene);
                Note(name + ": " + WineDogXRSetup.LastAddMessage);
                first = false;
            }
            if (scenes.Count > 0) EditorSceneManager.OpenScene(scenes.First(), OpenSceneMode.Single);
        }

        // Every scene in Assets that has any kind of VR rig gets a WebXR rig and goes into Build Settings.
        static void SetUpAllVRScenes()
        {
            var paths = AssetDatabase.FindAssets("t:Scene", new[] { "Assets" }).Select(AssetDatabase.GUIDToAssetPath).OrderBy(p => p).ToList();
            var build = EditorBuildSettings.scenes.ToList();
            var vrScenes = 0;
            for (var i = 0; i < paths.Count; i++)
            {
                var path = paths[i];
                var name = Path.GetFileNameWithoutExtension(path);
                if (EditorUtility.DisplayCancelableProgressBar("WineDog XR: All VR Scenes", "Checking " + name + " (" + (i + 1) + " of " + paths.Count + ")…", 0.85f + 0.15f * i / paths.Count))
                { Note("Stopped early at " + name); break; }
                UnityEngine.SceneManagement.Scene scene;
                try { scene = EditorSceneManager.OpenScene(path, OpenSceneMode.Single); }
                catch (System.Exception e) { Note(name + " couldn't be opened: " + e.Message); continue; }
                var rigs = WineDogXRSetup.FindRigs();
                if (rigs.Count == 0) continue;
                vrScenes++;
                if (rigs.Any(r => r.isWebXR)) Note(name + " already has a WebXR rig");
                else
                {
                    var msg = WineDogXRSetup.AddRigCore(quiet: true);
                    if (msg != null) { Note(name + ": " + msg); continue; }
                    EditorSceneManager.SaveScene(scene);
                    Note(name + ": " + WineDogXRSetup.LastAddMessage);
                }
                if (!build.Any(b => b.path == path))
                {
                    build.Add(new EditorBuildSettingsScene(path, true));
                    Note("Added " + name + " to Build Settings");
                }
            }
            EditorBuildSettings.scenes = build.ToArray();
            if (vrScenes == 0) Note("No scenes with a VR rig were found. Use Auto Setup (does everything) to add a rig to your main scene");
            if (build.Count > 0) EditorSceneManager.OpenScene(build.First().path, OpenSceneMode.Single);
        }

        static void Finish()
        {
            var problems = SessionState.GetString("WineDogXR.AutoProblems", "");
            SessionState.EraseString("WineDogXR.AutoProblems");
            var text = "Auto Setup is done." + "\n\nWhat it did:" + SessionState.GetString(ReportKey, "") +
                (problems == "" ? "" : "\n\nStill to do:" + problems) +
                "\n\nCheck that player scripts and UI use the rig's camera. Build into your WineDog Games folder now?";
            if (problems.Contains("WebXR loader")) SettingsService.OpenProjectSettings("Project/XR Plug-in Management");
            if (EditorUtility.DisplayDialog("WineDog XR Auto Setup", text, "Build now", "Later"))
                WineDogXRBuild.Build();
        }
    }
}
