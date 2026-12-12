# Local AI for AR-AV (offline AI briefing)

The dashboard's **AI briefing** is written by an AI that runs on your own computer:
**llamafile 0.10.5** with the **Qwen2.5-3B-Instruct** model. No paid API, no API key, and the AR
figures in the briefing never leave your PC: your browser sends them straight to the engine at
`http://127.0.0.1:8081`. This works both when you open the portal from Vercel and when you run
it locally.

The portal's data and login still come from Supabase, so the portal itself needs internet. Only
the AI part is offline.

## One-time setup (Windows 10/11)

1. Double-click **`Setup-AI.bat`**. It downloads llamafile 0.10.5 (335 MB, from GitHub) and the
   model (2.0 GB, from Hugging Face), then checks both SHA-256 checksums. A file that fails the
   check is deleted. If the download stops, run it again: it resumes.
2. That's all. The files are saved in `local-ai\engine` and `local-ai\models` (not uploaded to GitHub).

## Every time you want AI briefings

1. Double-click **`Start-AI.bat`** and wait for "server is listening" (10–30 seconds).
2. In the portal: Dashboard → **Generate AI summary**. The text appears word by word; the first
   words take 15–60 seconds on a normal CPU.
3. Close the black window when you're done, to free about 2.5 GB of memory.

If you use **AV AI Assistant**, you don't need this: while it is open, its engine is already on
port 8081 and AR-AV uses it automatically.

## Troubleshooting

| Message | Fix |
|---|---|
| "Local AI: not running" | Start `Start-AI.bat` and click **Check again**. |
| Still "not running" while the engine window is open | Your browser blocked the website from talking to apps on your PC. Click the padlock icon in the address bar → *Site settings* → allow **Local network access** (Chrome/Edge may call it "apps and services on this device"), then reload. |
| "still loading its model" | Wait a few seconds and try again. |
| Antivirus removed `llamafile.exe` | llamafile is an unusual "portable executable" that some antivirus products flag. Setup verified it against the official 0.10.5 release. In *Windows Security → Protection history*, choose **Allow** for it, then run `Setup-AI.bat` again. |
| Briefing is slow | Normal on a CPU. Close heavy programs. |

## Good to know

- The AI is a small model. It writes the commentary, but the key totals (net AR, overdue, 90+ days,
  concentration, unapplied credits) and the list of accounts to escalate (largest balances over 90
  days, then largest overdue) are worked out by the portal and given to it, so it neither does
  arithmetic nor picks the accounts itself. Still check the points it raises against the dashboard figures.
- The briefing lists the 20 largest accounts individually and sums the rest into one line, so the
  request fits the model's 4,096-token memory.
- While the engine window is open, it accepts requests from programs and web pages on this PC
  (that is how the portal reaches it). It stores nothing and can't read your files. Close it when
  you don't need it.
- To use another address or port, set `NEXT_PUBLIC_LOCAL_AI_URL` in Vercel / `.env.local` and redeploy.
