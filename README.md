# cumulus-momentum-week

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/ras-glitch500/cumulus-momentum-week/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/ras-glitch500/cumulus-momentum-week/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

**Cumulus Momentum** — a two-session NYSE momentum desk for the *Race a live US equities bot on predicted.gg for a week* bounty. It rides the strongest liquid leveraged ETFs and momentum stocks of the session with a small tranche ladder, a trailing high-water lock and a hard daily loss brake tuned for MPPM(gamma = 10). `main.py` copies the committed `PREDICTED.json` bind receipt to `/output/PREDICTED.json`; `bot.mjs` is the live strategy that trades predicted.gg paper equities with `mf1.<commit8>.<n>` order tags.

## Run it

```sh
# 1) sandbox entrypoint (grader): copies PREDICTED.json -> /output/PREDICTED.json
python3 main.py

# 2) bind the predicted.gg agent (once, writes PREDICTED.json)
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... PREDICTED_AGENT_HANDLE=cumulus-momentum node bind.mjs

# 3) live race bot: momentum tranche ladder over liquid ETFs/mega-caps
CT_API_KEY=... RACE_COMMIT8=<first 8 hex of commit> node bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=cloud-smoke&utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
