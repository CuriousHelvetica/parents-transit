# 爸媽出行 Sydney Trip Planner — change log

The version is shown at the bottom of the main screen, under ⚙️ 設定 (e.g. `版本 v1.9.4 · 2026-11-19`; before v1.9.4 it was at the bottom of 設定). If a phone shows an older version than the latest below, close the app fully (swipe it away) and open it again.

Numbering: bug fixes and small tweaks bump the last number (v1.2.1, v1.2.2 …); bigger new features bump the middle number (v1.3, v1.4 …).

## What the app does

**Main screen**
- 📍 你在: current suburb and street, following GPS while the main screen is open (「(位置未能更新)」 when there is no GPS, e.g. underground; tap to update).

**Planning a trip**
- Two questions, then 🔍 搜尋路線: 去哪裡? (回家, any saved station, or 🔍 其他地點) and 從哪裡出發? (家, 現在位置, any saved station, or 🔍 其他地點; already set to 家).
- The trip list starts at leave now; the time is changed on the list (see below).
- 39 saved stations (Chinese + English names) in both lists, plus 🔍 其他地點 to search any station, address or place, in English or Chinese. Chinese finds the known stations and a list of common places (airport terminals, Opera House, clubs, big shopping centres) at once, each with a short line saying what it is; anything else is found through Cloudflare Workers AI (up to 30 seconds, with an estimate on screen), which only says what was meant; the places themselves come from Transport for NSW, and are marked 「🤖 自動翻譯的結果」. 雪梨 and 悉尼 both mean Sydney. A searched destination can be saved with ⭐ 加到常去地點.
- Only public transport and walking — never cycling, driving or taxi legs. Each search asks Transport for NSW for both the fastest trips and the ones with least walking, shown together in time order.

**Trip list**
- Each card: when the first train or bus leaves its stop and how long until then (「晚上 6:21 開車 · 21 分鐘後」), the walk to it at their pace (「步行到 羅德站 約 14 分鐘」, Transport for NSW's time +40%), arrival time, 全程 from that departure to arrival, number of changes, delays, service-notice warning. Hints when the walk is longer than the time left, or a change is too tight for their pace.
- In time order (earliest departure first); a trip stays listed until its train or bus has left. Arrive-by: only trips arriving in the hour before the chosen time. At 現在, trains and buses that left in the last 20 minutes are folded under one line, 「剛開出的班次 (n) — 如已上車按此」, so someone who jumped on in a rush can still open theirs.
- Time bar: ◀ 早一點 / 遲一點 ▶ move 30 minutes (rounded to :00 or :30), ⏱️ 現在 goes back to leave now, 📅🕘 改時間及日期 picks a day and a leave-at or arrive-by time. Trips already fetched for the route are kept in memory, so ◀ ▶ show trips at once while live times refresh in the background.
- Updates automatically (every minute for trips leaving within about 90 minutes, every 5 minutes for later ones). If the times can't be refreshed, a yellow 「⚠️ 未能更新,以下時間可能不準」 warning shows.
- 🚕 改搭 Uber? 查看價錢 (always; a price guide for planned trips): opens Uber with pickup = current location and the destination filled in.

**Trip details**
- Step by step: walk / board (platform or bus stand, direction, number of stops) / get off (🔄 change or 📍 destination) / 🏁 arrive.
- Service notices translated into Traditional Chinese (Cloudflare Workers AI); station names kept as Chinese + English, other place names and Opal kept in English; English original one tap away.
- 🔊 朗讀: reads the steps aloud in Cantonese (directions in short English, as on station displays); tap again to stop.
- ⏰ 提醒我 (hidden since v1.3.3): adds a calendar event with an alarm before leaving time.
- 顯示途經車站: every stop with times; 🔔 on the stop before the one to get off at.
- From 30 minutes before departure:
  - 🗺️ 地圖指路: Apple Maps walking directions to each stop.
  - 📍 上車後按這裡:還有幾個站: GPS countdown of stops; whole screen flashes 「🔔 下一站下車 請按鐘!」 when the next stop is theirs and turns green 「📍 到站,請下車!」 on arrival. Keeps the screen on (iOS 18.4+), adapts to GPS accuracy, catches up after GPS gaps. Without a GPS signal (tunnels) or with location switched off, a yellow warning shows and the count carries on by the timetable, marked 「大約」. At the stop, a 「下一程」 button continues with the next ride. Shows 「✓ 已上車」 once the vehicle leaves; if they caught an earlier or later service on the same line, the stop times follow the real departure, and a yellow 「⚠️ 可能不是原定班次」 note asks them to check the display shows their stop.

**Settings (⚙️ 設定)**
- Opens after holding ⚙️ 設定 for 2 seconds. Colour theme (主題 1 or 主題 2), home address, frequent places (add, drag ☰ to reorder, delete in a separate mode), Cantonese voice test, restore defaults. (Reminder lead time hidden with ⏰ 提醒我.)
- Everything personal is stored only on the phone.

## History

<!-- Add new versions here (below this note), newest first:
### vX.Y(.Z) — YYYY-MM-DD
- What changed
-->

### Server — 2026-12-09, after v1.9.6 (no change to the app)
- Place search: singular and plural are treated as the same word when matching names, so 皇家植物園 (the AI says "Royal Botanic Garden Sydney") finds Transport for NSW's "The Royal Botanic Gardens Sydney". It found nothing before.

### v1.9.6 — 2026-12-09
- Chinese place search (🔍 其他地點) tries harder before giving up. If the first AI model hasn't answered after 5 seconds, the server asks the next one as well, without stopping the first, and uses whichever answers first (the others are cancelled). Each model now gets up to 20 seconds instead of 9, so the slow but capable ones can still help. A normal search is as quick as before (one request, 1–3 seconds); the worst case is about 30 seconds.
- The app now waits up to 1 minute for it (was 30 seconds): the owner prefers a longer wait to a failed search. The waiting line says 「最多 1 分鐘」.

### Server — 2026-12-09, after the v1.9.5 review (no change to the app)
- The server now runs in Vercel's Sydney region. It had been running in Washington DC (Vercel's default), so every request crossed the Pacific twice more than needed.
- A Gemini model that is given up on (too slow) now has its request cancelled, instead of carrying on in the background.
- Docs: ARCHITECTURE, SETUP, DECISIONS and the working notes now describe the Vercel server as the live one; the Cloudflare Worker is the rollback only.
- Tests: the least-walking check no longer fails late in the evening, when the trip list runs past midnight.

### v1.9.5 — 2026-12-09
- The app now uses the new go-between on Vercel, with Google Gemini for the Chinese place search and notice translation, instead of Cloudflare (`docs/MIGRATION.md`). Nothing looks different. Checked live before the switch: trips, translation, and the place search for 悉尼大學, 情人港, 寶活, 好市圍, 邦迪海灘, 動物園 (same places as before); 康縣醫院 now finds Concord Hospital (Cloudflare gave the wrong hospital), though Gemini still labels it 「康梨醫院」.
- From now on, server changes deploy by themselves when pushed: nothing to paste into a dashboard.

### v1.9.3 — 2026-11-18
- Trips with less walking. Transport for NSW gives the fastest trips by default, which can mean a long walk (Rhodes → University of Sydney: T9 to Redfern, then 31 minutes on foot at their pace). Every search now also asks for the trips with the least walking, at the same time, and both kinds go into the one list in time order, so they can choose by the walking time and changes on each card (e.g. T9 to Central + bus 423, or T9 + T3 + bus 370 with 10 minutes' walk).
- The list waits for both answers (the owner's choice: a few more seconds for a complete picture, rather than cards moving once it is shown). If the least-walking answer fails, the fastest trips show alone.
- Trip requests are now spaced at least a quarter of a second apart: with twice as many, Transport for NSW refused some (it allows about 5 a second).
- No Worker change.

### Server — 2026-12-09, after the first live checks (no change to the app yet)
- Gemini 3.8 Flash was too slow (no answer within 9 seconds), so it is now tried last; 3.6 Flash translates first.
- A translation gives each model at most 9 seconds and starts no new one after 17, so a slow model can't keep a notice waiting past the app's 20-second limit (it then shows the English, as before).
- Place search: "Concord Hospital" now finds Concord Repatriation General Hospital (a name of two or more words matches when every word is in the place's name; the place still beats the suburb).
- Place search: a place with no established Chinese name keeps its English name with the common word in Chinese, e.g. 「Concord 醫院」, instead of a made-up name.

### Server — 2026-12-09 (no change to the app yet)
- New `server/` folder: the go-between for Vercel, with Google Gemini (free tier) instead of Cloudflare Workers AI, ready for the move off Cloudflare (`docs/MIGRATION.md`). Same paths and answers as the Worker; tests in `tests/server.test.js`. The app still uses Cloudflare until the new server has been checked live.

### v1.9.4 — 2026-11-19
From a full review of the code, plus the items queued for this release.
- The version number is now at the bottom of the main screen (under ⚙️ 設定), so checking that a phone has the update no longer needs the 2-second hold. 設定 keeps the 更新紀錄 link and the map credit.
- When Transport for NSW refuses a request as "too many" (it allows about 5 a second), the app now waits a moment and tries once more, instead of that request failing. Every request to it (trips, place searches, the 📍 你在 backup lookup) is now spaced out, not only trip searches.
- Worker: the Chinese place search must name the place it found in its own usual Chinese (it had labelled Royal Prince Alfred Hospital 「康縣醫院」 because that was what was typed), and return nothing rather than guess when it doesn't recognise a name. New kinds 🦁 動物園 and 🍽️ 餐廳.
- Worker: a restaurant or café is no longer thrown out of the place search; it only comes last, so "Darling Harbour" is still never a hotel, but a restaurant she names can be found.
- Worker: if Transport for NSW can't be reached at all, the Worker now answers with a clear error the app can read, instead of failing without the headers the browser needs.
- Tests: the 「⏱️ 現在」 check that sometimes failed on slower computers now waits for the list to be redrawn.
- **Needs the Worker updated.**

### Docs — 2026-11-18 (no change to the app)
- Live check of the Chinese place search recorded in `docs/OPEN-ITEMS.md`, with the agreed next Worker change (AI must not label a wrong place with the typed words), waiting for the parents' own test.

### v1.9.2 — 2026-11-18
- Fixed (Worker): Chinese place searches still found nothing after v1.9.1. The diagnostic showed both AI models answering within seconds, but their answers were being thrown away: when an answer is JSON, Workers AI can hand it back already decoded, and the Worker only accepted text. It now accepts both, and if an answer is ever unreadable, `&debug=1` shows what came back. No change to the app's screens.
- **Needs the Worker updated again.**

### v1.9.1 — 2026-11-17
- Fixed: Chinese searches for places not on the built-in list (e.g. 悉尼大學) found nothing. The Worker took about a minute to answer, so the app gave up after 20 seconds; and when it did answer, its order put the wrong campus (bus stops at Brownlow Hill, near Camden) first.
- The Worker's place search is now one quick AI step: it says what the person most likely means (up to 3 places, each with English and Chinese names), all are looked up in Transport for NSW at the same time, and the best real match for each is kept by fixed rules (the place itself before a station or bus stop; never a hotel, car park or post office; nothing rather than a guess). It uses a fast model first (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), skips any model that takes over 12 seconds, and can be changed in the Cloudflare dashboard with `PLACE_MODEL`.
- While searching, the screen says roughly how long it takes and counts the seconds: 「🤖 正在尋找,大約要 10 秒… 已等 4 秒」. The estimate follows the last few searches on that phone. It waits up to 30 seconds, then shows the 找不到 message.
- For checking: `<worker address>/place?text=…&debug=1` (opened from the app's page) shows which model answered, how long each step took, and the AI's raw answer. `/status` also lists the place-search models.
- **Needs the Worker updated again.**

### v1.9.0 — 2026-11-16
- 🔍 其他地點 understands Chinese for any place, not just the known stations. Typing 悉尼機場 (or 雪梨機場, 機場, 飛機場) shows the three airport terminals: T2 (Virgin, Jetstar), T3 (Qantas) and T1 (international).
- New built-in list of common places, found instantly in Chinese with several spellings each: the airport terminals, the Opera House, Chatswood RSL, Club Central Hurstville, and the big shopping centres (Westfields, Chatswood Chase, Castle Towers, Macquarie Centre, Top Ryde, Rhodes Waterside, Bankstown Central, Westpoint). Each was checked against the live Transport for NSW search.
- Anything else typed in Chinese goes to the AI: it turns the name into English search words, Transport for NSW finds the real places, and the AI picks the 3 or 4 most likely ones and names them in Chinese. Hotels, car parks and post offices are left out. These results are marked 「🤖 自動翻譯的結果,請看清楚是否正確」.
- Every result shows an icon, the Chinese name, a short line saying what it is (e.g. 「醫院 · 車士活 Chatswood」), and the English underneath.
- If nothing is found, or there is no connection: 「找不到…可以試另一個名稱,或請子女幫忙輸入英文。」
- 雪梨 and 悉尼 are treated as the same word everywhere in the search.
- Tests: the 「未能更新」 warning check no longer races the fake clock against the app's 20-second request limit (it failed on faster or slower computers, not on phones).
- **Needs the Worker updated** (new `/place`): until it is pasted into Cloudflare, Chinese searches still find the built-in places and stations, and anything else shows 找不到.

### Docs — 2026-11-15 (no change to the app)
- Project notes added in `docs/`: design goals and rules, the decision log (what was chosen, the alternatives and why), how the code works, the owner's working preferences, and open items with a real-phone checklist.

### v1.8.3 — 2026-11-15
- Double-tap zoom, second attempt (v1.8.2 didn't stop it on iPhone): the no-zoom rule now applies to every element, and a quick second tap on plain text is ignored so it can't start a zoom. Quick repeated taps on buttons still work; pinch zoom still works.

### v1.8.2 — 2026-11-15
- Double-tapping no longer zooms the page (it happened by accident on the trip pages). Pinch zoom with two fingers still works.

### v1.8.1 — 2026-11-15
- A slow or long press on a button now counts as a tap. On iPhone it used to select the button's label as text, and the press was lost until a second tap (noticed on the 主題 buttons, but it applied to every button). Button labels can no longer be selected.

### v1.8.0 — 2026-11-15
- Two colour themes, chosen in 設定 → 主題 and saved on each phone. **主題 1** is new and the default: warm cream page, soft blue station tiles, green 回家, peach main buttons, delays and on-time shown as pills, in line with the app icon. **主題 2** is the look the app had until now. Colours only; nothing else changes.
- Fixed: ← 返回 on the 新增地點 or 住址 page opened 設定 in delete mode (since v1.7.0).

### v1.7.1 — 2026-11-13
- Main screen asks 去哪裡? first, then 從哪裡出發? (already filled with 家). Going home is now two taps: 去哪裡, then 🏠 回家 at the top of the list.

### v1.7.0 — 2026-11-13
- 🏠 回家 in the 去哪裡 list is always available and goes straight to the trip list. If the start is 家, it switches to 📍 現在位置 (home from where they are now); another chosen start is kept. 🚕 Uber at the bottom has home filled in as the destination.
- ⚙️ 設定 is now a small line at the bottom of the main screen and opens only after holding it for 2 seconds, so a stray tap can't get in.
- 設定 → 常去地點: reorder by dragging the ☰ handle (the list scrolls by itself near the screen edges); the ⬆️ buttons are gone. Deleting is a separate mode behind 「🗑️ 刪除地點…」, with red 「刪除」 buttons and 「✓ 完成」.

### v1.6.0 — 2026-11-13
Departure times instead of "leave home" times:
- Cards and the details page now show when the train or bus leaves its stop: 「晚上 6:21 開車 · 21 分鐘後」, in place of 「X 分鐘後出門」. Underneath: 「🚶 步行到 羅德站 約 14 分鐘」 (trips that start with a walk), then the arrival time and 全程 (from that departure to arrival).
- The extra 5 minutes added to the walk from home is gone. Every walking time is shown 40% longer than Transport for NSW's, rounded up (`WALK_SLOW` in `app.js`); no train or arrival time is changed.
- A trip stays in the list until its train or bus has left (before, it vanished once the "leave home" time passed). If the walk is longer than the time left, the card says 「⚠️ 步行需時較長,可能趕不及」.
- Tight changes: when the time between two rides is shorter than the walk at their pace, the card says 「⚠️ 轉車時間緊迫」 and the walk step 「⚠️ 轉車時間只有 5 分鐘,步行約 6 分鐘,可能趕不及」.
- 🗺️ 地圖指路 and 📍 還有幾個站 switch on 30 minutes before the train or bus leaves (「開車前 30 分鐘才可使用」).

Trip list:
- Trains and buses that just left are folded under one line, 「剛開出的班次 (n) — 如已上車按此」, with compact rows inside, so the coming trips stay in place.
- The 「更新時間 … 自動更新」 line is gone. A yellow 「⚠️ 未能更新,以下時間可能不準 (最後更新 …)」 warning shows only when the live times could not be refreshed or are more than a few minutes old.
- Coming back from a trip's details returns to the same place in the list.
- Walk badges read 「🚶14分」 instead of 「🚶15'」.

Safety and reliability (from the review):
- 📍 還有幾個站 without GPS (tunnels, underground platforms): after 45 seconds without a position a yellow 「⚠️ 沒有定位訊號 … 請留意車上廣播及顯示屏」 warning shows, and the count carries on by the timetable, marked 「大約」 and 「按時間表估計,未必準確」. 「到站」 is only ever said from GPS.
- With location switched off for the app, the countdown says so (「⚠️ 未能使用定位 …」) instead of 「定位中…」 forever.
- A one-stop ride no longer flashes 「下一站下車!」 on the platform; only once on the way.
- Changing trains: at the stop, a 「➡️ 下一程」 button (time, line, platform) continues the countdown with the next ride.
- Important service notices are listed first, so they are never among the ones cut off (3 per ride are shown).
- A trip's details page refreshes its live times every minute (a delay announced later now shows), keeping open folds open.
- A search that stalls half-way through downloading is cut off after 20 seconds, instead of 「正在搜尋路線…」 forever.
- Small grey text is larger and darker; 「顯示途經車站」, 「服務通知」 and 「英文原文」 are easier to tap.

### v1.5.7 — 2026-11-07
- 改時間及日期 fits on one iPhone screen: title beside ✕ 取消, two-line day buttons (今天 / 11月7日 (六)), 「或選擇其他日子」 beside its date box, and the summary shown on the ✓ 確定 button instead of a separate card.
- 🚕 改搭 Uber? 查看價錢 is always available, not only from 30 minutes before departure: Uber shows today's price from where the phone is, as a guide.

### v1.5.6 — 2026-11-07
- Arrive-by lists (改時間及日期 → 🏁 到達時間) now show only the trips arriving in the hour before the chosen time, earliest first, so the one that arrives just in time is in view instead of at the bottom of a 2-hour list. On a quiet line with nothing in that hour, the last trip that still makes it is shown. ◀ 早一點 for earlier ones.

### Worker update — 2026-11-07 (paste `worker/worker.js` into Cloudflare again)
- Cloudflare retires `@cf/qwen/qwen3-30b-a3b-fp8` on 20 November 2026. Translation now uses `@cf/qwen/qwen3.8-27b`, and falls back to `@cf/google/gemma-4-26b-a4b-it` (or the next in the list) by itself if a model fails.
- `TRANSLATE_MODEL` can now hold several models, comma-separated, tried first. New `/status` page shows the model order and which one answers.

### v1.5.5 — 2026-11-07
- Start and destination lists always show every place, each in the same spot (回家 now fills the first row of the destination list, like 家 + 現在位置 in the start list), so places can be found by position. The place already chosen on the other side is greyed out in its spot instead of being removed.

### v1.5.4 — 2026-11-07
- 賓士鎮站 Bankstown added to the default places (after 菲林明頓站 Flemington) and to the Chinese station names. Phones that already have their places saved don't change by themselves: add it in ⚙️ 設定 → ➕ 新增地點 (the Chinese name is filled in), or 還原預設.

### v1.5.3 — 2026-11-06
Code review fixes:
- Service notices are cleaned with a safe parser: HTML inside a notice can no longer run anything in the app.
- Trains that just left (at ⏱️ 現在) are now fetched first, so they appear one search sooner.
- The trip list no longer rebuilds itself every 15 seconds: the 「X 分鐘後出門」 lines update in place, and the page is only redrawn when something else changed (a rebuild under a finger could lose a tap).
- Two trips that share the first train but take different connections are no longer merged into one.
- Coming back to the app from another app refreshes the trip list's live times at once.
- 「更新時間」 shows when the trips on screen were fetched, not the last background search.
- Smaller memory and bookkeeping while a list stays open for a long time; unused styles removed; docs updated for the 30-minute rule.
- Automated tests added in `tests/` (`npm test`): about 140 checks across logic, main screen, trip list, details, countdown and layout.

### v1.5.2 — 2026-11-06
- Jumped on in a rush? At ⏱️ 現在 the list now also shows, greyed at the top, up to 3 trips whose train or bus left in the last 20 minutes: 「火車已開出 X 分鐘 · 如已上車,按此查看下車站」. Tapping one opens its stops and 📍 還有幾個站 as usual; its details page says 已開出 instead of 已錯過.
- 📍 你在 is now live while the main screen is open: GPS follows the phone and the suburb and street update after moving about 150 m (at most every 30 seconds). GPS stops on other screens and when the app is hidden. With no position for a minute (e.g. underground), the last place stays with 「(位置未能更新)」. Tapping it uses a fresh position.

### v1.5.1 — 2026-11-05
- Faster ◀ 早一點 / 遲一點 ▶: about 3 hours of trips after the time on screen (and 2 steps before it) are now fetched in the background, up to 3 blocks at once, so quick taps no longer wait for a search. A time that isn't in memory yet is fetched straight away instead of after the taps stop.

### v1.5.0 — 2026-11-05
- Main screen asks only 從哪裡出發? and 去哪裡? (no numbers); 🔍 搜尋路線 always starts at leave now.
- The time is set on the trip list: ◀ 早一點 · ⏱️ 現在 · 遲一點 ▶, and 📅🕘 改時間及日期 underneath. The chosen time shows above the bar, e.g. 「今天 下午 5:00 出發」.
- ◀ ▶ move 30 minutes and round to the nearest :00 or :30 (e.g. 3:40 → 4:00, 3:56 → 4:30). 早一點 is greyed out at 現在, and stepping back past now returns to 現在. For an arrive-by plan they move the arrival time.
- 改時間及日期 opens the same page as before (出發 is the default, 到達 on the right); ✓ 確定 / ✕ 取消 return to the list.
- Trips fetched for the route stay in memory, and the next step either way is fetched in the background, so ◀ ▶ show trips at once. Live times refresh after the taps stop.
- 🔁 最少轉車 / ⚡ 最快 removed: trips are listed by departure time (the badges show the changes).

### v1.4.0 — 2026-11-02
- 📍 還有幾個站 now notices when the train or bus actually leaves (GPS distance and speed) and shows 「✓ 已上車」.
- Catching a different service on the same line (one earlier or later) works: the stop times shift to the real departure, so the countdown still crosses off stops.
- If the real departure points to a different service than the card they opened, a yellow note says 「⚠️ 可能不是原定班次 — 請看月台或車上顯示屏，確認會停 (their stop)」, in case it is an express that skips their stop. Rule: a service can leave at most 2 minutes early but any amount late (live times used when known); the closest fit is picked. With no other services listed, the note shows only if they left more than 2 minutes before the card's time.

### v1.3.8 — 2026-11-02
- 🗺️ 地圖指路, 📍 還有幾個站 and 🚕 Uber are available from 30 minutes before departure, however the trip was searched (現在 or 預先計劃); earlier they show greyed out with 「出發前 30 分鐘才可使用」, and switch on by themselves when the time comes.
- Folded service notices line is now plain grey, so only red important notices stand out.
- English names shown the same size as the Chinese (slightly larger English on the big buttons too).

### v1.3.7 — 2026-11-02
- Service notices: routine ones fold away under 「⚠️ 服務通知 (N) — 按此查看」; only high-priority ones stay open (red, 重要服務通知). Trip cards say 「⚠️ 有重要服務通知」 or a quiet 「ℹ️ 有一般服務通知」. ?debug=1 shows each notice's priority.
- Walking from 家: the first walk gets 5 extra minutes (e.g. 7 → 12), so they leave 5 minutes earlier for the same bus/train.
- 🔊 朗讀: a short pause is spoken first so iPhone no longer clips the first word.

### v1.3.6 — 2026-11-02
- Header card: 爸媽出行 only (English title removed); date line 「現在 11月2日 星期一・晚上 7:30」; 📍 location moved under a thin divider with the suburb on one line and the street on the next, so long names no longer squeeze the title.

### v1.3.5 — 2026-11-02
- Main screen: title, time and 📍 location in a white card, and the three questions numbered ① 從哪裡出發? ② 甚麼時候? ③ 去哪裡?, so the header stands apart and the steps read in order.

### v1.3.4 — 2026-11-01
Reliability review:
- Network requests give up after 20 seconds (「無法連接伺服器,請檢查網絡。(連線逾時)」) instead of 「正在搜尋路線…」 forever.
- 重試 repeats the same search instead of reloading the app (keeps the chosen start, destination and time).
- A 預先計劃 time that has gone stale (or a past date) moves forward automatically.
- If iPhone refuses to save data (full storage / private browsing), the app keeps working.
- Safety net: an unexpected error shows 「出了點問題 — 按此重新開始」 instead of a frozen screen.
- 還原預設 confirmation says it also resets the home address and saved places.

### v1.3.3 — 2026-11-01
- ↺ 重新開始 button on the main screen (next to ⚙️ 設定): back to 家 / 現在 / no destination. Saved places are not affected.
- ⏰ 提醒我 and the 出門提醒 setting are hidden for now (code kept; FEATURE_REMINDER in app.js turns them back on).

### v1.3.2 — 2026-11-01
- 📅 預先計劃: for 今天, only times from the next 5-minute slot onwards (past hours and minutes not offered); other days keep the full list. Switching to 今天 moves an earlier time to the earliest available; 今天 is greyed out when nothing is left today.

### v1.3.1 — 2026-11-01
- 📅 預先計劃 opens its own page (哪一天? / 出發還是到達? / 幾點? and a summary), with ✕ 取消 (discard) and ✓ 確定 (save). Defaults to today, next round hour. The main-screen button then shows the plan, e.g. 「明天 早上 9:30 出發」; ⏱️ 現在 stays one tap.
- Fixed the 📍 現在位置 button in the start list (was half width, text cut off).

### v1.3 — 2026-11-01
- Simpler main screen: three questions, then search. 從哪裡出發? and 去哪裡? are one line each; tapping opens a full list (家 / 現在位置 or 回家, the saved places in 設定 order, 🔍 其他地點 at the bottom of both). Then 🔍 搜尋路線.
- Any saved station (or searched place) can now be the starting point, not only 家 / 現在位置.
- The starting point always resets to 家 when the app opens; a place can't be both start and destination.

### v1.2.5 — 2026-11-01
- Trip list heading shows English under the Chinese, e.g. 「家 → 寶活站」 / Home → Burwood.

### v1.2.4 — 2026-11-01
- Times now use time-of-day words everywhere (screen and read-aloud): 凌晨 (0–4), 清晨 (5–6), 早上 (7–11), 中午 (12), 下午 (1–5 pm), 晚上 (6–11 pm), e.g. 「晚上 7:30 出發」.
- 📅 預先計劃: two wheels instead of three — one hour wheel in daily order (清晨 5時 … 晚上 11時, then 凌晨 12時 … 4時) and minutes in 5-minute steps.

### v1.2.3 — 2026-11-01
- 📅 預先計劃: time is now picked with three small wheels — 上午/下午, hour, minutes in 5-minute steps — instead of iPhone's time picker with all 60 minutes.

### v1.2.2 — 2026-11-01
- 🔊 朗讀: same Cantonese voice every time — picks premium > enhanced > standard by a fixed rule, skips Apple's novelty/Eloquence voices, and loads the voice list at start-up.

### v1.2.1 — 2026-11-01
- 📍 你在: street now looked up with OpenStreetMap first (nearest road; Transport for NSW returned a nearby address on the next street), Transport for NSW as backup. Credit line 「地址資料 © OpenStreetMap」 in 設定.

### v1.2 — 2026-11-01
- 📍 你在: when no location could be found, shows a tappable 「📍 按此顯示位置」 instead of a blank space; the ?debug=1 page shows why (permission, timeout, lookup errors).

### v1.1 — 2026-11-01
- Main screen: 📍 你在 shows the current suburb (Chinese + English) and street, top right. Updated when the main screen opens (at most every 2 minutes) and when tapped; suburb only when GPS is imprecise; nothing shown if location is unavailable. Address lookup via Transport for NSW, OpenStreetMap as fallback (order swapped in v1.2.1).

### v1.0 — 2026-11-01
First complete version, built and refined over 31 Oct – 1 Nov 2026. Highlights in order:
- Core trip planner (Traditional Chinese, Transport for NSW data via Cloudflare Worker), Cantonese read-aloud, calendar reminders.
- Standard written Chinese; plan ahead (date, leave-at / arrive-by); translated service notices.
- Fixed walking legs that were really cycling/driving; only public transport + walking shown.
- Fewest-changes / fastest sort; station names protected in translations (later also Opal and unknown place names).
- 39 stations with Chinese names (incl. 卡市 (越南城)); 38 default buttons; 🔍 其他地點 search.
- 12-hour times (上午/下午); friendlier icons (🔄 / 📍); read-aloud start/stop toggle; directions read in short English.
- App renamed 爸媽出行; heart icon with matching 5-colour palette.
- 🚕 Uber price button; 🗺️ Apple Maps walking directions; stop list and live GPS stop countdown.
- Fixed iPhone time picker closing early; robustness fixes for the countdown (adaptive radius, timetable check, screen-on, resume after switching apps).
