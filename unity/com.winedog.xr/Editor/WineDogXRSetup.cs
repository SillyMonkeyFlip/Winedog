// WineDog XR: menu items that get a Unity project ready to play in VR on WineDog.
// Steps, in order: 1. Install WebXR, 2. Set up project, 3. Add VR rig to scene, 4. Build for WineDog.
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.PackageManager;
using UnityEditor.PackageManager.Requests;
using UnityEngine;
using UnityEngine.Rendering;
#if WINEDOG_XR_MANAGEMENT
using UnityEditor.XR.Management;
using UnityEditor.XR.Management.Metadata;
using UnityEngine.XR.Management;
#endif

namespace WineDog.XR.Editor
{
    public static class WineDogXRSetup
    {
        const string Registry = "https://package.openupm.com";
        const string WebXR = "com.de-panther.webxr";
        const string Interactions = "com.de-panther.webxr-interactions";
        const string TemplateName = "WineDogXR";
        const string LoaderType = "WebXR.WebXRLoader";

        static AddAndRemoveRequest request;
        static System.Action<bool> installDone;

        internal static bool WebXRInstalled =>
            UnityEditor.PackageManager.PackageInfo.FindForAssetPath("Packages/" + WebXR) != null &&
            UnityEditor.PackageManager.PackageInfo.FindForAssetPath("Packages/" + Interactions) != null;

        // ---------- 1. Install WebXR
        [MenuItem("WineDog XR/1. Install WebXR", priority = 1)]
        public static void InstallWebXR() => InstallCore(null);

        // done(ok) is called when the install finishes; null shows the usual dialogs.
        internal static void InstallCore(System.Action<bool> done)
        {
            installDone = done;
            // Only add what's missing. A package that's already there (embedded in Packages/, local or
            // from a registry) is kept as is, and Interactions is matched to the WebXR version you have.
            var have = UnityEditor.PackageManager.PackageInfo.FindForAssetPath("Packages/" + WebXR);
            var haveInteractions = UnityEditor.PackageManager.PackageInfo.FindForAssetPath("Packages/" + Interactions) != null;
            var add = new List<string>();
            if (have == null) add.Add(WebXR);
            if (!haveInteractions) add.Add(have != null ? Interactions + "@" + have.version : Interactions);
            if (add.Count == 0)
            {
                Debug.Log("WineDog XR: WebXR Export and WebXR Interactions are already installed.");
                if (done != null) done(true);
                else EditorUtility.DisplayDialog("WineDog XR", "WebXR is already installed. Next: WineDog XR > 2. Set Up Project.", "OK");
                installDone = null;
                return;
            }
            if (have != null) Debug.Log("WineDog XR: keeping your WebXR Export " + have.version + " (" + have.source + ").");
            AddOpenUpmRegistry();
            request = Client.AddAndRemove(add.ToArray());
            EditorApplication.update += WaitForInstall;
            Debug.Log("WineDog XR: installing " + string.Join(", ", add) + " from OpenUPM…");
        }

        static void WaitForInstall()
        {
            if (request == null || !request.IsCompleted) return;
            EditorApplication.update -= WaitForInstall;
            var ok = request.Status == StatusCode.Success;
            if (installDone != null)
            {
                if (!ok) Debug.LogError("WineDog XR: installing WebXR failed: " + request.Error?.message);
                var cb = installDone; installDone = null; request = null;
                cb(ok);
                return;
            }
            if (ok)
                EditorUtility.DisplayDialog("WineDog XR", "WebXR is installed. Next: WineDog XR > 2. Set Up Project.", "OK");
            else
                EditorUtility.DisplayDialog("WineDog XR", "Installing WebXR failed:\n" + request.Error?.message +
                    "\n\nYou can add it by hand: Project Settings > Package Manager > add a scoped registry named OpenUPM, URL " + Registry +
                    ", scope com.de-panther. Then install WebXR Export and WebXR Interactions from My Registries.", "OK");
            request = null;
        }

        // Adds OpenUPM (scope com.de-panther) to Packages/manifest.json if it isn't there.
        static void AddOpenUpmRegistry()
        {
            const string path = "Packages/manifest.json";
            var json = File.ReadAllText(path);
            if (json.Contains(Registry)) return;
            const string entry = "{ \"name\": \"OpenUPM\", \"url\": \"" + Registry + "\", \"scopes\": [ \"com.de-panther\" ] }";
            var at = json.IndexOf("\"scopedRegistries\"");
            if (at >= 0)
            {
                var open = json.IndexOf('[', at);
                var empty = json.Substring(open + 1).TrimStart().StartsWith("]");
                json = json.Insert(open + 1, "\n    " + entry + (empty ? "\n  " : ","));
            }
            else
            {
                var brace = json.IndexOf('{');
                json = json.Insert(brace + 1, "\n  \"scopedRegistries\": [\n    " + entry + "\n  ],");
            }
            File.WriteAllText(path, json);
            Client.Resolve();
        }

        // ---------- 2. Set up project
        [MenuItem("WineDog XR/2. Set Up Project", priority = 2)]
        public static void SetUpProject()
        {
            if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.WebGL &&
                EditorUtility.DisplayDialog("WineDog XR", "Switch the build target to WebGL now? It can take a while.", "Switch", "Later"))
                EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.WebGL, BuildTarget.WebGL);
            var problems = SetUpCore(out var loaderOk);
            EditorUtility.DisplayDialog("WineDog XR",
                "Project is set up for WineDog VR (WebGL template, Gamma color, gzip with fallback)." +
                (problems == "" ? "" : "\n\nStill to do:" + problems) +
                "\n\nNext: open your scene and pick WineDog XR > 3. Add VR Rig to Scene.", "OK");
            if (!loaderOk) SettingsService.OpenProjectSettings("Project/XR Plug-in Management");
        }

        // Applies every project setting; returns what's left for you to do ("" when nothing).
        internal static string SetUpCore(out bool loaderOk)
        {
            CopyTemplate();
            PlayerSettings.WebGL.template = "PROJECT:" + TemplateName;
            // WebXR Export needs Gamma color space; Linear is a common cause of a black or washed-out VR view.
            PlayerSettings.colorSpace = ColorSpace.Gamma;
            // GitHub Pages can't send gzip headers, so the game unpacks itself in the browser.
            PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Gzip;
            PlayerSettings.WebGL.decompressionFallback = true;
            PlayerSettings.WebGL.nameFilesAsHashes = false;
            PlayerSettings.runInBackground = true;

            var problems = "";
            var webxr = UnityEditor.PackageManager.PackageInfo.FindForAssetPath("Packages/" + WebXR);
            var builtInOk = webxr != null && System.Version.TryParse(webxr.version.Split('-')[0], out var v) && v < new System.Version(0, 20, 0);
            if (GraphicsSettings.defaultRenderPipeline == null && !builtInOk)
                problems += "\n• This project uses the Built-in render pipeline. WebXR Export 0.20 and newer needs URP (Universal Render Pipeline).";
            loaderOk = EnableLoader();
            if (!loaderOk)
                problems += "\n• Turn on the WebXR loader: in XR Plug-in Management, pick the WebGL tab and tick WebXR Export.";
            AssetDatabase.SaveAssets();
            return problems;
        }

        static void CopyTemplate()
        {
            var info = UnityEditor.PackageManager.PackageInfo.FindForAssembly(typeof(WineDogXRSetup).Assembly);
            var src = Path.Combine(info != null ? info.resolvedPath : "Packages/com.winedog.xr", "WebGLTemplates~", TemplateName);
            var dst = Path.Combine("Assets", "WebGLTemplates", TemplateName);
            Directory.CreateDirectory(dst);
            foreach (var file in Directory.GetFiles(src))
                File.Copy(file, Path.Combine(dst, Path.GetFileName(file)), true);
            AssetDatabase.Refresh();
        }

        static bool EnableLoader()
        {
#if WINEDOG_XR_MANAGEMENT
            EditorBuildSettings.TryGetConfigObject(XRGeneralSettings.k_SettingsKey, out XRGeneralSettingsPerBuildTarget perTarget);
            if (perTarget == null) return false;
            var general = perTarget.SettingsForBuildTarget(BuildTargetGroup.WebGL);
            if (general == null || general.AssignedSettings == null) return false;
            general.InitManagerOnStart = true;
            if (general.AssignedSettings.activeLoaders.Any(l => l != null && l.GetType().FullName == LoaderType)) return true;
            return XRPackageMetadataStore.AssignLoader(general.AssignedSettings, LoaderType, BuildTargetGroup.WebGL);
#else
            return false;
#endif
        }

        // ---------- 3. Add VR rig
        [MenuItem("WineDog XR/3. Add VR Rig to Scene", priority = 3)]
        public static void AddRig()
        {
            var msg = AddRigCore();
            if (msg != null) EditorUtility.DisplayDialog("WineDog XR", msg, "OK");
        }

        // Components that mark a VR rig, by full type name, with a friendly name for each kind.
        static readonly (string type, string kind)[] RigTypes =
        {
            ("WebXR.WebXRCamera", "WebXR"),
            ("Unity.XR.CoreUtils.XROrigin", "XR Origin (XR Interaction Toolkit)"),
            ("UnityEngine.XR.Interaction.Toolkit.XRRig", "XR Rig (old XR Interaction Toolkit)"),
            ("OVRCameraRig", "Meta / Oculus OVRCameraRig"),
            ("Valve.VR.InteractionSystem.Player", "SteamVR Player"),
            ("Valve.VR.SteamVR_PlayArea", "SteamVR CameraRig"),
            ("Valve.VR.SteamVR_Camera", "SteamVR camera"),
            ("Autohand.AutoHandPlayer", "Auto Hand player"),
            ("HurricaneVR.Framework.Core.Player.HVRPlayerController", "Hurricane VR player"),
            ("UnityEngine.SpatialTracking.TrackedPoseDriver", "camera with a Tracked Pose Driver"),
            ("UnityEngine.InputSystem.XR.TrackedPoseDriver", "camera with a Tracked Pose Driver"),
        };
        // Object names that mark a rig when the component scripts are missing (common in imported projects).
        static readonly string[] RigNames = { "WebXRCameraSet", "XR Origin", "XROrigin", "XR Rig", "XRRig", "OVRCameraRig", "OVRPlayerController", "[CameraRig]", "CameraRig", "VRRig", "VR Rig", "Player VR", "SteamVRObjects" };

        internal struct FoundRig { public GameObject root; public string kind; public bool isWebXR; }

        // Finds every VR rig in the open scenes, any kind. A rig inside another rig counts once.
        internal static List<FoundRig> FindRigs()
        {
            var found = new List<FoundRig>();
            foreach (var t in Object.FindObjectsOfType<Transform>(true))
            {
                string kind = null;
                foreach (var c in t.GetComponents<Component>())
                {
                    if (c == null) continue;
                    var full = c.GetType().FullName;
                    var hit = RigTypes.FirstOrDefault(r => r.type == full);
                    if (hit.type != null) { kind = hit.kind; break; }
                }
                if (kind == null && RigNames.Any(n => t.name.StartsWith(n, System.StringComparison.OrdinalIgnoreCase))) kind = "VR rig named \"" + t.name + "\"";
                if (kind == null) continue;
                // Climb to the rig's top object, so a camera inside a rig doesn't count as a second rig.
                var root = t;
                if (root.GetComponent<Camera>() != null && root.parent != null) root = root.parent;
                if (found.Any(f => root.IsChildOf(f.root.transform))) continue;
                found.RemoveAll(f => f.root.transform.IsChildOf(root));
                found.Add(new FoundRig { root = root.gameObject, kind = kind, isWebXR = kind == "WebXR" || root.name.StartsWith("WebXRCameraSet") });
            }
            return found;
        }

        internal static bool SceneHasRig() => FindRigs().Any(r => r.isWebXR);
        internal static bool SceneHasAnyRig() => FindRigs().Count > 0;

        // Adds the WebXR rig to the open scene; returns a message for you (null when there's nothing to say in quiet mode).
        // If the scene already has another kind of VR rig, the WebXR rig takes its place and the old rig is turned off.
        internal static string AddRigCore(bool quiet = false)
        {
            var rigs = FindRigs();
            if (rigs.Any(r => r.isWebXR)) return quiet ? null : "This scene already has a WebXR rig.";
            var guid = AssetDatabase.FindAssets("WebXRCameraSet t:Prefab", new[] { "Packages/" + Interactions, "Packages/" + WebXR, "Assets" }).FirstOrDefault();
            if (guid == null)
                return "Couldn't find the WebXRCameraSet prefab. Run WineDog XR > 1. Install WebXR first.";
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(AssetDatabase.GUIDToAssetPath(guid));
            var other = rigs.FirstOrDefault();
            var old = Camera.main;
            var rig = (GameObject)PrefabUtility.InstantiatePrefab(prefab);
            Undo.RegisterCreatedObjectUndo(rig, "Add WineDog VR rig");
            string where;
            if (other.root != null)
            {
                // Swap in for the existing rig: same spot on the floor, same facing.
                rig.transform.SetParent(other.root.transform.parent, false);
                rig.transform.position = other.root.transform.position;
                rig.transform.rotation = Quaternion.Euler(0, other.root.transform.eulerAngles.y, 0);
                foreach (var r in rigs)
                {
                    Undo.RecordObject(r.root, "Turn off old VR rig");
                    foreach (var cam in r.root.GetComponentsInChildren<Camera>(true)) if (cam.CompareTag("MainCamera")) cam.tag = "Untagged";
                    r.root.SetActive(false);
                }
                where = " in place of the " + other.kind + " rig, and turned that rig off.";
            }
            else if (old != null)
            {
                // Put the rig on the floor under the old camera, then turn the old camera off.
                var p = old.transform.position;
                rig.transform.position = new Vector3(p.x, Mathf.Max(0, p.y - 1.6f), p.z);
                rig.transform.rotation = Quaternion.Euler(0, old.transform.eulerAngles.y, 0);
                Undo.RecordObject(old.gameObject, "Turn off old camera");
                old.gameObject.tag = "Untagged";
                old.gameObject.SetActive(false);
                where = " where your camera was, and turned the old camera off.";
            }
            else where = ".";
            Selection.activeGameObject = rig;
            UnityEditor.SceneManagement.EditorSceneManager.MarkSceneDirty(rig.scene);
            LastAddMessage = "Added the WebXR rig" + where;
            if (quiet) return null;
            return LastAddMessage +
                "\n\nAnything that used the old rig or camera (player scripts, hands, UI) should now use the WebXR rig. Save the scene, then pick WineDog XR > 4. Build for WineDog.";
        }

        internal static string LastAddMessage = "";

        [MenuItem("WineDog XR/Open Setup Guide", priority = 100)]
        public static void OpenGuide() => Application.OpenURL("https://github.com/SillyMonkeyFlip/Winedog/tree/main/unity/com.winedog.xr#readme");
    }
}
