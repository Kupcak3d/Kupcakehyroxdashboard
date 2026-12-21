# Hyrox training dashboard

A live dashboard for the [Hyrox Vancouver training plan](https://claude.ai/artifact/7MtfjqtKx9qpbiJo3CGBQ5)
(Open Men, Sat Dec 19 2026, target 1:20). Twice a day, a GitHub Action pulls your workouts and
recovery data from Garmin, adjusts upcoming sessions, and publishes the page to
GitHub Pages.

**Dashboard:** https://kupcak3d.github.io/Kupcakehyroxdashboard/

## What adapts, and why

| Signal | Rule | Source |
|---|---|---|
| Garmin HRV under 85% of your 7-day baseline or HRV status low/poor, resting HR 5+ bpm over baseline, or sleep score under 50 | One low day: a caution on the next hard session. **Two in a row:** the next hard session within 2 days becomes an easy run. | Plan: "If legs feel heavy two days running, swap Tuesday intervals for an easy run." |
| Interval rep pace (laps faster than 5:30/km) | Beat target by 5+ s/km two sessions running → future rep targets 5 s faster. Missed by 8+ s → 5 s slower. Capped at ±10 s from the plan, never in race week. | Keeps Tuesdays hard but achievable |
| Acute:chronic load ratio | Above 1.5 → next 7 days of easy and long runs trimmed 20%. Above 1.3 → warning. | Standard load management |
| Weekly km vs plan | Under 80% or over 115% → a note not to chase or overshoot the ramp | Plan's 30 → 40 km ramp |
| Easy-run pace | Last 3 easy runs faster than 6:05/km → warning | Plan: easy = 6:15–6:45/km |
| Missed hard session | A note not to stack it onto the next hard day | Plan: no back-to-back hard days |
| Station logs | Race estimate per station. The two furthest behind target become Thursday's skill focus. | Plan: Thursday fixes the weakest station |

The projected finish adds 8 km at your run target pace (nudged by interval results), each
station's estimate (latest full-distance log, or your fresh Oct 16 benchmark + 10%), and 5:30
of Roxzone.

Every change appears under **Why the plan changed** with its reason.

## The bison

The pixel bison in the header acts out today's session (intervals, sled push, wall balls and
burpees, sim, long run, or reading and napping in his recliner on rest days), then switches to a pose that shows how
recovered you are:

| Mood | Score | Looks like |
|---|---|---|
| Exhausted | under 35 | Hoodie on, dozing on his feet, zzz, wall balls fall short |
| Tired | 35–54 | Hoodie on, slumped, yawning, sweating |
| Ready | 55–74 | Standing tall, shaking out his arms |
| Fired up | 75+ | Flexing, steam from the nostrils |

The score (0–100) is an even blend of **readiness** (last night's HRV and resting HR against
their 7-day baselines, sleep score, Body Battery) and **load** (acute:chronic ratio and form).
Load only counts after 3 weeks of activity history. Hover the mood chip to see each factor.
Gear unlocks with the plan: headband in week 2, wrist wraps in week 4, race bib in week 8, but
only while at least 70% of past sessions are done. Click him for another tip. To preview any
combination, add `?mood=tired&action=sled` to the URL (moods: `exhausted`, `tired`, `ready`,
`fired_up`; actions: `sprint`, `jog`, `sled`, `skill`, `sim`, `race`, `rest`, `recover`).

## Logging station results

Tap **Log results** on the dashboard, pick the stations you did and type the times. All of them go
into one `station-log` issue, which triggers a rebuild. Only issues you open count. Close the issue
whenever you like, since closed issues still count.

To log without leaving the dashboard, open "Log without leaving this page" in the sheet and paste a
fine-grained token limited to this repo with only **Issues: Read and write**. It is kept in that
browser's local storage and sent only to api.github.com. Without a token, Send opens a prefilled
GitHub issue instead. If the token leaks, the worst anyone can do is open or edit issues here.
Revoke it at github.com → Settings → Developer settings → Fine-grained tokens.

## One-time setup

1. **Pages:** repo Settings → Pages → Source: **GitHub Actions**.
2. **Strava (optional):** workouts come from Garmin by default. To use Strava for them instead, create an API app at https://www.strava.com/settings/api with callback domain
   `localhost`. Then run `pip install requests && python scripts/strava_auth.py <client_id> <client_secret>`
   and add the three printed values as repository secrets (Settings → Secrets and variables →
   Actions): `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_REFRESH_TOKEN`.
3. **Garmin:** create a Personal API key at
   https://connect.garmin.com/app/settings/personalApiToken (pick the 1-year expiry) and save it
   as the `GARMIN` repository secret. It brings in resting heart rate, HRV, sleep and Body
   Battery. Garmin emails you a week before the key expires; make a new one and replace the secret.
4. Actions → **Update dashboard** → **Run workflow**.

## Privacy

Synced data is stored in the Actions cache, not committed to the repo. The published page *does*
show your training and recovery numbers, and anyone with its URL can see them.

## Changing the plan

**Swapping two days** (for example, doing Saturday's sim on Thursday): add the pair of dates to
`swaps` at the top of `plan/plan.json` and commit. You can do it in the GitHub web editor.

```json
"swaps": [
  { "dates": ["2026-10-22", "2026-10-24"], "note": "Did the sim Thursday" }
]
```

Either date can be a rest day, which simply moves the session. Both days show a "moved" badge.

**Extra work on a kind of session** (for example, grip work after every strength day and sim):
add an entry to `addons` with the session kinds, an optional `from` date, and the note to show.
It follows the session if you swap days.


Edit `plan/plan.json` (sessions, paces, `run_km`, station targets) and push. Adaptation
thresholds are constants at the top of `hyrox/adapt.py`.

## Local development

```sh
pip install -r requirements.txt
python -m pytest -q
python -m hyrox.build --offline          # rebuild from cached data/ without network
python -m http.server -d site 8000       # open http://localhost:8000
```

## Ask coach (AI chat)

The **Ask coach** button opens a chat with Claude that can see your plan and this page's latest
data (sessions, Garmin recovery and workouts, load, station logs, race splits). The page is
public, so the Anthropic key lives in a small Cloudflare Worker (`worker/`), not in the page.
The Worker fetches `data.json` and `plan/plan.json` itself and streams the reply back. A
passcode keeps strangers from using your key. It can't change the plan; ask Claude in the
project for that.

One-time setup (all in a browser):

1. **Anthropic key:** at [console.anthropic.com](https://console.anthropic.com) add a few dollars
   of credit and create an API key. This is billed separately from a Claude subscription.
2. **Cloudflare (free):** sign up at [dash.cloudflare.com](https://dash.cloudflare.com), open
   **Workers & Pages** once so your `workers.dev` subdomain is created, then under
   **My Profile → API Tokens** create a token from the **Edit Cloudflare Workers** template.
   Copy your **Account ID** from the Workers & Pages overview.
3. **GitHub secrets:** in this repo, **Settings → Secrets and variables → Actions**, add
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `ANTHROPIC_API_KEY`, and `COACH_PASSCODE`
   (any passphrase you like).
4. **Deploy:** **Actions → Deploy coach chat → Run workflow**. The log ends with the Worker's
   URL, like `https://hyrox-coach.<you>.workers.dev`.
5. **Connect:** put that URL in `plan/plan.json` as `"coach_url"` (or paste it into the chat box),
   then enter the passcode once per device.

Model and effort are set in `worker/wrangler.toml` (`MODEL`, `EFFORT`). Each question sends the
plan and dashboard data (roughly 20–30k tokens); follow-ups within 5 minutes reuse it from the
prompt cache at a tenth of the price.
