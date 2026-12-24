# WineDog

| Address | What it shows |
|---|---|
| `winedog.site` | A blank black page (or your photo, once you add it) |
| `winedog.site/1` | Sign-in, then the homepage (a clock for now) |
| `winedog.site/dev` | Your dev panel for managing accounts |

## How it fits together

```
GitHub Pages (top folder)         Cloudflare Worker (worker/)
  /        blank image              /api/login   checks email + code
  /1       sign-in + page shell  →  /api/me      sends the protected homepage
  /dev     panel shell              /api/admin/* accounts, codes, sessions, email
                                    D1 database  accounts and remembered devices
```

GitHub only hosts the page shells, so it holds nothing secret. The accounts, the codes and
the homepage content all live in Cloudflare. Someone reading the GitHub files sees only an
empty login form, and the homepage content (`worker/src/home.js`) is sent only after a
correct email and code.

When someone signs in, their device keeps a random sign-in key. They stay signed in forever
on that device until you change their code, disable or delete the account, or sign that
device out from the panel.

---

## One-time setup

### 1. Set up Cloudflare (automatic)

Double-click **`Setup Cloudflare.bat`** in the `Winedog` folder. It will:

1. Install Node.js if it's missing (it asks first)
2. Install the Cloudflare tools
3. Open your browser to sign in to Cloudflare (click **Allow**)
4. Create the `winedog` database and its tables
5. Publish the Worker (the first time, Cloudflare may ask you to pick a `workers.dev` name)
6. Ask you to choose your `/dev` admin password, and optionally paste a Resend key for emails
7. Put the Worker's address into `assets/config.js`

It's safe to run again any time, for example to change your admin password, add the Resend key,
or publish changes to `worker/src/home.js`. It skips anything already done.

<details><summary>Doing it by hand instead</summary>

```powershell
cd worker
npm install
npx wrangler login
npx wrangler d1 create winedog     # paste the database_id into wrangler.toml
npm run db:init
npm run deploy                     # paste the printed URL into assets/config.js
npx wrangler secret put ADMIN_PASSWORD
```
</details>

### 2. Publish to GitHub

1. In GitHub Desktop, click **Publish repository**, name it `Winedog`, and **uncheck "Keep this code private"**.
   GitHub Pages needs a public repo on a free plan. That's safe here because nothing secret is in the repo.
2. On github.com, open the repo and go to **Settings → Pages**.
   - Source: **Deploy from a branch**, Branch: **main**, Folder: **/ (root)**, then Save.
   - Custom domain: `winedog.site`, then Save. Tick **Enforce HTTPS** once it becomes available (it can take up to an hour).

### 3. Point WineDog.site at GitHub (Namecheap)

In Namecheap, go to **Domain List → winedog.site → Manage → Advanced DNS** and delete any existing
parking-page records. Then add:

| Type | Host | Value |
|---|---|---|
| A Record | `@` | `185.199.108.153` |
| A Record | `@` | `185.199.109.153` |
| A Record | `@` | `185.199.110.153` |
| A Record | `@` | `185.199.111.153` |
| CNAME Record | `www` | `SillyMonkeyFlip.github.io.` (your GitHub username) |

DNS changes can take from a few minutes to a few hours.

### 4. Turn on emailing codes (Resend, free)

Until this is done, the **Email code** button opens your own mail app with the message filled in.

1. Sign up at [resend.com](https://resend.com) and go to **Domains → Add domain → `winedog.site`**.
2. Resend shows some DNS records (TXT and MX). Add each one in Namecheap Advanced DNS exactly as shown,
   then click **Verify** in Resend.
3. In Resend, go to **API Keys → Create API key** and copy it.
4. Run **`Setup Cloudflare.bat`** again and paste the key when it asks.

Emails come from `noreply@winedog.site` and say: *Your code for Winedog.site is CODE*.
You can change the sender in `wrangler.toml` (`EMAIL_FROM`), then run `npm run deploy`.

---

## Everyday use

- **Add someone:** go to `winedog.site/dev`, sign in with your admin password, fill in their email,
  pick a role (Normal or Special), type a code or click **Random** (3 characters), and optionally tick
  "Email the code to them now".
- **Resend a code:** click **Email code** on their row.
- **Change a code:** click **Edit**. Changing it signs them out on every device.
- **See their devices:** click the number in the **Sessions** column. You can sign out one device or all of them.
- **Disable or delete:** disabling signs them out everywhere and blocks sign-in until you enable it again.

The admin sign-in lasts 12 hours on a device.

- **Admin role:** give an account the **Admin** role (Edit → Role). While signed in to WineDog, that
  person sees a **Dev panel** button on the home page and opens `/dev` with no password. Taking the
  role away or disabling the account closes their dev panel straight away. The password still works too.
- **Levels:** everyone goes up one level for every 5 minutes on the site. Click a name, then use
  **Add**, **Subtract** or **Set** next to Level to change it.
- **Game requests:** people ask for games on the **Requests** tab and vote. The dev panel lists every
  request with the names of everyone who voted, and lets you mark them added, not adding, or delete them.
- **Profile:** the **Profile** tab shows name, role, level, total time on the site and games played.
  It's all saved on the account (in the D1 database), not just on the device.

- **Friends and chat:** people add friends from the **Chat** tab (search by name) or by tapping someone
  under **Playing now** on the Games tab. Friends can message each other in Chat.
- **Display names:** everyone can pick their own display name on the **Profile** tab (tap the pencil). That's the
  name other people see. Two people can't have the same one. You can change or clear it in the dev panel (Edit).
- **Profile pictures, status:** set on the **Profile** tab. Status can be Online, Hidden (online but
  nobody sees what you play) or Offline. Admins have a 👑 crown everywhere. Remove a bad picture from
  the dev panel (click their name → Remove picture).
- **Draw:** the **Draw** tab is a full image editor (brushes, selections, layers, text, shapes, gradients,
  adjustments and effects). It all runs in the browser. Drawings save to the device automatically, and
  File, Save downloads a PNG/JPG/WebP or a `.wdraw` file that keeps the layers. Code is in `assets/draw/`.
- **Image Modifier:** a tab on the Draw page for quick photo edits: Adjust (brightness, contrast, warmth and more,
  plus Auto fix), Filters, Crop & rotate (straighten, square, 16:9…), Liquify (push, grow, shrink and twirl, for
  silly faces), Draw (pen, marker, blur or pixelate to hide things), and Text & stickers (meme text too). Hold
  **Hold to compare** to see the original. Save as PNG/JPG/WebP, copy it, or open it in the Drawing tab. Big photos
  are shrunk to 1600 px on the long side so it stays smooth. Code is in `assets/draw/imagemod.js` and `imagemod.css`.
- **Alerts:** the **Alerts** tab lists friend requests, messages, game request news and admin messages.
  Pop-ups can be turned off in Settings. Send someone a message from the dev panel (click their name →
  Message). Tick **Important** and they can't dismiss it; it stays on their home page until you remove it.

- **Statuses:** on the **Profile** tab people pick Online, Away, Do not disturb, Hidden or Offline, and can set a
  status line ("🎮 Gaming", up to 60 characters) that clears itself after 1 hour, 4 hours, a day, a week, or never.
  Do not disturb turns off pop-ups and incoming call ringing. Clear a bad status line in the dev panel (click their name → Status line → Clear).
- **Pictures in chat:** the picture button next to the message box (or paste, or drag a picture in) sends a picture
  to a friend or a group. Pictures are shrunk in the browser first and kept in the D1 database (table `chat_images`).
- **Messages disappear after 24 hours,** in friend chats and group chats, pictures included. A message someone has
  reported is kept until you delete it or dismiss the report in the dev panel, so you can still see what was reported.
- **Reporting:** any message or picture (friend chats too, not just groups) can be reported from its `⋯` menu. Reports
  show in the dev panel under Group chats → Reports, with the picture.
- **Voice and video calls:** the phone and camera buttons at the top of a chat call that friend or the whole group
  (up to 8 people). People get a ringing pop-up for 40 seconds; group calls then show a green **Join call** button.
  Calls can be made small to keep using the site, and have mute, camera and screen sharing. The video goes straight
  between the people in the call; the Worker only connects them (`worker/src/calls.js`, a Durable Object per call).
  On strict networks (some school wifi) a call can fail to connect. To fix that, make a free TURN key in Cloudflare
  (**Realtime → TURN → Create**) and add it with `npx wrangler secret put TURN_KEY_ID` and
  `npx wrangler secret put TURN_KEY_API_TOKEN` in the `worker` folder. The free plan covers 1,000 GB a month.

The new database tables and columns are created by the Worker itself the first time they're needed,
so nothing has to be run by hand after pushing.

## Games on public or school wifi

Many games load their files from other sites (mostly `cdn.jsdelivr.net`), which public and school
wifi often blocks. `sw.js` sends those downloads through the Cloudflare Worker instead (the `/p/...`
route in `worker/src/index.js`). If a new game uses a different outside site, add it to `GAME_HOSTS`
in both files. Cloudflare publishes the Worker by itself whenever you push to GitHub.

## Buddies (secret)

Little pixel pets that walk around every WineDog page, climb the sides and ceiling, stand on panels
and game tiles, and can be dragged, thrown, clicked and right-clicked.

- **Who gets them:** in `/dev`, open someone's account and tick **Buddies**. Only those accounts get
  the buddy code: the Worker checks first, and the code lives in `worker/src/buddy.client.js`, not in the website files.
- **The buddy page:** people with access get a **Buddies** tab in the left menu (nobody else sees it).
  Clicking the WineDog logo 5 times quickly, or typing `woof`, also opens it.
  It has the on/off switches (all buddies, and each buddy), size, how many, sharing with share codes, the buddy editor, the RPG Maker sprite converter,
  the template download and the Shimeji converter. There's also a **Buddies** on/off switch in Settings.
- **Saved to the account:** settings and every buddy someone makes are stored in the database, so they follow them to any device.
- **Changing the buddy code or the default WineDog:** edit `worker/src/buddy.client.js` or `worker/src/buddy-sprite.js`,
  then run **`Setup Cloudflare.bat`** again (or `npm run deploy` in the `worker` folder).

## Special games (Changed, Changed Special, My Furry Protogen 3, Kemopop!, Onaka Game)

Some games are only for accounts you choose, the same way as Buddies.

- **Who gets them:** in `/dev`, open someone's account and tick **Special games**. Only those accounts see the tiles,
  and only they get the game files. (It's its own switch, separate from the Normal/Special role.)
- **Marking a game:** a game folder with a file named `special.txt` in it is a Special game (run **Update Games.bat** after adding one).
- **Where the game files are:** Changed and Changed Special aren't on GitHub. They're in a Cloudflare KV store called `GAMEFILES`,
  and the Worker (`worker/src/special-games.js`) sends them only to accounts with Special games on. `Games/Changed` holds the
  engine and the page that checks the account; `Games/Changed Special` only holds its tile and opens `Games/Changed/index.html?game=changed-special`.
- **Playing:** the engine needs its own browser tab, so the Games player shows a **Play** button that opens it.
  The first start downloads the game (about 230 MB for Changed, 155 MB for Changed Special); after that it loads from the device.
  Saves stay on that device and browser.
- **Controls:** arrow keys move, **Z** confirms, **X** cancels or opens the menu, **Shift** runs.
- **Changes made for the web:** the Steam checks are removed (achievements do nothing), the title menu's
  "Changed-Special" button no longer tries to open Steam, and each game's own font is used for all text.
- **My Furry Protogen 3** (Ren'Py 8.2.1) runs right inside the Games player. `Games/My Furry Protogen 3` holds Ren'Py's
  web engine and the page that checks the account; the game itself (`game.zip`, about 265 MB, pictures turned into WebP
  to make it smaller) is in `GAMEFILES` under `my-furry-protogen-3/`. Each downloaded part is kept on the device, so the
  download only happens once. Saves stay in that browser; the ☰ button in the corner can export and import them.
- **Kemopop!** (Godot 4.6.2) uses Godot's official web engine and, like Changed, opens in its own tab. Its game pack
  (`game.pck`, about 580 MB) is too big for the KV store, so it's in the **public** GitHub repo
  `SillyMonkeyFlip/winedog-game-files` (folder `kemopop/`), and the Worker passes it to Special accounts.
  Because that repo is public, anyone who finds it can download the files; the switch only controls the site.
  The web version has **SFW mode locked on**. Starting takes about a minute, and it needs a computer (lots of memory).

- **Onaka Game** (by ねくねぎ and ぷろきし, hosted with their permission) runs right inside the Games player. Its files are one
  packed file (about 16 MB) in `SillyMonkeyFlip/winedog-game-files` (folder `onaka/`). `Games/Onaka/index.html` checks the account,
  downloads it once, unpacks it into the browser's storage and opens `/special-play/onaka/`, which `sw.js` serves from there.
  The online ranking still uses the original game's server, which blocks other sites, so it doesn't load here.

## Group chats

In the **Chat** tab, tap **+ New group**, give it a name (optional) and tick some friends. Any member can add their
own friends (up to 50 people). The person who made it is the owner: they can rename it, remove people, delete any
message and delete the group. Everyone can leave, delete their own messages, and report a message with the **⋯** button.
If the owner leaves, the person who joined earliest takes over.

Moderation is in the **Group chats** section of `/dev`: reported messages first, then every group. Open a group to read
it, delete messages, remove people or delete the whole group. **Mute** (also in each account's details, under Chat)
stops someone sending any chat messages, friends or groups, for an hour, a day, a week or until you unmute them.
Group chat members are told that admins can read group chats. Chats between two friends stay private.

The tables are created by the Worker on its own (code in `worker/src/groups.js`).

## Live rooms: Shared Canvas, Grapevine, Sniff It Out

Someone presses **Make a room** and sends the 5-letter code to friends, who type it in to join.

- **Shared Canvas** (Draw tab): everyone draws on one board at the same time and sees each other's cursors. You can undo your own lines; the host (👑) can clear the board.
- **Grapevine** (Games tab, `Games/Grapevine`): everyone writes something, the next person draws it, the next describes that drawing, and so on. Then the host reveals each vine one step at a time. The host picks a mode in the lobby:
  Classic, Speed (30 second drawings), Invisible Ink (your lines vanish while you draw), Animation (each person draws the next frame; the reveal plays the flipbook and can save a GIF),
  Memory (peek at a drawing for 6 seconds, then redraw it), Add-On (add to the drawing you get) and Story (no drawing, write the next line).
- **Sniff It Out** (Games tab, `Games/Sniff It Out`): take turns drawing a secret word while everyone else guesses in the chat. Faster guesses score more, and letter hints appear as time runs low.

The two Games tab pages share `assets/draw/live.js` with the Draw tab, plus `assets/draw/party.js` and `assets/draw/party.css`.
Rooms run in the Cloudflare Worker (`worker/src/rooms.js`, a Durable Object per room code) and only live in memory, so a room disappears a minute or two after everyone leaves.

- **Corkboard** (also on the Draw tab, no code needed): one big 200 by 200 pixel board shared by everyone on WineDog.
  Pick a pin color, tap a spot, and pin it. Everyone gets one pin a minute; admins have no wait, so they can cover up
  anything bad. Tapping a spot shows who pinned it. The board is saved for good in its own Durable Object (`worker/src/wall.js`).

## Zoomies (typing race)

**Zoomies** is in the Games list. Someone makes a race room and sends the 5-letter code; everyone types the same
passage and their dog runs across the track as they go. Each word has to be typed exactly before space moves on,
so a typo stops your dog until you fix it. The host picks Short, Medium or Long and can start again straight away.
It works alone too, for practice. Wins in a room are counted, and your best speed is kept on your device.
Races use the same live rooms as the Draw tab (`worker/src/rooms.js`, room type `race`); the page is `Games/Zoomies/index.html`.

## Videos: search, Play on site and watch parties

- **Search:** type anything in the Videos box (or paste a link as before). Results come from the Worker's
  `/api/videos/search` (`worker/src/videos.js`), which reads YouTube's own search. Click a result to play it, or **+** to queue it.
- **Play on site** (the button next to Pop out): the video shrinks into a corner of WineDog and keeps playing while you
  use other tabs, like playing a game. Drag its top bar to move it, drag its top-left corner to resize it, and use its
  buttons to change size, go back to the Videos tab, or stop. It remembers where you put it.
- **Watch parties** (the **Party** pane next to History): press **Start a watch party** and send the 5-letter code or the
  invite link (`winedog.site/1#videos/party/CODE`). Everyone sees the same video at the same moment. Anyone can play,
  pause, skip around, change speed or put on a video, unless the host ticks **Only I can control the video**. There's a
  party queue, chat and emoji reactions that float over the video. In a party, leaving the Videos tab keeps the video
  playing in the corner so you don't fall behind. Parties run in the Worker (`worker/src/watch.js`, one Durable Object
  per code, class `WatchParty`) and only live in memory.

After changing these, run **Setup Cloudflare.bat** again so the Worker gets the new search and party code (the first
time, it also creates the `WatchParty` Durable Object from `wrangler.toml`).

## Weather, Radio and Music

These tabs are in `assets/weather.js`, `assets/radio.js` and `assets/music.js` (shared bits in `assets/media-common.js`, styles in `assets/media-tabs.css`). They use free services with no keys:

- **Weather:** forecasts from Open-Meteo, rain radar from RainViewer (its free tiles stop at zoom 7, so close-up radar looks blocky), map tiles from CARTO/OpenStreetMap. The map library (Leaflet) loads from cdn.jsdelivr.net, which `sw.js` already sends through the Worker on school wifi.
- **Radio:** stations from the Radio Browser directory. Only https streams are listed, because browsers block http audio on an https site.
- **Music:** song search and 30-second previews from Apple's iTunes Search API. Full songs play through YouTube's own embedded player; the Worker's `/api/music/yt` (in `worker/src/media.js`) finds the song's video. Some music videos don't allow embedding, so the tab tries the next match and then falls back to the preview.
  - **Looks:** WineDog, Spotify or YouTube Music style (buttons at the top of the tab, saved per device). They only change the look.
  - **Transitions:** the gear button sets a crossfade (0 to 12 seconds), so songs blend into each other. In a playlist, the arrows button
    next to a song makes a custom transition into the next song: crossfade, fade out then in, or a cut, at chosen times. Saved with the playlist.
  - **Import:** Playlists → Import from a link. Works with public or unlisted YouTube / YouTube Music playlists and public Spotify
    playlists or albums (`/api/music/import`). Imported YouTube songs play that exact video; Spotify songs are matched on YouTube.
  - **Shared playlists:** open a playlist → Share makes a code (and a link). Friends join it from Playlists → Join a shared playlist and can
    add, remove and reorder songs. Only the owner can rename, delete or stop sharing.
  - **Listen together (Party):** Listen together → Start a party, then send the code or link. Everyone hears the same song at the same
    spot, shares one queue, chats and sends reactions. The host picks whether only they or everyone can play, pause and skip.
    It runs on the `MUSIC_PARTY` Durable Object (`worker/src/musicparty.js`), which Cloudflare sets up from `wrangler.toml` on the next deploy.

## Tools tab

The **Tools** tab (code in `assets/tools.js`, Worker side in `worker/src/tools.js`) has four parts:

- **Speed test:** measures ping, jitter, download and upload against the WineDog Cloudflare Worker, so it works on
  school wifi too. Past results are kept on the device.
- **Screenshot:** type a website address and a browser on Cloudflare (Browser Run, the `[browser]` binding in
  `wrangler.toml`) takes the picture. The free plan allows 10 browser minutes a day and one screenshot every 10 seconds;
  when that's used up it falls back to WordPress's free mShots service. Also takes a picture of your own screen or a tab.
- **Screen recorder:** records a tab, window or the whole screen (with tab sound and microphone if wanted) right in the
  browser, and downloads it as MP4 or WebM. Nothing is uploaded. Phones and iPads don't allow screen recording in a browser.
- **HTML viewer:** open a zip, a whole folder, a few files, or drop them on the box, and the page shows in a frame with
  its CSS, scripts, pictures and other files working (paths like `css/style.css`, `../img/a.png`, `/root.css` and
  `fetch('data.json')` all resolve). If there's no `index.html` you pick which page to show. Click a text file to edit
  it; with **Live** on the page reloads as you type. The files are put in the browser's Cache Storage (`wd-htmlview`) and
  `sw.js` serves them at `/htmlview/<id>/...`; nothing is uploaded. Zips are read in the browser with `DecompressionStream`.

## Points shop (Shop tab)

People earn points for time they spend using WineDog and spend them in the **Shop** tab on looks that everyone sees:
name colors (plain and gradient, some animated), name fonts, name glows, a badge next to the name, a frame around the
profile picture, and an animated background and floating effect on their profile card. What someone wears shows on
their name and picture in chats, group chats, friend lists, Playing now, calls, their person card and their Profile tab.

- **Earning:** 1 point a minute while the site is open, on screen and being used (mouse, keys, touch, a focused game,
  a playing video, or a call). A tab left in the background or a computer left alone earns nothing.
  The Worker checks every minute itself: extra tabs or devices don't earn faster, and there's a cap of **300 points a day**
  from time (midnight UTC). The first minute each day also gives a **daily bonus**: 20 points, plus 5 for each day in a
  row, up to 50.
- **Prices and items** are the list at the top of `worker/src/shop.js` (change a price or add an item there; its look is
  the `lk-<id>` class in `assets/shop.css`). Buying is one transaction, so nobody can be charged twice.
- **Dev panel:** click a name to see their points and **Add**, **Subtract** or **Set** them.
- The new database table (`shop_owned`) and columns are made by the Worker the first time they're needed.

## Ask WineDog (dog chat bot)

The round dog button in the bottom-right corner of the signed-in site opens a chat with WineDog. The dog is drawn with the
WineDog buddy sprites (the pixel dachshund from `worker/src/buddy-sprite.js`, sent by the Worker to signed-in people and kept in
the browser). The button and chat hide while a game or Draw is open, and move up out of the way of the bottom menu on phones,
a small call window, the chat box and the radio bar. The page is `assets/dogchat.js`; the Worker side is `worker/src/dog.js`.

- **Who can use it:** in `/dev`, open someone's account and tick **Dog chat**. Everyone else sees the button with the dog fast asleep.
- **What the dog does:** sits and blinks while waiting, and every few seconds sips its glass of "wine" (grape juice!); bobs its head
  with a thought bubble while thinking; pants happily with its tongue out while the answer types out; and lies down asleep (Zzz)
  when someone can't chat. Tap it for hearts. Press Esc or the X to close the chat.
- **Free, never billed:** it uses Cloudflare Workers AI (the `[ai]` binding in `wrangler.toml`, model Llama 3.1 8B). Cloudflare gives
  10,000 free AI units ("neurons") a day. The Worker keeps its own count and puts the dog to sleep for the whole site at 7,000
  (about 2,000 messages), and each person gets 40 messages a day. Both reset at midnight UTC. On the free Workers plan Cloudflare
  also just stops past the free amount. Change the limits at the top of `worker/src/dog.js` (keep the site limit under 10,000).
  The dev panel shows today's use under the Dog chat switch.
- **Kid-safe:** the dog is told to keep everything right for a young audience, refuse adult topics, never ask for personal details,
  and send anyone who sounds sad or in danger to a trusted adult. Chats are kept only on the person's device.

## VR mode (only on VR headsets)

Open WineDog in the browser on a VR headset (Meta Quest, Pico, or a computer with a VR headset set up) and a **VR**
button shows in the side rail, under Games. On a phone or a normal computer it stays hidden.

Pressing it opens **WineDog VR Home**, set up like a VR dashboard:

- **Library:** every game, with All, Favorites, Recent and VR games tabs and a search box. Point and pull the trigger
  (or pinch) to pick. Flick a stick to turn pages.
- **Giant screen:** a normal game plays on a huge screen in front of you. The laser is the mouse. Left stick is
  W A S D, right stick is the arrow keys, A is Space, B is Enter, X is Z, Y is X, grips are Shift.
  **Now Playing** on the dashboard has Resume, Restart, Close game, Mute, and screen size and distance.
  Only the game's canvas goes on the screen, so games made of page buttons (some word and card games) don't show there.
- **Bottom bar:** Library, Now Playing, Keyboard, the app windows (Videos, Music, Chat, Maps, Draw), game sound on/off,
  Exit VR and a clock. Press a thumbstick in to open or close the dashboard while you play, or point at the Dashboard
  button under the screen. The speaker button next to it mutes and unmutes the game (the same setting as the player's mute button).
- **App windows:** Videos, Music, Chat, Maps and Draw open as floating windows that stay up while you play or open
  other windows. They're drawn for VR, not copies of the tabs:
  - **Videos:** your queue and history, play/pause, skip, captions from the transcript, and **Dock to hand** (the window
    follows your other hand, like a watch screen). YouTube doesn't let other pages copy its moving picture, so in VR
    you get the sound, the cover picture, captions and controls, not the video itself.
  - **Music:** top songs, search, liked and recent songs, and the usual player buttons.
  - **Chat:** your friends and groups, the messages, and sending with the VR keyboard.
  - **Maps:** search a place, drag the map, stick up/down or +/− to zoom, Map or Satellite, and your saved and recent places
    (OpenStreetMap and Esri tiles, because Google's map can't be drawn in VR).
  - **Draw:** brush, pencil, eraser and fill with colors and sizes on the same picture as the Draw tab. Pull the trigger
    harder for a thicker line.
- **Grab bars:** every window, the dashboard, the keyboard and the giant screen have a bar under them. Point at it, hold
  the trigger and move your hand to put it anywhere; push the stick forward or back while holding to move it farther or closer.
  The ✕ next to the bar closes it.
- **VR keyboard:** types into the game (including its text boxes) or into the library search.
- **VR games:** real WebXR games. Put an empty file named `vr.txt` in the game's folder (or tick **VR** for it in the
  WineDog Panel) and run **Update Games.bat**. They get a VR badge and a VR games tab. Picking one leaves VR Home and
  opens the game, so its own **Enter VR** button starts it. `Games/Bubble Pop VR` is a small one to try.
- **From the game player:** the headset button next to the star opens the game you're playing on the giant screen.
- **Trying it without a headset:** open `/1/?vr=1` to show the button anyway, and `/1/?vr=0` to go back to automatic.
  Add `&vrdebug` to reach the 3D scene from the console as `WDVR.debug` (used for testing with a headset emulator).

The code is `assets/vr.js`, `assets/vr-apps.js` (the app windows) and `assets/game-hook.js` (keeps a giant screen game running while the headset is in VR).
The 3D side uses three.js and its controller models from cdn.jsdelivr.net.

## WineDog Panel (Windows app) and game categories

Open **`WineDog Panel.exe`** (it can live anywhere, like Downloads), or double-click **`WineDog Panel.bat`** in the Winedog
folder. The first time, it adds a **WineDog Panel** shortcut to the desktop and the Start menu. The exe finds the Winedog
folder by itself (or asks once). It's built from `panel/launcher` with `panel/launcher/build.sh`; rebuild it after changing the panel. It opens in its own window (an Edge app window) and has five pages:

- **Games:** search every game and game folder, rename them, pick their picture (from the pictures in their folder,
  or any picture on the computer), turn **Special** on or off (it adds or removes `special.txt` for you), move games
  into game folders, and tick which **categories** each game is in. **Add game** copies a game's folder (the one with
  `index.html`) into `Games`, **New game folder** makes a folder with `folder.txt` and a cover, and **Delete** sends a
  game's folder to the Recycle Bin. Each change runs `update-games.ps1` for you.
- **Categories:** make categories (name and emoji), pick their games, put them in order, and tick **Blocked by default**.
  A game can be in as many categories as you like.
- **People:** pick someone and set each category to **Default**, **Block** or **Allow** for them. Allow lets someone see a
  category that's blocked by default. Devs can do the same in `/dev` (click a name, then **Game categories**).
- **Tabs:** add tab presets (it asks for the icon), rename them, change their icon or delete them. Each change runs
  `update-tab-presets.ps1` for you.
- **Publish:** shows what changed in `Games` and `Tab Presets` and commits and pushes it. If git on the computer can't
  push, it opens GitHub Desktop so you can click **Push origin** there.

Categories and blocks live in the Worker's database (`worker/src/categories.js`), so they work on the site straight
away and need no publishing. Categories and People ask for your `/dev` admin password once (it lasts 12 hours).

How blocking works: if **any** of a game's categories is blocked for someone, the game is left out of their Games page,
search, Random, favorites and recently played, shows only as "a game" in Playing now and on person cards, and the site's
service worker (`sw.js`) refuses to load its page or files, even from a typed or shared address. Admin accounts skip
**Blocked by default**, but a category you Block for one of them by name applies to them too. The files are still on
GitHub Pages, so someone could reach them with the site's service worker turned off; the Games list never shows them.

- **Dog chat** is only shown to accounts with **Dog chat** ticked in `/dev`. Everyone else doesn't see the dog button at all.

The panel runs a small server on your computer only (`panel/WineDogPanel.ps1`, page in `panel/app/`). It stops by
itself a little after the window is closed.

## Changing things

- **Landing page image:** save your photo as `image.jpg` (next to `index.html`), then commit and push.
- **Homepage content:** edit `worker/src/home.js`, then run **`Setup Cloudflare.bat`** again (or `npm run deploy` in the `worker` folder).
  Keep private content there, not in the website files, because everything in the repo is public on GitHub.
  `account.role` is passed in, ready for showing Special users different things later.
- **Page styling:** `assets/style.css`.

## Testing on your own computer

```powershell
# terminal 1
cd worker
echo ADMIN_PASSWORD=test > .dev.vars
npm run db:init:local
npm run dev

# terminal 2
npx serve -l 8080
```

Then open `http://localhost:8080/dev/` (password `test`) and `http://localhost:8080/1/`.

## Security notes

- **3-character codes are short.** There are about 32,000 possible random codes, so the Worker locks an email
  for 15 minutes after 5 wrong tries, and an internet address after 20. That makes guessing slow, but someone
  determined and patient could still get in eventually. Longer codes are much safer, and the panel accepts codes of any length.
- **Codes are stored readable** in the Cloudflare database so the panel can show and email them.
  Only your Worker, behind your admin password, can read them.
- **Your admin password** exists only as a Cloudflare secret. Pick a long one.
