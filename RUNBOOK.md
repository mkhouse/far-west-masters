# FWM platform runbook

Operating instructions for the Far West Masters texting and results system.

**Who this is for:** whoever is running the system — not necessarily whoever built
it. If you have inherited this and nobody handed you context, start here.

The whole point of this system is that it should not depend on one person. If you
find something here that is wrong, out of date, or that you had to work out for
yourself, fix it in this file. That is not overhead; it is the job.

---

## What this is

Two things sharing one database:

- **Texting** — sends SMS to members via Twilio, with a consent rule that some
  members cannot receive bulk messages until an intro text has gone out.
- **Results** — imports race results, computes class ranks, race points, season
  standings and cup results, and publishes them.

Race scoring is not improvised: the engine reproduces every result FWM has published
since 2009, verified against the club's own archive. If a number looks wrong, that
history is the first place to check — see
[migration/scoring-history.md](migration/scoring-history.md).

## Accounts and access

| Service | What it holds | Who has access |
|---|---|---|
| Supabase | The database — members, results, messages | **TODO: list owners** |
| Twilio | The SMS number and A2P registration | **TODO** |
| Vercel | Hosting — team "Far West Masters", project `far-west-masters-web` | **TODO** |
| GitHub | The code | github.com/mkhouse/far-west-masters |

> **Action outstanding:** each of these should have **at least two owners**, or be
> held on a club-owned email rather than a personal one. A system that only one
> person can log into has the same problem this project exists to solve.

### Officer accounts in the app

Signing in and being allowed in are separate. Access requires a row in the `app_users`
table. Roles: `admin`, `processor` and `race_day`; what each can do is under **Account types** on the
officers page. Give `processor` unless someone genuinely needs to manage other people's
access.

**Everything is at https://fwm-apps.mkinthehouse.com/admin/officers** (admins only):

* **Invite.** Find them by name, or type an email; then role and why. Their member record
  is linked by email when they first sign in, so inviting a different address means their
  texts are logged under it instead of their name. The form says which it will be. The app does not email them: tell them to sign in at
  https://fwm-apps.mkinthehouse.com/sign-in within 7 days, with exactly that address.
  Access is created when they do, and they never see a refusal.
* **Revoke** an invitation nobody has claimed. After 7 days it stops working anyway.
  Inviting again starts a new 7 days.
* **Change a role** or **remove access**. Both take effect the next time that person
  loads a page. Messages they sent stay in the log under their name.

Nobody can change or remove themselves, and the last admin cannot be changed or removed.
The database enforces both (migration 0038), so they hold in the SQL editor too. To hand
over, invite the new admin first, then have **them** remove you.

**View as**, under Account types, shows an admin what another account sees. It is
enforced, not cosmetic: what that account is refused really is refused. It only lowers access,
ends after an hour, on **Exit**, or on signing out, and **texts are refused** meanwhile,
including the intro text that deciding an opt-in sends. Anything else changed is real.
A processor's Admin page lists every screen they can open. While viewing as race day
messaging, add `?preview=YYYY-MM-DD` to see a race day; an official cannot. To see the app signed out, use a
private window.

**A locked account** cannot be changed or removed: not on the page, not by SQL, not by
deleting it in Supabase (migration 0040). The officers page says which is. It is turned on
and off only in the SQL editor:

```sql
update app_users a set locked = false
from auth.users u where u.id = a.user_id and u.email = '<their address>';
```

Do that first, as its own statement, if a locked admin hands over, or **at once if their
mailbox is compromised**: no admin can remove them from the page until it is off. So more
than one person needs access to the Supabase project.

**Race day messaging** (`race_day`) is for officials. It has one page,
https://fwm-apps.mkinthehouse.com/race-day, which works only on a day somebody races
(Pacific), and can text that whole weekend, any day of it, or one race. On any other day it
says why not and when the next race is. The server checks the day and the races again as it
sends. The page is given counts, never names or numbers, and the role is refused by every
other page and action: `requireAppUser()` means processor or above unless told otherwise.
Sends are logged under the official's name, and replies go to the default number, as with
Quick compose.

A race marked canceled is left out, so if a day's only race is canceled the page closes.
Text people before marking it, or have a processor send it.

**Every change is recorded** in `app_user_changes`, with who made it and when; the page
shows the latest 20. Changes made in the SQL editor appear as "Somebody outside the app".
Nothing in the app can edit or delete that record.

**Why an invitation makes an account straight away.** The address is the credential: if
the account were left until first sign-in, a stranger could register the address first.
The account has no password, so the only way in is a link sent to that mailbox, and only
that account can claim the invitation. If someone had already registered the address
without confirming it, their account is deleted and replaced. If it was confirmed, for
instance a former officer, its password is changed and its sessions end.

If someone reports "Not authorized" or "This page couldn't load" despite being invited,
check that they used the address you invited, and that it was within 7 days.

**If the page cannot be used** (no admin can sign in), `supabase/invite-officer.sql` is
the fallback. Its instructions are at the top. Put real addresses in the SQL editor, not
in the file: this repository is public. `supabase/grant-officer.sql` and `grant-admin.sql`
give access directly to somebody who already has an account.

#### Public sign-up is off

Turned off on 29 November 2026, in two places: `shouldCreateUser: false` in
`web/src/app/sign-in/actions.ts`, and **Allow new users to sign up** at
https://supabase.com/dashboard/project/onudczzsjwqbclatpxep/auth/providers. Leave the Email
provider there **on**: sign-in links use it. Inviting somebody still makes their account.

This has nothing to do with the opt-in form for texts, which uses no accounts and stays
open to anyone, including out-of-region racers.

Tested first against a local copy of Supabase Auth: existing officers and newly invited ones
could sign in, and everyone else was refused. On the day, one of the four officers had
signed in again before it was turned off.

If an officer is locked out, check the address on the officers page. If that is right, look
in Supabase's auth logs. Turning the setting back on does not by itself send a link to an
address with no account, because the form no longer makes one.

The sign-in page says "Check your email" whether or not the address has an account. One
difference remains: asking twice within a minute may give a "wait" message, only
for an address that has one.

## Regular operations

### Before the season

1. Import the season's membership from AdminSkiRacing — see **Importing membership**.
   Until that is done nobody counts as a current member, which is correct but means
   the directory shows last season until it happens.
2. **Import the schedule** — see below. This creates the season and its races, and
   marks which ones do not count toward standings.
3. **Set the season's scoring rules** (best-N, points scale, age groups). The import
   deliberately does not do this. Nothing scores correctly until it is done, and the
   schedule screen says so while `best_n` is 0.

   There is no screen for it yet; it is a migration against `seasons`. The club
   publishes the rules each year at
   `resources.farwestmasters.org/faq/<year>/Season-Scoring-and-Open-Class.pdf` —
   see migration 0033 for 2026-2027, which records where every figure came from.

   **best-N is `ceil(0.75 x races)`, counting only races where
   `counts_toward_standings` is true.** For 2026-2027 that is 17 of the 21 in the
   schedule — the four FIS Masters World Cup Finals races at Big Sky are not Far
   West division races — giving a best-13. Taking 21 would give 16 and quietly
   wrong standings, so check the flag rather than the row count.

   **Do not copy the points scale out of the PDF**, which elides the middle of
   the list. Use `WC_POINTS_SCALE` in `results-engine/src/types.ts`, measured
   from FWM's own published standings.

   Two things the rules allow that this system does not model: the
   minimum-starts requirement may be waived for racers 70 and over, and the
   awards committee may waive it individually for injury or illness. Both are
   judgements, and neither is recorded anywhere here.
4. For each race, add the **live-timing race id** at **/admin/live-timing**. The
   screen looks it up from the date and venue and shows the race name and start
   time it matched, so you confirm rather than transcribe. The schedule import
   never touches these.

   **There is no deadline to hold live-timing to.** A race may appear some days
   ahead or only a day or two before, and the file for a date exists and is empty
   long before it has anything in it. Melissa, 2026-11-27: "even if it's not
   available Monday it might still be available Tuesday. I'd worry if it's not
   there the day after registration closes." Missing before then is ordinary.

### Importing membership

**/admin/membership.** Membership lives in AdminSkiRacing — a lapsed member becomes
active by joining there, with its own fee — so this system imports the answer rather
than keeping one of its own. It had been keeping one, badly: measured against the
2025-2026 export, 63 people carried the wrong status.

**Download the Race Roster from ASR, upload it, type the season, review, apply.**
The preview writes nothing.

**The button says Race Roster; the file saves as `EventRoster<id>.csv`.** Both names
are right, which is why this used to say only one of them. **Not `Race File`**, the
button immediately beside it — that export has no `Cell Phone` or `Email` column and
the import refuses it with a message saying so. Checked against the 2026-2027 export
on 27 November 2026: Race Roster carries all six required columns, 116 rows, every
phone number parsing.

**Import it again every few weeks through the season.** People join all winter, and
each download is the whole list rather than just the new names, so re-importing is
safe and changes nothing for anyone already in. Between 15 October and 1 April the
app says so if the last import is more than two weeks old, with a banner on the
members directory and the compose screen. Nobody sees a banner if nobody opens the
app, so that is a reminder rather than a guarantee.

**Membership renews annually and lapses on 1 September.** Nothing runs and nothing is
reset: membership is a row keyed by season, so on that date nobody holds one for the
new year and everybody is correctly not-a-member until they renew. From then until
the first import, the directory shows the previous season's memberships with a note
saying which year it is showing, rather than looking inexplicably empty.

What the preview tells you, and what to look at:

| | |
|---|---|
| **Memberships added** | Expected to be everyone on a first import, and a handful on later ones |
| **People not in the club yet** | Listed by name, and created when you apply. Read these — a misspelling here becomes a second record for one human |
| **Gaps filled** | Missing phone, email or USSA numbers filled in from ASR. Only blanks |
| **Where ASR differs** | Listed and **left alone**. Email was collected through the opt-in form long before ASR was imported, so what we hold is often the member's own answer. ASR's version is kept in `asr_email` / `asr_phone` if you want it |
| **Absent from this file** | Held for the season but missing from the export. **Left alone.** Usually a refund or a correction in ASR, which is not something an import should decide |

**Nothing already on file is ever overwritten** — not email, not phone, not the USSA
number. The import fills gaps and reports disagreements; deciding between two values
is a judgement, and often ours is the member's own answer. Changing a USSA number in
particular can detach somebody from their own race history.

**Nothing medical or residential is imported.** The export carries allergies —
including insurance and patient record numbers for at least one member — plus
emergency contacts and home addresses. Those are not read at all.

### Importing the schedule

**/admin/schedule.** Reads the schedule the club publishes and turns it into races.
Two sources, same content: the copy in this repository under
`archive/<season>/schedule/`, or farwestmasters.org directly.

**Preview first — it writes nothing.** Then Apply.

**What is already on file** is at the top of this screen, by weekend, with entries and
status. The same list is folded at the top of **/admin/results**, which processors can open.

The published page lists race *weekends*; `races` holds one row per race. That
expansion is the whole job, so **the preview lists every race it would create rather
than counting them**. A count of 19 looks fine either way; "2 races at Sugar Bowl"
when you know there were four does not.

**Re-run it whenever the schedule changes.** The screen says *"this page has changed
since it was last imported"* — exact, not time-based, because the schedule lives in
this repository and editing it is a commit.

What it will never do, and why:

| | |
|---|---|
| **Delete a race** | Results hang off races. A page dropping a row is not evidence a race did not happen. Listed and left alone |
| **Change a race that has results** | That is a published standing being rewritten, and the parity harness checks those against every result since 2009. Held for you to do by hand |
| **Touch `live_timing_id`, `usssa_race_code`, `notes`** | All hand-entered, none recoverable from the page |
| **Apply an empty parse** | A restructured page and "every race was removed" look identical from here, so an empty result is refused rather than obeyed |
| **Guess which day a race is on** | Some rows say only "four disciplines across seven days". Those are listed for manual entry. Refusing costs one manual entry; guessing wrong costs a season of standings |

**Statuses come from the page's own row classes** — `canceled`, `completed`,
`out-of-region`. Note that `out-of-region` is not geographic: the 2025-26 Mammoth
Nationals carries it, and it means the race does not count toward FWM standings.

**A wrong year is caught automatically.** The page never writes one, so it is inferred
from the season — and getting it wrong would produce correct-looking months and days
with every race a year out, which nothing downstream would notice. The weekday
annotations the club already writes (`Dec. 5-6 (Sat-Sun)`) are checked against the
computed dates, and a disagreement stops the row.

**Two assumptions worth knowing**, both in `web/src/lib/schedule-import.ts`:

- Speed events (SG, DH) are imported as **one run**, technical events (SL, GS) as
  two. Getting this wrong matters: the results importer refuses a two-run race that
  only has run 1 on live-timing, so a single-run super-G marked as two runs would
  make it refuse a complete race.
- `SL / SL` over a two-day range means one race per day; over a single day it means
  two races that day. If the club ever changes what that notation means, nothing will
  error — it will simply import half the races. The preview listing every race is the
  defence.

### Race day

1. Open **/admin/results**. A race is listed once it has a live-timing id or has
   happened; a race with no id has no preliminary import, so set it on
   **/admin/live-timing** first.
2. **Preview** the race. This fetches live-timing now, then parses and scores the race,
   and shows every row that would be written. It writes nothing.
3. Read the preview. It gives the count of finishers, Open Class racers and
   non-finishers, and lists any racer whose USSA number matches nobody. Those
   racers are still scored and written, with no member record attached.
4. **Import preliminary results.** This fetches again and imports only if the
   results are the same as the ones you previewed. If live-timing moved on in
   between (run 2 arrived, a time was corrected), nothing is written and it
   asks you to preview again.

Importing again replaces the race's preliminary results completely, so a racer
removed from live-timing does not linger. Official results are never touched. The
whole import is one database transaction (`import_preliminary_results`, migration
0034), so it lands whole or not at all.

**The import refuses**, and lists every reason at once, when:

- the race already has official results, or is canceled;
- the season's scoring rules are not set (**/admin/season**);
- live-timing sent a different race than the id asked for, which means the id is
  wrong;
- live-timing has no racers yet, or nobody has a complete time;
- **the schedule says two runs and live-timing only has run 1.** That is half a race.
  If a complete single-run race is refused, the race is marked as two runs and
  should not be (see *Importing the schedule*);
- a racer has no age class it can read, or one name appears twice. Fix it on
  live-timing's side or ask the timer. A guessed class is a wrong result.

**How Open Class racers are stored** (decided 2026-11-28): an Open racer keeps their
real age class. The `open_*` columns hold their result against the other Open
racers of their gender, which is the result that counts. The `class_*` columns hold
what they would have scored in their age class, computed as if they alone had
raced in it, so they never move anyone else. That age-class result is kept for
reference and never counts. Older payloads record some Open racers only as
`MOP`/`FOP`, with no age class; those have `class_*` left empty.

**Preliminary points can differ from official by 0.01.** Live-timing carries
hundredths only, and the ski area's file is the official source. An Open Class
election made after the start list closed is not in live-timing either. The preview
says both.

Not built yet: overriding a disqualification a referee overturns before the official
file arrives.

Roughly 85% of racers come through unchanged from preliminary to official. What
moves is mostly the entry list, so when results are shown publicly, the banner
should say *who raced may still change* rather than cast doubt on the times.

### When the official file arrives

ACE posts each race to `classic.farwestmasters.org`, linked from the season's page
(`/raceinfo/<ending year>/results`). Each race is three files; the **ByClass** one is
imported.

1. On **/admin/results**, under the race's **Official** heading, press **Find the ACE
   file**. It lists every ByClass file ACE has posted for that date. If there is
   none, ACE has not posted yet.
2. **Pick the file that is this race.** On a day with more than one race (Mammoth
   ran two super-Gs on 23 Jan 2026, `1of4` and `2of4`) the number is ACE's order
   for the weekend. The app checks the date, not which race of the day it is, so
   choosing between them is your call. Use **open** to look at the file if unsure.
3. **Preview** and read the comparison with the preliminary import:
   - *Non-starters dropped* is routine and only counted.
   - **Class changed** is usually an Open election made after live-timing's start
     list closed (Bernard Cup 2026: Yaun, Garrett, M5 → Open).
   - **Time corrected**, **status changed** (an overturned or new DSQ), **started
     then missing**, and **added** each deserve a look before you import.
4. **Import official results.** Like the preliminary import, it fetches again and
   imports only if nothing changed since the preview. The comparison you reviewed
   is stored with the import (`race_imports.comparison`), and the race becomes
   **official**. The preliminary rows are kept for the record.

Importing again replaces the official rows, for when ACE posts a correction. A race
with no preliminary import can still be imported, without a comparison.

**The import refuses**, and lists every reason, when:

- the race is canceled, or the season's scoring rules are not set;
- the file is not a ByClass file for this race's date;
- the file has one run and the schedule says two, or the other way round — it is
  probably a different race;
- the file has no racers, a section the importer does not recognise, or one name
  twice;
- **any racer's race points differ from what ACE printed by more than 0.01.** The
  engine scores the race from the times and checks every point against ACE's.
  Exactly 0.01 is a known rounding difference; anything larger means the race's
  factor or discipline is wrong. Across every 2025 and 2026 race (28 races, 1,479
  racers) there was no larger difference.

**Matching people.** ACE prints names only, no USSA numbers. A racer is matched
first through the same race's preliminary row (which was matched by USSA number),
otherwise only when exactly one member has that name. Anyone else is imported with
no member attached and listed in the preview. That's the safe direction: a wrong
match merges two people's results.

Open Class racers are stored as in the preliminary import: their real age class,
taken from ACE's name suffix (`Hejna, Ethan (M01)`), with both results.


### Season standings

**https://fwm-apps.mkinthehouse.com/admin/standings** shows the active season's
standings. They are recalculated automatically after every preliminary or official
import. The import screen says so, and says in red if the recalculation failed. Use
**Recalculate standings** after anything else that changes them: a canceled race, a
race marked as not counting, or a correction.

- **Which results count:** official where ACE's file has been imported, otherwise
  preliminary (decided 2026-11-28). A row resting on any preliminary race is marked
  provisional (**p**), and the page lists the preliminary races. Races marked not
  counting (the FIS races at Big Sky) and canceled races are left out.
- **Best-N** is the season's stored `best_n` (13 for 2026-2027). If the number of
  counting races changes, the page warns that best-N may be out of date; change it on
  **/admin/season**.
- **Open Class:** each race's points go to the group the racer scored in that race. A
  racer who elected Open part-way through has two rows, both starred, as ACE
  published Tim Stewart in 2026. An Open racer's age-class result never counts.
- **Who is who:** a racer is their member record where one was matched, otherwise
  their name. ACE spells people differently from race to race ("Stewart, Tim" /
  "Stewart, Timothy"), so an unmatched racer can split into two rows. Matching them
  to their member record joins them. Recalculation refuses, and says so, if two
  unmatched racers in one group share a name.
- **Awards:** racers with fewer than 6 starts are marked. The waiver for racers 70
  and over is a committee decision and is not applied.

**Ties share a place.** Two racers on the same time both get the higher place and its
points, and the next racer is placed two lower: tied for 2nd both score 80, and the
next is 4th. Until 2026-11-28 the engine gave one of them the lower points; ACE has
always done it this way.

### The public results pages

**https://fwm-results.mkinthehouse.com** shows the active season's races; each race
page and the standings hang off it. No sign-in. Nothing needs publishing: the pages
read the database on every visit, so a race appears as soon as its results are
imported, marked preliminary until ACE's file is in.

- **What the public can read** is fixed in the database by migration 0037: named
  columns of seasons, races, results, standings and standing entries, through the
  `anon` role. Not `races.notes`, not member ids, and no other table. A new column is
  private until it is granted there. Never use the admin client in these pages.
- **`noindex`** is set in `results/layout.tsx` until the results move to the club's own
  domain.
- **Icons:** `web/public/icons/results.png` (club: results and the opt-in form),
  `icons/admin.svg` (gear, officer app). `favicon.ico` is the club icon too, for browsers
  that ask for it by name. Do not add `app/favicon.ico`: it overrides them all.
- **Names are shown as ACE spells them** in each race (decided 2026-11-29), so one racer
  can appear as "Tim" in one place and "Timothy" in another. The points are unaffected.
- **Loading a past season** is `web/scripts/load-season.mts`. It is a dry run without
  `--apply`, and refuses to write unless its standings match ACE's published ones.

**Supabase returns at most 1,000 rows per request and does not say so.** Anything
reading a whole season must use `fetchAll` (`lib/fetch-all.ts`). Until 2026-11-29 the
standings read in one request, which would have dropped results late in a season.

### Sending a text

1. Choose the audience. **Race weekends** are at the top of Send to: everyone racing, each
   day, and each race where a day has two. Somebody racing both days is one person and one
   text. They follow the same rule as the Racing chips on Members (see **Looking someone
   up**): somebody is entered, from 14 days before the first race, until the Tuesday
   after. Races outside that are not listed.
2. Write the message. Watch the segment counter: over 160 characters costs multiple
   segments per recipient.
3. The system excludes anyone who has opted out, is suppressed, has not opted in, or
   has not been sent an intro text. **This is FWM's own consent rule, not a technical
   limit.** If the recipient count looks low, that is usually why.

   **Consent has two halves**, and both are required: the member submits the opt-in
   form (`opt_in_at`), and FWM sends them an intro text confirming it
   (`intro_sent_at`). Nothing in this system messages anyone who has not opted in —
   there is no override, for any audience, including test groups.

   The **"Opted in, awaiting their intro text"** audience is how the second half gets
   done. It reaches members who submitted the form but have not been introduced yet;
   sending it stamps `intro_sent_at` and moves them into the regular audiences. That
   is the only audience where consent is not already complete, and it is not an
   exception to the rule — those people asked to hear from the club.

   Note the order: **form first, then intro text.** Texting people to ask them to opt
   in would contradict the consent process described to Twilio when the toll-free
   number was verified.
4. Check the **What arrives on the phone** preview. It shows the message as members
   will see it, with everything the system adds greyed out.
5. Send. Replies are forwarded to the membership director's phone; STOP is handled
   automatically.

**A send takes minutes, and that is normal.** One phone number emits roughly one
message per second, so ninety members takes a couple of minutes. The button is
replaced by a spinner for the whole time. Do not reload the page to check — the
send is running, and the message page will show every recipient when it finishes.

Sending the same words to the same audience twice within ten minutes is refused,
on the assumption it was an accident. The same words to Saturday's racers and then to
Sunday's is two audiences, and is allowed. If you genuinely mean to repeat a message,
wait, or change the wording.

When a send is refused, the reason is at the top of Compose, which reloads empty.

**`Text STOP to stop` is added by this app**, not by Twilio, and it costs 18 of the
160 characters in a segment. To change the wording, edit `sms_optout_text` in
`app_settings` — the character budget follows automatically. Set it to an empty
string *only* if Twilio is ever configured to append its own, or members will get it
twice.

### Message templates

**/admin/templates.** The wording the club sends over and over, held in one place.
Open to every officer, not just admins — the person who writes these is the
membership director, and needing somebody else's help to fix your own wording is how
people go back to typing it by hand.

Eight are seeded from what Mary sends today, under five headings: new member
welcome, race-day logistics, action required before race day, re-engagement, and
answering a question.

**A template is text with blanks**, filled when you use it. Picking one on the
compose screen fills the message box; it never sends anything, and you still press
Send.

| Blank | Filled from |
|---|---|
| `{first name}` | The member being contacted |
| `{officer name}` | Your first name |
| `{officer phone}` | Your contact number — see below |
| `{venue}`, `{next venue}` | Picked from the races left this season |
| `{time}` | Typed. The schedule holds a date but no start time |

**Not every template needs a name in it.** Two of the eight have none — they answer a
question or give instructions rather than opening a conversation.

**A message with a blank still in it cannot be sent.** The button says so, and the
send is refused server-side as well. This is deliberate and worth understanding: the
alternative is a member receiving "Please give me a call at" with the number silently
dropped, or the literal characters `{first name}`. Fill the blank in, or type over it.

**These templates are for contacting one member at a time.** One message goes to the
whole audience, so there is no per-person name to fill in — pick a template with
`{first name}` while a large audience is selected and the screen says so.

**The editor straightens smart punctuation on save**, exactly as the compose box does
as you type. This is not tidiness. A curly apostrophe in "don't" — inserted
automatically by a Mac or an iPhone, invisible on screen — forces UCS-2 and cuts a
segment from 160 characters to 70. Two of the real templates arrived carrying one:
the racer-profile message cost 5 segments as typed and 2 once straightened. Saved
unfixed into a template, that is a permanent 2.5x multiplier on every future send.

**Length is shown, not enforced.** These run to 264 characters and most are two
segments. That is fine — they go to one person, not three hundred.

**Archive rather than delete.** A template that has been used is part of the record
of how the club communicates, and archiving frees the name for a rewrite.

### Your contact number

**/account.** The number templates fill into `{officer phone}` — the new-member
welcome ends "please give me a call at…".

**This is deliberately not the number on your member record.** That one is inbound:
it is where the club texts you and where member replies are forwarded, and no member
has ever seen it. Publishing it to three hundred people is a different decision, so
it is a different field, and nothing copies one to the other. Left unset, templates
needing it will not send — which is the intended outcome, because the alternative is
a shared template handing out somebody else's mobile.

You can set it without leaving a half-written message: pick a template that needs it
and the field appears inline, saves to your account, and fills itself in.

### When a member replies

The reply is forwarded to whichever officer was named on that message. **Replies go to**
on the compose screen shows the number each officer's would go to, from their member
record. It arrives as:

```
From Ada Lovelace +15305550142 (re: Sugar Bowl start times): See you at 9
```

**Do not reply to that text.** It arrives from the FWM number, so a reply goes back
into the system, not to the member. Twilio will only send from numbers the club
owns, so a forward can never appear to come from the member's phone — that would be
spoofing, and carriers block it.

To answer, **copy the number and start a normal conversation.** Two things follow
from that, and both are worth knowing before you do it:

- Nothing after that point is recorded here. The send log will show what the club
  sent and what the member replied, but not your answer.
- The member ends up holding your personal number.

A reply inbox inside the app would fix both, and is the intended answer when replies
become common enough to be a nuisance.

**STOP** is recorded for everybody on the number that sent it. **START** and **UNSTOP**
undo it. **YES** undoes it only from somebody who had opted out; from anybody else it is
an ordinary reply. When two people share a number the forward names both.

### The opt-in form

Members opt in at **fwm-messaging-optin.mkinthehouse.com** — a public page, the only
one in the system that does not need a sign-in. It also answers at `/opt-in` on the
main app domain; the dedicated hostname exists because the address bar is part of
what a member is being asked to trust when handing over a phone number.

> This file previously named `optin.mkinthehouse.com`, which **never existed** —
> never added to Vercel, never in DNS. The hostname was finally created on 2 November
> 2026, and two things had to be fixed before it worked, both of which had been
> waiting silently since the feature was written:
>
> * `proxy.ts` matched hosts *starting* with `optin.`, which the chosen name does not.
>   The rule now lives in `web/src/lib/opt-in-host.ts` with tests, and matches a first
>   label that *ends* with `optin`.
> * `next.config.ts` redirects `/` to `/messages`, and **redirects run before the
>   proxy** — so a member reaching the root of the opt-in host was sent to the officer
>   sign-in before the rewrite could happen. That rule now carries a `missing` host
>   condition. The two patterns must stay in step; a test cannot see `next.config.ts`.

That host serves the form and nothing else: `/` is rewritten to it, and any other
path redirects back. The officer tooling is not reachable from a hostname handed
out to the public, even though every page of it requires a sign-in anyway. It replaces the Airtable form, and the wording is taken from it
deliberately: that text is what was described to Twilio when the toll-free number
was verified, so the two need to stay in step. It is editable in `app_settings`
(`opt_in_consent_label`, `opt_in_intro_promise`) rather than in code.

**The club website is what sends members here**, and it is not part of this
repository. farwestmasters.org/communication carries the button, and it pointed at
the old Airtable form until 2 November 2026 — which is why opt-ins kept arriving
somewhere this application could not see. That page also explains why the form is on
a `mkinthehouse.com` address; if the form ever moves, the explanation moves with it.

The URL on file with Twilio is `https://farwestmasters.org/communication#textmsg`,
not the form itself, so changing where that button points does not require
resubmitting the toll-free verification.

**What happens on submission:**

| | |
|---|---|
| The phone number matches a member — any status | Linked, consent recorded, and the intro text sent immediately |
| It matches, but gives an email or USSA number we do not hold | Consent recorded and intro sent; held for review to decide the rest |
| It matches, but consent could not be saved | Held for review; nothing sent |
| It matches somebody who texted STOP | Held for review; nothing changed, nothing sent |
| No match | Held as pending for review; nothing created, nothing sent |

The form promises an introductory message "shortly after", which is why the matched
case is automatic rather than waiting for an officer.

Decisions built into it, all of them deliberate:

- **A text can only ever be sent to a number already in the member database.** The
  form cannot be used to message an arbitrary number.
- **The form never undoes a STOP.** Only texting START from the phone does, because
  anybody who knows a member's number can fill in the form. Someone who has texted
  STOP gets no intro, nothing on their record changes, and the submission waits for
  review. The thank-you page tells everyone about START. (Changed 2026-11-29; until
  then the form opted them back in, while Twilio went on blocking the number.)
- **The form never replaces an email address.** A different one waits for review. The
  intro still goes out and consent is still recorded, so the form's promise holds. A
  blank email waits too, since 2026-11-29: officers are invited at the address on file.
- **What this does not prove** is that the person holds the phone. Somebody could still
  submit a known member's number and trigger that member's one intro text.
- **Answers have a maximum length** (`web/src/lib/opt-in-rules.ts`).
- **Consent is never reset.** Submitting twice leaves the original `opt_in_at`
  standing, because that date is the evidence of when they agreed.
- **The intro text is sent only to someone who has not had one**, so a repeat
  submission cannot text them again.
- **The automatic intro appears in the send log** like any other message, attributed
  to "Opt-in form (automatic)" so nobody thinks an officer sent it. It is marked as
  consent-incomplete, which is correct: that send is what completes it.
- **A missing USSA number waits for review**, since 2026-11-29. An existing one is never
  overwritten. An answer that is not digits, with or without letters in front, is refused.
- **Repeat submissions from the same number within 10 minutes are ignored** — that
  is somebody pressing the button twice.
- **Spam is handled with a hidden honeypot field, not a CAPTCHA.** A CAPTCHA defeats
  exactly the older members this form exists to reach. A bot gets a normal-looking
  thank-you rather than being told it was caught.
- **The thank-you page never says whether the person was recognised.** A public form
  should not report who is or is not a member.

**To test the form as though you were new**, use
`supabase/local/reset-my-opt-in-for-testing.sql`. Submitting as somebody already
introduced does nothing visible, by design.

### Opt-ins needing action

**/admin/opt-ins**, badged in the navigation on every signed-in page so it cannot be
forgotten. Three groups, with three different answers:

| Group | What it means | What to do |
|---|---|---|
| **Waiting for a decision** | The form could not match them to a member, or it gave an email or USSA number we do not hold, or they had texted STOP | Review below — link, add as new, or reject |
| **Waiting for their intro text** | They opted in and the club never replied | Send it. One link on the page preselects the audience |
| **Intro failed — bad number** | A carrier permanently rejected the text | **Not another text.** Email them or phone them and get a working mobile |

**The badge counts all three**, not just the review queue, and that distinction is
the whole point of the screen. On 2 November 2026 there were zero pending
submissions and three people who had opted in and never been introduced — one of
them since March 2025. A badge counting only submissions showed nothing while three
members waited, because the only thing that would have surfaced them was a filter on
the members directory that somebody had to think to apply.

If the badge is absent, nobody is waiting. If it shows a number, somebody is.

> **Intro history from the Airtable era did not migrate.** Everything before autumn
> 2025 went out through the Airtable base and its own automation, and the move across
> carried members, consent dates and race history but not the messaging log. One
> member therefore arrived here looking as though he had never
> been introduced when Airtable had texted him in March 2025, and migration 0031
> records that after the fact. If anybody else ever turns up in the same state with
> an opt-in before October 2025, check the Airtable messaging log in
> `../fwm-migration-backups/` before sending: that backup is the only record of that
> era, and sending again is not harmful but is not honest either.

Everything the form could not match waits in the first group, oldest first.

This matters most for exactly the people the form is best at reaching. Somebody
joining the club is registering with AdminSkiRacing at that moment, so they are
genuinely not in `people` yet — they consent, they are thanked, and without this
screen they hear nothing.

Each submission shows what the person typed and, where one is found, the member they
appear to be and why. **The match is worked out fresh every time the page loads and
again when you act on it**, not stored when the submission arrived: the membership
import may since have created the very person the form said was missing, and
approving on the old answer would produce a duplicate.

| Action | What it does |
|---|---|
| **Link to a member** | Records their consent, dated to when they submitted the form, and sends the intro text. Refused if a different member matches by then: reload and check |
| **Add as new** | Creates a person with status `sms_opt_in` — opted in for texts, not a member — and sends the intro text |
| **Reject** | Records the decision and a required reason. Nothing is created, nothing is sent |

Notes on the decisions built in:

- **Consent is dated to the submission, not to the review.** The member agreed when
  they filled in the form; the delay is ours, and stamping an officer's convenience
  onto a member's decision would make the record wrong.
- **What is on file stays unless you choose the form's** (Melissa, 2026-11-29; until
  then the form's won). A stranger who knows a member's email could submit the form with
  a phone of their own. The card shows both, and has a button for each choice. The form's
  number is often right: it is where they asked to be texted, and somebody who texted
  STOP from an old handset can only be reached on the new one, because Twilio blocks
  *per number*. If you keep the number on file, the intro goes to it. A change is
  recorded on the submission until #59's audit trail replaces that.
- **Linking adds an email, mobile or USSA number where there was none**, and the card
  says so first. If it looks wrong, reject it; consent already recorded stays. A USSA
  number that belongs to somebody else is left out, and the result says whose it is.
- **Linking does not undo a STOP**, and says so. They need to text START.
- **A rejection needs a reason.** Six months on, "rejected" with no explanation is
  indistinguishable from a mistake, and the same junk submission gets re-examined
  every time somebody opens the queue.
- **Nothing is deleted.** A rejected submission stays as part of the record of what
  was decided.
- **A person is only ever created by an officer pressing the button.** It would be
  tidier to do it automatically, and it would also turn the public form into a way to
  make the club text any number somebody typed into it. The review is the defence.
- **If the intro text fails, the record is still saved** and the screen says so. The
  person is not yet in the regular audiences, and the text can be re-sent.
- **An intro that Twilio accepts but a carrier later rejects is undone.** This is
  worth understanding, because it is not obvious. Twilio accepting a message is the
  only answer available at send time, so that is when someone is marked as
  introduced. If the carrier then refuses it — a landline, a disconnected number —
  the delivery report clears `intro_sent_at` and they reappear in "Opted-in, needs
  intro text" for another attempt. Without that they would sit in every ordinary
  audience having never heard from the club, and nothing would say so. Their
  `opt_in_at` is deliberately left alone: they consented, and it was the club's half
  that failed.
- **New people are `sms_opt_in`, not a membership status.** Whether they are a member
  is AdminSkiRacing's answer, and the membership import will match them on phone or
  email if they join.

**To test it**, use `supabase/local/seed-pending-optin.sql`. It inserts two synthetic
submissions — one matching nobody, one matching you on email rather than phone, which
is the case the form itself cannot handle.

Both carry fixed, obviously-synthetic ids, and the cleanup deletes by id. **Never
clean up submissions by phone number or email.** A row in `opt_in_submissions` is
somebody's consent record — the evidence that a named person agreed on a given date —
and deleting by an identifier a real member shares would destroy theirs along with the
test row.

### When an intro text cannot be delivered

Some numbers will never accept a text — a landline given as a mobile, or a digit
mistyped on the form. Twilio accepts the message, the carrier refuses it, and the
delivery report clears `intro_sent_at` so they return to the intro audience.

Left there they would be re-sent to on every campaign run, forever, and the count
would never reach zero. So they are separated out:

- The members directory shows **"Intro text failed — bad number"** as its own state,
  distinct from "needs intro text".
- The **"Opted-in, needs intro text"** audience holds them back, and says so in its
  own line of the exclusions rather than lumping them in with the rest.

**The remedy is not another text.** These people have opted in and want to hear from
the club; the number is the problem. Somebody has to reach them another way — the
email address on their record, or a phone call — and get a working mobile. That makes
them a natural outreach list once #55 exists.

Nothing here is stored on the member. The state is derived each time from the send
log, so it corrects itself the moment a good number produces a delivered intro.

### Looking someone up

`/members` answers "is this person in the system, and why aren't they getting
texts?" Search by name, phone or email — phone matching ignores punctuation, so
`(530) 555-1234` and `5305551234` both find the same person.

The filters along the top are the consent states, with counts: **can receive
texts**, **awaiting intro**, **not opted in**, **opted out**, **suppressed**, **no
phone**. Those six are exhaustive — everyone is in exactly one — so the counts are
the fastest picture of where the club stands.

**Opted in** shows the date somebody consented (mm/dd/yyyy), in Pacific time; **Sort: Newest opt-in**
puts the latest first. Filling in the form again does not change it. Dates from before
August 2026 came across from Airtable.

**Racing** lists a race weekend once somebody is entered in it and it starts within 14
days, until the Tuesday after. Choosing one switches to Everyone, because people who are
not members race too. Races on back-to-back days are one weekend, whatever the venue. An
old link to a weekend no longer listed matches nobody.

**Text** on a row starts a message to that person. **Text 28 of these 45** starts one to
the list on screen; the number is how many can be texted. Both open Compose, and consent
is worked out again when it sends. The list, the count and the send all come from
`web/src/lib/directory.ts`. Until 29 November 2026 the send did not know who was a current
member, so "Inactive" would have included them. No filtered message had been sent.

Open a member to see the dates behind that state, which groups they are in, every
message they have been sent with its delivery result, and anything they have texted
back.

**The record itself is read-only for now.** Corrections, except the USSA number, still need SQL. Editing
arrives with the opt-in review queue, along with the audit trail those fields need.

### The send log

`/messages` is the record of every text the system has sent: what was sent, to which
audience, **by which officer**, and what reached a phone. Open a message to see the
per-recipient delivery state and any failures.

Two things about it are deliberate:

- **Delivery lags sending.** Twilio accepting a message is not the same as a carrier
  delivering it. A send can read as `queued` for minutes and still arrive. Counts
  update as the status webhook reports back.
- **Attribution is stored, not looked up.** The sender's name is written onto the
  message when it is sent, so the log still answers "who sent this" even if that
  person's contact details are later removed from the member list.

If someone asks why they received a text, this page — plus the audience label on the
message — is the answer.

## Deployment

The app is hosted on Vercel, built from the `main` branch of this repository.
**Pushing to `main` deploys.** There is no separate release step.

> **Four hostnames point at this one project, and the split is enforced** in
> `web/src/proxy.ts`, with the rules and their tests in `lib/hosts.ts` and
> `lib/opt-in-host.ts`:
>
> | Host | Serves |
> |---|---|
> | `fwm-apps.mkinthehouse.com` | The officer app. Sign-in links and Twilio point here |
> | `fwm-results.mkinthehouse.com` | The public results only; any other path goes to `/results` |
> | `fwm-messaging-optin.mkinthehouse.com` | The opt-in form only |
> | `far-west-masters-web.vercel.app` | Redirects to `fwm-apps` |
>
> `/api/twilio/…` is never redirected on `fwm-results` or the Vercel address: delivery
> reports for texts sent before the move on 2026-11-29 still arrive there.
> `next.config.ts` repeats both host patterns for its `/` redirect, because it runs
> before the proxy. Change one, change the other.

> **That domain is a bridge, not the destination.** It belongs to Melissa
> personally, and was used because nobody yet has DNS access for
> `farwestmasters.org`. Moving the app to the club's own domain is the same
> three-step change described under "Changing the domain" below, and should happen
> once that access exists — a club system on one person's domain is the dependency
> this project exists to remove.

| Setting | Value | Why it matters |
|---|---|---|
| Root Directory | `web` | The app is one workspace in a monorepo |
| Install command | `npm install --prefix=..` | Installs from the workspace root so `@fwm/results-engine` resolves |
| Environment scope | **Production only** | See below |

### Where it runs

`web/vercel.json` runs the app in San Francisco (`sfo1`), beside the database in northern
California (`us-west-1`). It ran in Washington DC until 29 November 2026, and every page
paid for each database trip across the country: a Members chip makes several in a row. If
the database ever moves, move this with it. Delete the file to go back to the default.

### Environment variables

The eight variables are listed and explained in `web/.env.example`. Values live in
Vercel (Settings → Environment Variables) and in `web/.env.local` locally.

> **Never mark a `NEXT_PUBLIC_` variable as Sensitive in Vercel.** Sensitive values
> are withheld from the build, and `NEXT_PUBLIC_` values are compiled *into* the
> build — so the variable ends up with no value at all, and every read of it returns
> undefined. Nothing warns you. What it looks like instead: delivery reports stop
> arriving, and sign-in links point at `localhost` and fail as "expired". The three
> `NEXT_PUBLIC_` variables are public by design — they are sent to every visitor's
> browser — so there is nothing to protect.
>
> Do keep `SUPABASE_SERVICE_ROLE_KEY` and `TWILIO_AUTH_TOKEN` sensitive. They cannot
> then be read back from the dashboard, so if `.env.local` is lost, regenerate them
> from the Supabase and Twilio dashboards rather than trying to recover them.

**Scope them to Production only, never Preview.** A preview deployment is built from
any branch, including an unfinished one. Given production credentials it would hold
the real member database and be able to send real texts. Preview builds are meant to
be harmless; that is what makes them so. Dependabot's branches are built this way too, so
a bad package would hold them as well.

Check the scope, do not assume it: on 2026-11-29 the service role key and the four Twilio
settings were found set for Preview as well, since the project was created.

### Changing the domain

Three places have to change together:

1. `NEXT_PUBLIC_SITE_URL` in Vercel — then **redeploy**, because it is baked in at
   build time
2. The Twilio inbound webhook URL
3. Supabase → Authentication → URL Configuration (Site URL and Redirect URLs)

Miss the third and sign-in breaks. To move without a gap: add the new callback to
Supabase's Redirect URLs first, move Twilio and the Site URL, then change the Vercel
setting and redeploy. Prove it with a fresh sign-in link (the link must say
`redirect_to=` the new host) and one text each way, sent **after** the redeploy is live.
The move to `fwm-apps` was done this way on 2026-11-29.

The Twilio webhooks no longer depend on `NEXT_PUBLIC_SITE_URL`: signature checks
rebuild the signed URL from the request Twilio actually made, so a wrong or stale
value there cannot silently kill replies and delivery reports. It is still worth
setting correctly — it is what tells Twilio where to send status callbacks in the
first place.

### Twilio message configuration

In the new Twilio Console: Communications → Numbers & senders → Phone Numbers → the
FWM number → Messaging configuration → Handling for incoming messages:

| Field | Value |
|---|---|
| A message comes in | Webhook, `https://fwm-apps.mkinthehouse.com/api/twilio/inbound`, HTTP POST |
| Primary handler fails | Studio Flow → **Autoresponder** |

The fallback is deliberate. If the app is ever down mid-season, a member who texts
in gets the old "we cannot respond to texts" reply rather than silence.

**But know what it hides.** The webhook returns 403 when a signature check fails (a
wrong `TWILIO_AUTH_TOKEN` does that; `NEXT_PUBLIC_SITE_URL` no longer can), and Twilio
treats 403 as a failure and runs the fallback. From a member's phone that looks completely normal.
So if replies stop appearing in the database while members still get an
autoresponder reply, the fallback is doing its job and the app is broken. Clear the
fallback while debugging, so failures are loud.

### Rolling back

Vercel keeps every previous deployment. Deployments → find the last good one → `···`
→ **Promote to Production**. It takes seconds and needs no git operation. Roll back
first, diagnose after.

Note that a rollback does **not** undo a database migration. If a deploy went out
alongside a schema change, check whether the older code still works against the new
schema before promoting it.

## When something breaks

**Start here — it distinguishes the three usual causes:**

```bash
node web/scripts/check-db.mjs
```

It reports whether credentials work, whether the migrations landed, and — the check
worth having — whether the browser-facing key can read member phone numbers. It
should always say `NO — correct`.

| Symptom | Likely cause |
|---|---|
| Delivery stuck on `queued`, never `delivered` | `NEXT_PUBLIC_SITE_URL` does not match the deployed URL, so Twilio's status callbacks are rejected with 403 |
| Replies not appearing, but members get an autoresponder reply | Same cause — the Twilio fallback is masking a failing webhook. See Deployment |
| `permission denied for table …` | `service_role` grants missing — run migration 0004 |
| Sign-in emails never arrive | Custom SMTP not enabled — the built-in mailer allows about two per hour, project-wide, and cannot be raised |
| Sign-in hangs ~30s, then "email rate limit exceeded" | The SMTP host is not answering. A web domain and its mail server are different machines: use the provider's mail host (`smtp.dreamhost.com`), not the domain itself |
| SMTP fails as though the password were wrong | Username must be the **full email address**, not the part before the @ |
| A red `{}` on the sign-in page, or any empty error | Supabase failed to send and did not say why. **The real error is in Supabase's auth logs, not on the page.** This happened on 2 November 2026 when the password on the `mkinthehouse.com` mailbox changed: the logs showed `535 "5.7.8 Error: authentication failed"` and the page showed `{}`. Fix the password at Authentication → Emails → SMTP Settings. The page now shows only its own wording, and the raw error is logged to Vercel |
| Two sign-in attempts in a row both fail | "Minimum interval per user" (Authentication → Rate Limits) is 60s, separate from the hourly cap. The second request sends nothing and stops the first link working. The page looks the same either way, so that it does not say who is an officer. Wait a minute, then ask once |
| Edited an auth email template, but sends still use the old one | Supabase caches templates for a few minutes. The dashboard preview updates immediately, which makes it look like the change is live. Wait, then send one test — repeated attempts only burn the rate limit |
| Sign-in link says "expired" on a first click, AND delivery reports stopped | Both at once means `NEXT_PUBLIC_SITE_URL` has no value in the build — almost certainly marked Sensitive in Vercel. See Environment variables above |
| Sign-in link says "expired" on a first click | The code did not reach `/auth/callback`. Supabase falls back to the **Site URL** whenever the redirect it was asked for is not in the allow list. Check Redirect URLs contains `<site>/auth/callback` exactly |
| "Not authorized" after signing in | No `app_users` row for that account |
| Results import produces nonsense | Check the live-timing parsing traps in [migration/live-timing-format.md](migration/live-timing-format.md) — six of them fail silently |
| A score is off by 0.01 | Expected, and explained — see "READ FIRST" in [migration/scoring-history.md](migration/scoring-history.md) |

## Backups

| What | Where | How |
|---|---|---|
| Database | Supabase daily backups (**Pro plan only**) | Automatic |
| Airtable (historical) | `../fwm-migration-backups/` | `node migration/airtable-backup.mjs` |
| Published results archive | `../fwm-results-archive/` | `node migration/archive-results.mjs --all` |

The results archive is worth keeping. It mirrors 18 years of published club history
that otherwise exists in one place, on ageing infrastructure.

> **Note:** the free Supabase plan has **no backups** and pauses a project after a
> week of inactivity. Upgrade to Pro before relying on this system for a season.

## Tests

```bash
npm test
```

That runs everything, from the repository root, in about a second. `npm run test:watch`
re-runs on save while you work. The runner is [Vitest](https://vitest.dev); the
configuration is `vitest.config.mts`.

**When a change touches who has access, also run the tests that need a database.** They
are skipped without one; GitHub always runs them. With Docker:

```bash
docker run -d --rm --name fwm-test-db -e POSTGRES_PASSWORD=test -p 127.0.0.1:54398:5432 postgres:17
```

```bash
TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:54398/postgres npx vitest run
```

```bash
docker stop fwm-test-db
```

**When a change touches the scoring or the standings, also run the end-to-end
check:**

```bash
npm run season --workspace results-engine
```

It scores ACE's 2025 and 2026 race files through the app's own code, builds the
standings, and compares every total, rank, start, finish and per-race cell with what
ACE published. Both seasons match 100%. It prints every spelling it joined, because
the archive has no member records to join them by. It exits non-zero on any mismatch.
It is how the tie bug above was found.

**When a change touches `results-engine/`, also run the production build before
pushing:**

```bash
npm run build --workspace web
```

The tests and the type checker can pass while the build fails. The app compiles
the engine's TypeScript with Turbopack, which resolves imports differently from
Vitest and `tsc`. On 2026-11-28 an engine import written as `./time.js` passed
every test and failed on Vercel with `Can't resolve './time.js'`. Engine files
import each other **without an extension** (`from './time'`) for this reason; do
not add `.js` back.

**After every push, check the GitHub run as well as Vercel**: they test different things,
and either can fail alone.

```bash
gh run list --limit 1
```

GitHub has no `../fwm-results-archive`, so tests that read real race files are skipped
there (they are not copied into the repository: it is public, and live-timing files carry
USSA numbers). Use `describe.skipIf(!existsSync(…))` and **read the file inside
`beforeAll`**. A skipped `describe` still runs its own body, so a read placed directly in
it passes here and fails there. Seven pushes failed that way on 2026-11-28 and 29 before
anyone looked.

### No real people in the code

This repository is public on purpose, so other divisions can use it. **Invent fixtures;
never trim them from a real file.** Use `example.com` addresses, 555-01xx numbers and
member numbers from 1900001 up. Nothing from a member export goes in: no contact
details, member numbers, consent status, birth years or medical notes. That includes
comments, migrations and one-off SQL; real values go in `supabase/local/`, which git
ignores. Published results (names and times) are fine.

`web/src/lib/no-personal-data.test.ts` fails on email addresses, phone numbers and
member numbers it does not know. **It cannot see names or medical notes**, so it is a
net, not a licence. On 2026-11-29 a real person's details were found in a test fixture
and removed, along with their history.

### What is covered

These are the rules that are expensive to get wrong. The list is worth keeping current
as tests are added, so that what is guaranteed can be seen without reading the test
files — and so that what is *not* guaranteed is equally visible.

| Area | File | What it pins down |
|---|---|---|
| **The consent gate** | `web/src/lib/audiences.test.ts` | Nobody who has not opted in, has not had the intro text, has opted out, is suppressed, or has no phone number can appear in any sendable audience. Groups are not an exception (migration 0020). A filter can only narrow an audience, never widen it. `intro_pending` is the only audience flagged as incomplete consent, and everyone in it has still opted in. The database queries are asserted too, so a predicate cannot quietly go missing. |
| **Consent states** | `web/src/lib/members.test.ts` | The five database signals reduce to one blocking reason, in the same order the gate applies them. Exactly two states have a send action, and both have already opted in. |
| **SMS cost and assembly** | `web/src/lib/sms/segments.test.ts` | Segment boundaries exactly, including the UCS-2 cliff a curly apostrophe triggers. The opt-out line is appended once, never twice, and the character budget matches the message actually sent. |
| **Membership import** | `web/src/lib/membership-import.test.ts` | Matching on USSA, then email, then phone; whose contact details win; and that re-importing the same cumulative export changes nothing the second time. |
| **Season calendar** | `web/src/lib/season.test.ts`, `membership.test.ts` | The membership year turns over on 1 September; the racing season window wraps the new year correctly; the staleness warning fires only in season, and when nothing has been imported at all. |
| **CSV parsing** | `web/src/lib/asr-csv.test.ts` | Newlines inside quoted fields do not corrupt the row or the ones after it — the trap that has now appeared in two different exports. |
| **Failed intros** | `web/src/lib/intro-failures.test.ts` | Somebody whose intro was permanently rejected is marked as such, and somebody who has since been introduced successfully is not — however many failures sit behind them. |
| **Delivery outcomes** | `web/src/lib/delivery.test.ts` | Only `failed` and `undelivered` count as final, so an intro still in flight is never re-sent; and only intro sends can un-introduce somebody, so an ordinary race text bouncing never drops a member out of every audience. |
| **Who has access** | `web/src/lib/officers-db.test.ts` | In a real Postgres, as the role the app uses: nobody changes themselves; the last admin stays, by the screen, by SQL, or when two requests race; the app cannot write the tables directly; invitations expire, and belong to one account; a locked account stays as it is; removal keeps the send log and cannot be undone by a leftover invitation; every change is recorded. |
| **Finding a member to invite** | `web/src/lib/invite-search.test.ts` | Who already has access or an invitation cannot be picked, by address or by link. An address that is not the one on file is warned about. |
| **Race day messaging** | `web/src/lib/role-checks.test.ts`, `race-day.test.ts`, `app/race-day/actions.test.ts` | Every page and server action is found in the source and refuses the role unless it is the race-day page. Closed except on race days, at Pacific midnight. No other weekend, group or person can be named. The page is given no personal details. |
| **Sending** | `web/src/lib/send-message.test.ts` | Compose and race day share one send. Recorded before it is sent, then each recipient against it. Nobody without full consent is texted. A refusal writes and sends nothing. |
| **Account types and View as** | `web/src/lib/account-types.test.ts`, `view-as.test.ts`, `auth.test.ts` | What the officers page says is admin-only, and which cards a processor is shown, match what the code refuses. Viewing only lowers access, and every officer action that texts refuses while it is on. |
| **Letting people in** | `web/src/lib/auth.test.ts`, `officers.test.ts`, `admin/officers/actions.test.ts` | A removal or demotion takes effect on the next request. Invitations are refused when expired, unconfirmed, or for another account. Inviting replaces an account nobody confirmed. Every officer action asks for an admin first. |
| **Race weekends in Send to** | `web/src/lib/race-weekends.test.ts`, `directory.test.ts`, `audience-record.test.ts` | They appear and go exactly when the Members chips do, count each person once, and the duplicate check tells one race or filter from another. |
| **Filtered texts** | `web/src/lib/directory.test.ts` | The directory and the send mean the same people by a filter, including current members and race weekends. |
| **Opt-in matching** | `web/src/lib/opt-in-review.test.ts` | A submission is matched to a member on mobile, then email, then USSA number — in that order, because a USSA number typed on a public form is the one most likely to be a digit out. A number that failed to normalise is tried again rather than left lost. Nothing matches on a value the submission never gave, and a wildcard such as `%@%` matches nobody. |
| **What the opt-in form may change** | `web/src/lib/opt-in-rules.test.ts` | It records consent and nothing else. A STOP, an email or a USSA number waits for review. |
| **The opt-in form's submit** | `web/src/app/opt-in/actions.test.ts` | No text without consent saved. Nobody is thanked for a submission that was not saved. |
| **Replies** | `web/src/app/api/twilio/inbound/route.test.ts`, `lib/sms/keywords.test.ts` | Unsigned requests write nothing. A STOP is recorded for everybody on the number, even when looking them up fails. A YES is a reply unless they had opted out. |
| **The sign-in gate** | `web/src/proxy.test.ts` | With no Supabase settings, officer pages go to sign-in. |
| **Email lookups** | `web/src/lib/email-match.test.ts` | Escaped, then compared exactly, so an address is never read as a pattern. |
| **No real people** | `web/src/lib/no-personal-data.test.ts` | Every tracked text file. Unknown email addresses, phone numbers and member numbers fail. Names cannot be checked. |
| **Which pages need a sign-in** | `web/src/lib/protected-paths.test.ts` | Every top-level route is either protected or named as public; a new one fails the test until somebody decides. |
| **Redirects after saving** | `web/src/lib/safe-path.test.ts` | Only a path on this site, including the spellings browsers read as another site. |
| **Who is waiting** | `web/src/lib/waiting.test.ts` | The three waiting states stay disjoint, and somebody whose intro was permanently rejected is listed as that rather than as "needs an intro text" — they need a phone call, not another send. Longest wait sorts first. Somebody introduced since a failure is not listed at all. |
| **The opt-in hostname** | `web/src/lib/opt-in-host.test.ts` | Which hosts serve only the form. Only the leftmost label counts, so nothing to the right of the first dot can qualify a hostname. The application's own hosts never match. |
| **Sign-in errors** | `web/src/lib/sign-in-errors.test.ts` | The page shows only its own wording, whatever the address says. An unknown address, and asking again too soon, look like success. |
| **Alerts** | `web/src/lib/alerts.test.ts` | An officer page shows only words this site set, on the page they were for |
| **Sign-in cookies** | `web/src/lib/session-cookie.test.ts` | Hidden from scripts, secure, 30 days |
| **Opt-in linking** | `web/src/app/admin/opt-ins/actions.test.ts` | Links the member the officer was shown, or changes nothing |
| **Phone normalisation** | `web/src/lib/phone.test.ts` | Every shape found in the roster exports normalises to the same number. Anything that is not a ten-digit North American number is refused rather than half-accepted. |
| **Message templates** | `web/src/lib/templates.test.ts` | An unfilled blank stays visible in the message and is reported, rather than being dropped to make the message look finished — including when the value supplied is empty or blank, which is the officer-with-no-contact-number case. Substitution is one pass, so nothing a member or officer types can be re-read as a placeholder. A placeholder nothing can fill is left as written rather than sent silently. `{officer phone}` is sourced from the officer, never from the member being contacted. |
| **Schedule parsing** | `web/src/lib/schedule-parse.test.ts` | Both archived seasons as fixtures. Every row is found, including ones without closing tags that a regex silently drops. A wrong season year is caught by the page's own weekday annotations. `SGx2` is two races; `SG (2x points)` is one race worth double. A row that does not say which day is refused, not guessed. |
| **Schedule import** | `web/src/lib/schedule-import.test.ts` | A race with results is never changed automatically. A race on file but absent from the page is never deleted. An empty parse is flagged rather than treated as a clearance. Duplicate races on one day are counted, not matched one-to-one, so the second super-G is not reported missing forever. |
| **Race dates** | `web/src/lib/races.test.ts` | A race date is formatted from its own string, not through `new Date()`. Parsing a date column yields UTC midnight, which west of UTC renders as the day before — every race in the picker listed a day early, all season. Invisible in summer on a UTC machine. |
| **Directory filters** | `web/src/lib/member-filters.test.ts` | The filters that decide what the directory shows are the same ones that decide who a message reaches. Groupings stay disjoint; an unknown value in the URL narrows rather than widens. |

### How we know the tests are load-bearing

A test written by reading the implementation can end up asserting whatever the code
already does, bug included — and reading it again will not reveal that. So the suite
was checked by breaking the code on purpose: 26 plausible defects injected one at a
time, each run against the tests, each reverted afterwards. All 26 were caught.

Three of them were **not** caught on the first pass — all three were query predicates,
including one that would have sent intro texts to people who never opted in. That is
why the stub database now records each predicate and the tests assert them. If you add
tests here, it is worth breaking the code once to check they fail; the script used is
disposable, and the exercise takes a couple of minutes.

What mutation testing cannot tell you: whether an *expected value* is right. Where a
test encodes a design decision rather than an external fact — the order of the consent
checks, the exact wording in `describeFilter` — the test and the code can be wrong
together. The SMS segment limits and E.164 rules are grounded outside the code
(`migration/sms-limits.md`, the GSM and E.164 specifications); the ordering rules are
not.

### What is not covered, and why

Worth knowing before trusting a green run:

- **Postgres itself**, apart from who has access. The other tests assert that each query
  asks for the right people, but they run against a stub — nothing proves the database comes back with the right rows.
  Closing this needs integration tests against a local Supabase.
- **Server actions.** Opt-in submission and roster import touch the database and are
  verified by hand today. Sending is tested against stubs.
- **Anything rendered.** No component or end-to-end tests. The opt-in form is the
  obvious candidate for Playwright when the app settles.
- **The scoring engine.** Covered instead by the parity harness below, which is a
  stronger check than unit tests would be: it compares against every published result
  since 2009.

## Maintenance

Rarely needed, but this is what it looks like:

- **Run the tests** — `npm test`. Fast enough that there is no reason not to, before
  and after any change.
- **Verify the scoring still agrees with history** — `npm run parity`,
  `npm run standings`, `npm run cups` in `results-engine/`. Run these after any change
  to scoring code. They compare against every published FWM result since 2009.
- **Dependency updates** — Dependabot opens one grouped pull request a month. Security
  fixes come separately, if switched on in the GitHub settings. Run `npm audit` now and
  then. If `npm audit fix` fails with `Cannot read properties of null (reading
  'edgesOut')`, that is a bug in npm 10: use `npx npm@11 audit fix`. Build before
  pushing (`npm run build`), and do not merge one in race week without a reason.
- **Security headers** — set in `web/next.config.ts`. The content security policy is
  report-only, so it logs to the browser console and blocks nothing. Pages cannot be
  put in a frame; embedding the results elsewhere needs an exception there.
- **Sign-in cookies** — scripts on the page cannot read them, and they last 30 days from
  last use (`web/src/lib/session-cookie.ts`). An officer who has not opened the app for a
  month asks for a new link. Worth doing before a race weekend, not at the start.
- **Alerts on officer pages** — the words travel in a cookie, never in the address, so a
  link cannot write one (`web/src/lib/alerts.ts`). It lasts a minute, so reloading later
  loses it.
- **Adding a file to `web/public/`** — name it in the `matcher` in `web/src/proxy.ts` too,
  or it is treated as a page and redirected on the public hostnames. A test fails until it is.
- **A new database function** — give it a `search_path`, and revoke it from `public`,
  `anon` and `authenticated`. Migration 0041 did that for the ones there were. Run it again
  to check: it fails, naming the function, if one was missed.
- **Rotating a key** — replace it in the Supabase/Twilio dashboard, update
  `web/.env.local` locally and the environment variables in Vercel.

## If you are handing this over

Work through this list with the person taking over:

1. Add them as an owner on Supabase, Twilio, Vercel and GitHub.
2. Invite them as an admin at https://fwm-apps.mkinthehouse.com/admin/officers. Once they
   are in, they can remove you. If your account is locked, take the lock off first (see
   **Officer accounts in the app**).
3. Walk through one real race import and one real message send together.
4. Show them this file, and the "READ FIRST" section of `scoring-history.md`.
5. Make sure they know they can change this document.
