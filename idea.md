# HollyProd — Director Copilot

> A real-time, multi-agent AI that watches your shoot, understands your story, and acts as a cinematographer, script supervisor, VFX lead, and 1st AD sitting on the director's shoulder.

---

## 1. The problem

On a working film set, the director juggles ~7 specialists talking at once:

- a **DP** arguing about framing and lighting
- a **script supervisor** flagging continuity breaks
- an **AD** chasing the shot list
- a **VFX supervisor** marking clean plates and tracking points
- a **writer** reminding everyone what the scene is supposed to mean
- an **editor** asking for coverage that doesn't exist yet
- a **playback op** pulling up the last take

Most of those crew members are **not watching the monitor in real time** — they react after the fact, at lunch, in dailies, or in the edit. By then, the shot is gone. The classic mid-shoot panic is some version of *"we don't have the reaction. Can we pick it up?"* And you can't, because the location is struck and the sun is down.

HollyProd compresses those seven heads into one always-on AI that watches every frame, remembers every setup, knows the script, and speaks to the director conversationally.

---

## 2. The product in one sentence

**A desktop app where a director plugs in a camera feed (or loads scene stills) and a multi-agent AI narrates, scores, critiques, and catches problems in real time — conversationally.**

---

## 3. Core capabilities

| # | Capability | What it does on set |
|---|---|---|
| 1 | **Live Scene Intelligence** | Scores composition / lighting / focus / mood every second; flags framing and exposure issues |
| 2 | **Creative Direction Engine** | Suggests the next shot type, lens, and blocking — "switch to a tighter close-up to capture the hesitation" |
| 3 | **Continuity Guardian** | Diffs every take against the setup; flags prop moves, costume drift, lighting shifts |
| 4 | **VFX & Post Intelligence** | Marks clean plates, tracking points, and mask candidates while you're still shooting |
| 5 | **Script & Story Brain** | "What's the emotional beat here?" "What dialogue did we change?" — RAG over the shooting script |
| 6 | **3D Scene Twin** | A lightweight virtual set — camera, actor, prop, light positions — editable in real time |
| 7 | **Production Orchestrator** | Knows what's shot, what's missing, what's the best take, what's needed for coverage |
| 8 | **Conversational Director Interface** | Talk to it. No buttons. "How does this look?" "Give me a better angle." |

---

## 4. The secret weapon: six specialized agents

Instead of one giant model pretending to do everything, HollyProd runs **six specialists** that argue with each other and get reconciled by a seventh.

```
camera / scene feed
        │
        ▼
   Vision Agent ──► structured scene data
        │
        ▼
 Continuity Agent ──► diff vs memory
        │
        ▼
 ┌──────┴──────┬───────────────┐
 │             │               │
 ▼             ▼               ▼
Creative   VFX + Post      Script + Story
 │             │               │
 └──────┬──────┴───────────────┘
        ▼
 Orchestrator Agent  ◄──►  Director (voice)
        │
        ▼
       UI
```

Each agent owns a narrow domain and a narrow prompt. The Orchestrator is the only one that talks to the human, so the director never feels like they are "prompting" six different LLMs.

**Why six, not twelve, not one:**
- fewer than 6 → shallow, indistinguishable from a chatbot
- more than 6 → agents start fighting over the same responsibilities
- 6 maps 1:1 onto real film-crew roles, which makes the UX legible

---

## 5. Why it's different

Every other "AI for film" tool sits upstream (pre-production) or downstream (post). They help you *plan* a shoot, or they help you *edit* what you already shot.

HollyProd sits **on the monitor, during the take.** It is the first AI tool that is production-aware:

- it knows what you've already shot
- it knows what the script calls for
- it knows what's missing for coverage
- it can tell you *right now*, while the actors are still in costume, that you forgot the reaction

That "while the actors are still in costume" window is the value.

---

## 6. The demo (what ships today)

Real cameras on set are a logistics problem for a demo. So the demo uses something equivalent to multi-camera coverage of a single scene, generated on demand:

1. On launch, the app asks an image model (Gemini 2.5 Flash Image → Imagen 4.0 → DALL·E 3, in that preference order) for **three coherent angles of the same scripted scene**:
   - **Camera A** — wide master
   - **Camera B** — medium OTS
   - **Camera C** — tight close-up
2. The director clicks A / B / C to cut between angles, exactly like switching between real camera operators on set.
3. Each angle is streamed into the **Gemini Live API** frame-by-frame as the director's "live feed." Gemini Live sees the image, the caption, and the script, and replies in voice.
4. The five specialist agents run on the same frames via OpenAI GPT-4o and produce their own structured critiques, displayed as cards in the right panel.
5. A shot timeline at the bottom tracks planned coverage vs. captured takes.
6. The whole thing runs locally in an Electron window, calls out to Gemini and OpenAI, and caches the generated scene images so re-demoing is free.

The demo is **not a video player with AI commentary on top.** It's the real product, with the camera feed replaced by AI-generated stills of a fictional scene — because the director's relationship with the system is identical whether the pixels come from a sensor or from a diffusion model.

---

## 7. UI principles

- **One stage, everything else is a margin.** The video/scene feed owns the left two-thirds of the window. Double-click to expand it to the whole window.
- **Every on-screen number is diegetic.** Timecode, FPS, shutter, ISO, audio meters, REC, CAM letter — all positioned where a DP would expect them on a real monitor.
- **Cinema dark, not admin-panel dark.** Deep navy + purple/rose accents; glassy panels; monospaced tech strips; no flat enterprise gray.
- **One verb per button.** "Engage," "Analyze," "Take," "Expand." No dropdowns with six options buried inside.
- **Voice first, text fallback.** The director's primary interface is the microphone; the text box is a backup for noisy sets.

---

## 8. Technical shape

| Layer | Choice | Why |
|---|---|---|
| Shell | Electron | Desktop-class windowing, direct camera/mic access, offline-capable |
| Frontend | React + Vite + Tailwind + Three.js + Zustand | Fast HMR, 3D scene twin, glassmorphic UI |
| Live brain | **Gemini Live API** (`gemini-live-2.5-flash-preview`) | Native video + audio duplex, low latency, one model sees everything |
| Specialist brains | OpenAI GPT-4o / GPT-4o-mini | Strong structured-output reasoning, cheap inner loop |
| Image generation | Gemini 2.5 Flash Image → Imagen 4.0 → DALL·E 3 | Multi-provider fallback; Nano Banana adheres best to framing prompts |
| Backend | FastAPI + WebSockets | Simple, async, plays well with httpx streaming proxies |
| Storage | SQLite (shots / takes) + local PNG cache (scene images) | Zero-config, same-origin, survives restarts |

---

## 9. Where this goes

The demo is single-scene and single-user. The product is:

1. **Multi-user on set.** DP, script sup, and AD each get a tailored view of the same agents.
2. **Real camera ingest.** Blackmagic / NDI / SDI via a capture card, not a webcam.
3. **Plug into existing production tools.** StudioBinder, Milanote, Frame.io — read the shot list, write the take log back.
4. **Train on the director's own films.** Fine-tuned style LoRAs so "make this feel like a Fincher shot" actually converges to that director.
5. **On-prem deployment.** Studios will not send dailies to third-party clouds. Full offline build path.

---

## 10. Why now

Three things only became true in the last ~18 months:

- **Live multimodal LLMs are fast enough to sit on a monitor.** Gemini Live's duplex audio+video at ~300 ms round-trip is the enabling primitive.
- **Image models respect compositional prompts.** "Tight close-up, shoulders framed at bottom third" is a render you can actually get now, not hand-waved noise.
- **Structured-output reasoning is cheap.** GPT-4o-mini can produce reliable JSON critiques at a price point that lets you run five agents in parallel on every frame.

Put those three together and the director's shoulder is the obvious place for them to live.
