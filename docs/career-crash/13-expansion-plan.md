# 13 — Business as Usual: the always-on expansion (plan v0.3)

Status: **approved by the owner on 24 Dec 2026; phases 0 and 1 are built (§13, §14).** Assesses Career Crash, Crypto
Bros, Diplomatic Incident and Broken News as things to leave running in the
background, and plans the expansion. The title is a working title.

Owner of: the always-on mode, its daily rhythm, memos, standing
orders, favours, the corner window, the shared channel and the Job Fair.

**The idea in one line:** your own company plays itself all day in a corner of
the screen, and every few minutes it asks you one question whose answer you
then watch happen.

![The corner window while you work](mockups/13-corner.webp)

---

## 1. What we have

| Show | What's strong | What stops it being a background show |
|---|---|---|
| **Career Crash** | Your own people, 66 careers, 12 arenas and bosses, story by message, HR notes. By far the most agency. | Needs a click after every fight (median **67 s**). Leave it and it stops. |
| **Crypto Bros** | Never ends, everyone sees the same fight, real market data gives it a reason to be on. | Nothing to do except follow a bro. Nothing carries over past the hour. |
| **Diplomatic Incident** | Never ends, 40 loved characters, likes that really change the fight. | One click per country per hour, and with a crowd it barely registers (§2). Nothing carries over past the hour. |
| **Broken News** | The best characters and writing we have. | A one-minute open, then a minigame. Two of 17 episodes are on air. Nothing plays by itself. |

What they share matters more than any one of them: a deterministic sim that can
join any fight in under a second, seeded scene events, gatecrashers, a live
commentator with 3,715 written lines, synthesised music and voices, a vote
service with no accounts, and an art pipeline that has delivered well over 100
characters. **The hard parts of an always-on show are already built.** What's
missing is rhythm, memory and a reason to look up.

## 2. What the measurements say

Run on 24 Dec 2026, before phase 0 (sim 0.19): 16 recorded real market hours, 5
Summit hours on sample likes, 465 career fights on Normal. §13 has the numbers
since; `pnpm balance --watch` measures them again.

| Finding | Number | So |
|---|---|---|
| **There is no calm.** Something notable (KO, explosion, raid, scene event) happens on the floors all the time. | Median gap 4–6 s; 95% of gaps under 22 s; longest 57 s | Constant noise becomes wallpaper. A background show needs quiet stretches so that the loud ones mean something. |
| **The feed is unreadable.** | About 5,100 lines an hour (85 a minute) on the Trading Floor; half are rated top importance | Cut to a dozen a minute, and rank them. |
| **One joke eats the feed.** Six choke-hold lines each come round about 240 times an hour. | About 1,400 an hour, 28% of the feed | Rate choke holds lower and add a cooldown per joke. |
| **A first like can hurt.** When the rest of the field is well liked, a country's first like takes it from "abstained" (−2.0) to the bottom of the scale (−3.0). | Level 7 → level 1, in 288 of 288 cases tried; in the case traced, it took between 10 and 20 likes to get back to where it started | A bug. Zero likes must never beat one like. |
| **One like barely registers in a crowd.** | +0.01 on a −3…+3 scale at 120 likes, under a tenth of a level | Fair for power, poor as the only thing a viewer can do. |
| **Suspense on the Trading Floor is fine.** | The 5-minute leader wins 9 hours in 16; winner's median margin 13% | Leave the balance alone. |
| **Career mode would burn out.** | 48 ladder stages × 67 s = under an hour if it simply played itself | Autoplay alone isn't the answer. It needs a slower clock (§4). |
| **A hidden tab goes dead.** Fights, feed and sound effects run on the page's animation loop, which browsers pause. | Feed frozen for as long as the tab was hidden | Needs a corner window and a sound-only mode (§6). |
| **A small window shows no fight.** | At 420×260 the ticker fills the window and the stage is below the fold | Needs its own layout. |
| **Grudges go nowhere in career mode.** They are saved after every fight, but each stage generates new opponents, so a rival is only met again on a retry; grudges between teammates have no effect; and no career screen shows any of it. | — | The cheapest source of long stories is half built. |

Not measured: battery and CPU on a real laptop (this ran on a machine without a
GPU), and real viewers. The Summit suspense figures come from too few hours to
judge.

## 3. Principles

1. **Leave it alone and it's still good.** No answer is an answer. Every
   question shows what happens if you're busy, and that outcome is never a
   punishment.
2. **Choices change what you watch, not a number.** Every choice changes at
   least one of: **who** is on, **where**, the **house rule**, who **visits**,
   or what someone **feels** about someone. If it only changes a stat, cut it.
3. **Say why.** When a choice pays off, the screen says so: "Because you gave
   Juma the corner office".
4. **Quiet, cue, peak.** Long calm stretches, a sound that means "look up", then
   something worth looking up for.
5. **No fear of missing out.** Closed means closed: the office shuts, nothing is
   lost, no streaks, no daily chores.
6. **House rules stay:** deterministic, no accounts or tracking, no typed text,
   nothing for sale that changes a fight, comedy without cruelty.

## 4. The main act: your office

### 4.1 The day: 25 minutes on, 5 minutes loud

A day lasts half an hour, which happens to be one pomodoro: calm while you work,
loud when you take a break.

| Minutes | Block | On screen | Attention |
|---|---|---|---|
| 0–1 | **Clock in** | Staff arrive; today's poster for the Big Meeting | Glance |
| 1–24 | **The shift** | Your staff at work in this week's arena. Small scuffles, a visitor at lunch, a scene event now and then. One look-up moment every 45–90 s. | Background |
| 5, 12, 19 | **Three memos** | One question each, open for 3 minutes (§5.2) | One click, or none |
| 24–25 | **BSN bulletin** | Brock and Philippa report what really happened today and preview the fight | Listen |
| 25–29 | **The Big Meeting** | The ladder fight your choices set up: line-up, room, house rule, guests | Watch |
| 29–30 | **Clock out** | Result, who's happy, who isn't | Glance |

![The Big Meeting, full window](mockups/13-big-meeting.webp)

### 4.2 The week and the season

- **A four-day week** ("It's our only benefit"). It fits the ladder exactly:
  four stages per arena, with the boss on day four.
- **A season is four weeks:** 16 days, 8 hours of show. The 12 arenas make three
  seasons, so today's ladder lasts **24 hours** instead of one.
- **Seasons end with an Annual Review:** awards, one retirement to the Hall of
  Fame, one poaching, and you pick next season's house rule.

### 4.3 Staff who remember

What makes people leave a show on is caring who's in it. Extend what exists:

- **Grudges and friendships that matter.** Career mode already keeps the scores.
  Show them in two words ("wants Juma gone"), let them act between teammates
  too, and let them pick targets, banter and who revives whom.
- **Rivals who recur.** A few named opponents come back across a season instead
  of a fresh team every stage.
- **People leave and come back.** Someone you let go turns up at a rival firm
  in next week's Big Meeting, with your old secrets.
- **A company history** the bulletin and the feed can quote: "the third fire
  drill this week".

## 5. Agency: four sizes of effort

| Size | What | Effort | How often |
|---|---|---|---|
| **Standing orders** | Style (*play safe, put on a show, settle scores*), money (*save, snacks first, temps first*), visitors (*open door, by appointment, nobody from crypto*). They answer for you when you're busy. | Set once | — |
| **Memos** | One question, two or three answers | 1 click | 3 a day |
| **Favours** | Make something happen *now*: coffee round, fire drill, let the goose in. Three stored, one back every 8 minutes, so a busy viewer returns to a full set. | 1 click | Whenever |
| **Management** | Hiring, skills, perks, line-up: all of today's career mode | Minutes | When you feel like it |

### 5.1 The rule for a memo

Each answer says what it leads to on the card, and pays off on **two of three
clocks**: now (within a minute), today (in the Big Meeting), later (another day).

### 5.2 First twelve memos

| Memo | Answers | Now | Today | Later |
|---|---|---|---|---|
| Who gets the corner office? | A · B · the printer | Loser storms off | Loser calls out the winner | Grudge |
| Where's the meeting? | Office · car park · the client's | — | Arena and hazards | — |
| Gavin wants to "add value" at lunch | Let him in · Reception will handle it | He walks on, or gets walked out | Joins a side if fed | Bros post about you |
| Theme for the day | Casual · Fire safety · Bring your pet | Props and critters change | House rule | Vote repeats it |
| A rival wants your best fighter | Match the offer · Let them go | Cash or a farewell post | One fewer on your side | They return as a rival |
| Two people won't share a desk | Mediate · Seat them together · Garden Leave | Scuffle, or none | Who's in the line-up | Friendship or grudge |
| The temp has ideas | Hear them out · Back to the photocopier | They try one, badly | Temp is upgraded, or furious | A free hire |
| BSN want to film here | Yes · Only my good side · No | Bev arrives with a camera | Crowd props, a photobomb | Brock quotes you |
| Budget: one thing | Snacks · Mats · A louder bell | Prop appears | Healing, softer falls, or pumped | — |
| Delegation is in the building | Welcome · Neutral · Hide | A delegate visits | Guest fighter | Their country's boost |
| Someone let a goose in | Keep it · Rehome it | Goose | Goose | Goose |
| Employee of the day | A · B · nobody | Trophy prop | Winner starts pumped, and a target | Ego |

Three memos a day makes **48 a season**. Twelve is enough to test with; 48 means
a full season with no repeats.

### 5.3 How it stays deterministic

A choice is an input with a tick, stored with the fight (`orders: [{tick, kind,
target}]`) and applied by the sim on that tick, the way the endless floors
already take scheduled scene events. The same seed and the same choices replay
the same day. House rules use the battle input's `modifiers` list, which exists
and is unused.

## 6. Watching it

- **Corner window.** A small always-on-top window with its own layout: stage,
  one caption line, the memo. [Document Picture-in-Picture](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)
  works in desktop Chrome and Edge, and in
  [Firefox from version 151](https://groups.google.com/a/mozilla.org/g/dev-platform/c/ZYhF7VNXwQU).
  Safari and phones don't have it: Safari gets a small ordinary window, phones a
  full-screen mode.
- **Sound that means something.** Three cues and no more: a memo has arrived, the
  Big Meeting is starting, somebody big went down. Fights in the shift are
  quieter than those in the meeting.
- **Sound only.** With the tab hidden the day carries on under a slow timer, with
  music, the three cues and the bulletin.
- **"While you were working."** Look back after ten minutes and you get three
  lines and one replay, not a log.
- **Captions, not a feed.** One line at a time, replaced every 5–8 seconds.

The format has a precedent. *Rusty's Retirement*, a farm that sits along the
bottom of the screen while you work, sold
[around 550,000 copies](https://www.gamesradar.com/games/simulation/where-eric-barone-used-his-indie-bucks-to-buy-a-proper-pc-creator-of-stardew-valley-inspired-hit-rustys-retirement-says-hes-got-the-same-usd1-000-rig-after-selling-half-a-million-copies-weve-literally-done-nothing-else-differently).
And [*Blaseball*](https://en.wikipedia.org/wiki/Blaseball), a simulated league
nobody controlled directly, was shaped by letting its fans vote on the rules.

## 7. The other shows

They become channels in the same window, on one row of buttons, and they turn up
in your office.

| Channel | Change |
|---|---|
| **Trading Floor** | The crowd votes each candle's **house rule** (low gravity, no chairs, the bear stays). The market still decides who's strong; the crowd decides what happens to them. Never a vote on a coin. |
| **Summit Hall** | Fix the first like. Add the same house-rule vote. Weekly and monthly tables, so likes add up to something. |
| **The Job Fair** *(new)* | An endless brawl of **all 66 professions**, powered by people backing their own job. "Nurses need you." It's the one floor that uses our own cast, it needs no new fighters, and it runs on the Summit's lobby, votes and share links. Everyone has a job to defend. |
| **Broken News** | The daily bulletin, written from templates and what really happened, under the cast's voice rules. Weekly episodes stay as specials, offered in the break. |

A crowd vote needs a crowd. With three viewers one click decides everything,
which is fine for a house rule and is why your own office comes first.

## 8. Phases

Sizes compare with work already done here.

| # | Phase | What ships | Size | Done when |
|---|---|---|---|---|
| **0** ✓ | **Put right** | First-like bug; feed cut and ranked; choke-hold cooldown; grudges and friendships shown on the staff screens; `pnpm balance --watch` reporting §2's numbers on every run | Small | No line more than 6 times an hour; one like never lowers a score |
| **1** ✓ | **Leave it on** | Corner window and small layout, captions, three cues, sound only, "while you were working", for both floors and career fights; "keep going" in career mode, stopping before bosses | About the Broken News block-out | 30 minutes untouched with no dead end |
| **2** | **The day** | Your office on the 25 + 5 clock, 12 memos, standing orders, favours, the Big Meeting | About career story phase 1, plus sim work | Same seed, different answers: a visibly different Big Meeting every time |
| **3** | **People** | Friendships, rivals, leavers who return, the BSN bulletin, seasons and the Annual Review, 48 memos | About career story phases 2 and 3 | A viewer can name someone on their staff and what they want |
| **4** | **Channels** | The Job Fair, house-rule votes, one channel row, weekly tables, visitors between shows | About Diplomatic Incident phases 1 and 2 | One like or vote seen on screen within 5 minutes |
| **5** | **Reach** | Stream overlay, clips, share cards, country and job pages (09 §8, mostly designed) | About one Incident phase | — |

**Stop and look after phase 1.** Give it to five people for an afternoon. If they
close it within ten minutes, fix the pacing before building phase 2.

**The riskiest piece** is the calm shift in phase 2. The sim knows how to fight
and nothing else; staff who potter about at their stations until something sets
them off are a new behaviour. Phase 2 starts with a prototype of only that. If it
isn't funny, the fallback is a floor with two or three seats, which the lobby
already supports.

## 9. How we'll know it works

| Test | Target |
|---|---|
| **Leave-it test** (automated): 30 minutes, no clicks | No stall; a look-up moment every 45–90 s in the shift, at least every 10 s in the meeting |
| **Fork test** (automated): same day, each answer in turn | Cast, room, rule or guest differs every time; an answer sold as helping wins at least 10 points more often |
| **Repeat test** (automated): one hour of captions | No line more than 6 times |
| **Glance test** (people): look for five seconds at a random moment | Can say who's winning and what's at stake |
| **Afternoon test** (people) | Still open after an hour; answered at least a third of the memos |

No tracking is added. The automated tests are possible because every day replays
exactly.

## 10. What this changes in earlier decisions

- **12 §1** says replies colour lines, never outcomes. Messages keep that rule;
  memos are the place where a choice has consequences.
- **08 §14** says nothing a viewer does changes the Trading Floor. House-rule
  votes would. Coins still can't be backed.
- **12 §11.5** (no betting on the live market) stays.

## 11. Not doing

Betting of any kind, chat or typed names, live multiplayer, paid advantages, an
AI writing jokes at run time (every line stays written and checked), or a fifth
separate site.

## 12. Decisions for the owner

1, 2 and 4 were agreed on 24 Dec 2026. The rest go ahead as recommended unless
the owner says otherwise.

| # | Question | Answer |
|---|---|---|
| 1 ✓ | Your office first, or the shared channel first? | **Your office.** Full agency with one viewer, no server, and it works in the single-file build. |
| 2 ✓ | The 25 + 5 day? | **Yes.** It gives the show a job in someone's working day. |
| 3 | Does the office run while the page is closed? | **No.** Simpler, and nobody comes back to losses they didn't see. |
| 4 ✓ | House-rule votes on the Trading Floor? | **Yes,** on rules only. |
| 5 | The Job Fair as the next spin-off? | **Yes,** in phase 4. |
| 6 | Title: *Business as Usual*, *The Long Shift*, *Always Hiring*, *On the Clock* | *Business as Usual*, at `/live` |

## 13. As built (phase 0)

| Piece | State |
|---|---|
| Feed desk | `packages/commentary/src/feed.ts`. One `FeedDesk` per floor page, outliving the 5-minute fights: 6 s between lines, 3 s for the biggest news, and every joke rests 10 minutes. The bells, liquidations, your own likes and news of whoever you follow always go out. Career fights don't use it: a one-minute fight can call everything. |
| Ranking | Choke holds are no longer top importance, in career fights too. |
| More lines | 70 new ones where the pools ran dry: knockouts (6 → 24), liquidations, re-listings, walk-ons, exits, bells. |
| First like | `scoreLikes`: a country without likes scores −2, or what its first like would score if that is lower. Tested: one more like never lowers a score (09 §5.2). |
| Grudges and friendships | On the Squad rows and in the Personnel File. A save now keeps the last six opponents each person holds a grudge against, by name, job and company (`game-rules/src/ties.ts`); older saves start collecting with their next fight. What they *do* is still as in §2: that's phase 3. |
| `pnpm balance --watch` | §2's numbers for both floors and career fights (`PIPELINES.md` §4). Fails if a joke comes round more than 6 times in an hour. |

Now is 3 hours of each floor with the page's own lines counted in. Before is §2's
16 hours for the Trading Floor and 2 hours for the Summit, commentary only.

| | Before | Now |
|---|---|---|
| Feed lines a minute, Trading Floor · Summit Hall | 85 · 83 | **11.4 · 11.6** |
| Same joke in an hour, at most | about 240 · 167 | **6 · 6** |
| Choke holds, share of the Trading Floor feed | 28% | **5%** |
| Knockouts that get a line | nearly all, lost in the flood | 41% · 33% |

The Summit's balance didn't move (`--incident`, 24 hours): the most-liked country
wins 38% of hours, before and after.

## 14. As built (phase 1)

Works in both floors and in career fights. Code: `apps/client/src/watch/`.

| Piece | State |
|---|---|
| Corner window | 📌 in each show's controls. Document Picture-in-Picture where there is one (Chrome, Edge, Firefox 151+), a small ordinary window in Safari, full screen on phones (`corner.ts`). The same stage moves over, mid-fight, and back when the window closes. Its layout: stage, where we are, one caption, and at most one thing to decide. At most two speech bubbles at a time, about 30 frames a second. |
| Captions | `CaptionDesk` (commentary package). A line stays 5 s at least and 8 s at most; bigger news may cut in after 2 s. With nothing to say, the strip shows who's winning. |
| Three cues | Something for you (doorbell), the big one is starting (fanfare), somebody big went down (three steps and a thud). In the background only these ring, each at most every 20–25 s and never two within 5 s; the fight itself drops to about a third of its volume (`cues.ts`). |
| Sound only | With the tab hidden a show carries on ten times a second for as long as its sound is on, on timers browsers don't slow (`heart.ts`, `metronome.ts`). Hidden and silent, it rests; the floors catch up when you look. |
| While you were working | After ten minutes away (tab hidden, or in the corner): three lines and one replay, the moment most people went down at once, with the camera on the biggest group (`Recap.tsx`, `moment.ts`). The floors tell this hour, career mode this run. |
| Keep going | 🔁 in career fights: results collected, 9 s to take them in, next fight. Off until pressed, and off again when the page closes. The ladder waits for you before a boss and after three losses in a row on a stage. |
| Friendlies | New, not in the plan: while the ladder waits, the team plays "team-building" fights that save nothing, so there's always something on. One question stays in the corner till you answer it. |

Put right on the way: action replays stopped after "Next fight" until the new fight
passed the point the old one had reached; the speed button could say 2× over a 1×
fight; muting a floor didn't mute its bells and stings; both floors worked out every
earlier candle of the hour again at each new one; the spotlight of an action replay
went dark near the edge of the stage; speech bubbles open during a resize stayed on the
stage for good; reloading in the middle of a career
fight showed "No replay selected".

The leave-it test (§9): each show for 31 minutes in real time, in the corner, page
hidden, no clicks. Both floors started at 21:45 so they crossed the closing bell and
the hour.

| | Trading Floor | Summit Hall | Career |
|---|---|---|---|
| Stalls · page errors | 0 · 0 | 0 · 0 | 0 · 0 |
| Captions shown (different ones) | 344 (318) | 346 (328) | 405 (169) |
| Longest without a new caption | 38 s, the closing bell | 37 s, the closing ceremony | 8 s |
| Longest silence | under 1 s | under 1 s | 9 s, between fights |
| Memory, start → end | 47 → 42 MB | 50 → 33 MB | 23 → 33 MB |

The career run is worth a look before phase 2: a new team on normal, left alone, won
two, lost three in a row at stage 3 after 8 minutes, and played friendlies for the
other 22. Nobody spends skill points or shops while you're away.
