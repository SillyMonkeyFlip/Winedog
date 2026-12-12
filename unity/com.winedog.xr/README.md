# WineDog XR

Builds Unity games that play in VR on WineDog.

Install: Unity > Window > Package Manager > + > Add package from git URL:

    https://github.com/SillyMonkeyFlip/Winedog.git?path=unity/com.winedog.xr

Or download `unity/com.winedog.xr-1.2.1.tgz` and use + > Add package from tarball.

Then pick **WineDog XR > Auto Setup (does everything)**. It runs all of these for you. **Auto Setup All VR Scenes** does the same for every scene in Assets that already has a VR rig (XR Origin, OVRCameraRig, SteamVR and more), swapping in a WebXR rig. Or run the steps one at a time:

1. Install WebXR (adds OpenUPM and installs WebXR Export + WebXR Interactions)
2. Set Up Project (WebGL template, Gamma color, gzip with fallback, WebXR loader)
3. Add VR Rig to Scene
4. Build for WineDog (builds into your Games folder, splits big files, writes vr.txt)

Needs Unity 2021.3 or newer with the Universal Render Pipeline (URP).
