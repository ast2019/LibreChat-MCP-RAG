---
inclusion: always
---

# HiveGPT: project context for every session

Read this before working on the repository. It holds what the owner already told us, so they do
not have to repeat it. No secrets live here: never write passwords, API keys or tokens into this
file, the repository or a chat.

## The product

- HiveGPT is a Persian-first, RTL fork of LibreChat. It is live at **https://hivelink.co** and its
  repository is `ast2019/LibreChat-MCP-RAG`.
- The owner's admin account email is `admin@adminhivelinkaipanel.com`. We have never been given
  its password and must never ask for it in chat.
- It is deployed with **Coolify** using `docker-compose.yml`. The app reads
  `config/librechat.saas.yaml` (`CONFIG_PATH`). Secrets live in Coolify environment variables
  (see `.env.coolify.example`). A change reaches the site only after a redeploy from `main`.
- The services are `api` (port 80), Mongo, Meilisearch, rag_api, `ollama` (local models, not
  exposed outside the Docker network) and SearXNG. Web search uses Serper → SerpAPI → Tavily →
  SearXNG, and pages are read by Keenable (`api.keenable.ai`, an external service; keyless with a
  public rate limit, or `KEENABLE_API_KEY`).
- Local models: `hivegpt-local` (spec `local`; Persian translation and letters are done in its normal chat, Google Gemma 4 26B-A4B `gemma4:26b-a4b` since 0.40.73, thinking off, CPU) for everyone with local access,
  and `hivegpt-uncensored` (Qwen4-35B-A3B-Cyber; specs `local-uncensored`, `local-uncensored-think`) for admins only.
  Up to two local models stay in RAM (`LOCAL_MODEL_MAX_LOADED=2`). Ask before proposing a bigger local model.

## How the owner wants work done

- Work on a feature branch, open a PR to `main`, then **merge it yourself** and deliver the final
  version. Bump `VERSION` and add a dated section to `CHANGELOG.md` for each delivery.
- Answer the owner in Persian, plainly. Say what was verified and what was not; this sandbox
  cannot run the server or a browser, so UI changes are tested with Jest, not seen.
- Persian copy:
  - no Arabic vowel marks (fatha, damma, kasra, sukun); «لطفاً» and «مثلاً» keep their tanvin;
  - real half-spaces (ZWNJ, U+200C);
  - keys added in both `en` and `fa`.
- Product wording:
  - The local model class is «لوکال امن»; the admin-only local models are «لوکال امن خاص».
  - On public pages, local models are «هوش مصنوعی‌های خاص و لوکال». Never mention uncensored models
    publicly.
  - Users never see the host's name (OpenRouter, Ollama).
- The sign-in page shows the full comparison with similar services (GapGPT, Hoosha, ChatQT) on the
  page itself, beside the form or under it on mobile; no separate page, no scrolling on a laptop.
- Admin UI stays light: show only what a user has (no dash marks or counts); details live in the
  user sheet. Packs and their access (`grants`) are managed on the admin page, not in YAML.

## Open items

- **Pack access:** no pack has `grants` yet; the owner sets them on «پنل مدیریت ← بسته‌ها».
  After deploying 0.27.0 or later, run `npm run sync-user-packs` once from `/app` (not `/app/api`).
- **API (0.29.0):**
  - Done: caller tools in `/chat/completions`, `rateLimits.api` at 60/min, the OpenAPI document at
    `/api/docs`, and the Persian guide `docs/api/README.fa.md`.
  - Codex CLI is not supported (it needs custom tools on `/responses`).
  - The packaged host `createAgentChatCompletion` does not bind caller tools.
  - The local models is not suited to agent mode.
- **Agent browser (B1-B2 in 0.31.0, B3 in 0.32.0, B4 in 0.32.1):** see `docs/plans/agent-browser-fa.md`.
  - The owner's decisions: access per pack and per user in the admin panel like the other
    classes (off without a pack that includes it; admins always), `browserSessions` per pack
    (default 1), 10 browsers per server, refuse at RAM 85% or CPU 90% over the last minute with
    «ظرفیت فعلاً وجود ندارد، با پشتیبانی تماس بگیرید», a 3-minute idle close, and sign-in,
    CAPTCHA and payment by the user in a live view. Nothing is kept after a browser closes, and
    there is no automated CAPTCHA bypass.
  - The service is `deploy/browser` (plain Node ESM, tests with `node --test test/*.test.mjs`,
    real Chromium when Playwright's headless shell is installed). Its egress proxy is the barrier:
    Coolify puts every compose service on one network.
  - Users turn it on per chat from the composer's `+` menu («مرورگر Agent», a tool toggle that
    sets `ephemeralAgent.browser`); the tools are `packages/api/src/browser/tools.ts`, the user
    routes `/api/browser` (`user.ts`), the bar and live view `client/src/components/Chat/Input/Browser`.
  - The live view is an event stream (SSE) of frames plus POSTs for input, not a WebSocket, so it
    passes the proxies the chat stream passes. Only the owner may see or drive a browser.
  - Next: saved agents (only ordinary chats get the browser now).
  - A chat tool outside `manifest.json` must be in `nativeTools` (`api/server/services/ToolService.js`),
    or `loadToolDefinitions` drops it without an error while its tool context still reaches the
    prompt. The browser and office tools were missing until 0.33.0.
- **Local thinking (0.40.71):** the `Local` endpoint sends `reasoning_effort: none` (test `localThinking.spec.ts`); the clip wizard
  never lists local specs. Prove it on the server with `node config/check-local-thinking.js` (from `/app`).
- **Debug mode (0.33.0, persistent since 0.40.75):** admin «دیباگ» tab, `packages/api/src/debug`, owner
  guide `docs/saas/debug-fa.md`. Turn it on, reproduce, open the trace: `tool_definitions.skipped` names any
  tool dropped before the model and why. New trace points call `debugTrace(name, data)` from
  `~/debug/recorder` (a no-op unless a trace is recording); never pass message text or secrets.
  - Everything is in Mongo (data-schemas `debugStore`): the switch (`DebugSetting`, on until an admin turns
    it off, or a chosen time), share links (`DebugShare`, only the code's hash is looked up; the code is
    sealed with `encryptV3` so the tab can show it), lines (`DebugLog`, TTL `debug.retentionDays` = 7, cap
    `debug.maxLogLines`), process starts (`DebugBoot`, how each one ended). Wiring: `createDebugRuntime`
    in `runtime.ts`, called from `api/server/services/Debug.js`.
  - A link minted while debug is on (`session`) ends when debug is turned off or revoked; one minted while
    it is off needs an expiry. The tab lists, copies and revokes links (`/api/admin/debug/shares`).
  - `/api/debug/share/<code>` is one report (`report.ts`): ranked `problems` (stable `code`s the tab
    localizes), `sections` (app, boots, dependencies, errors, features), `logs` paged by `nextCursor`, plus
    the old fields (`remotion`, `hyperframes`, `codeBridge`...). Filters `?since=&level=&section=&q=&limit=&cursor=`.
    Probes (`probes.ts`) run in parallel, each within `debug.probeTimeoutMs`, cached `probeCacheSeconds`.
  - Writes are batched (`persist.ts`) off the request path. With debug off only warnings, errors, clip
    events (`setClipEventSink`), 5xx responses and the process start and end are stored.
  - Redaction: `redact.ts` (`maskShareLogText`) runs on every stored line and again on the share; meta
    fields that may hold user text (`text`, `prompt`, `content`...) are dropped in `capture.ts`.
  - The sign-in comparison lists it under «فرق ما» with «آزمایشی» (0.32.1).
- **Question form (0.34.0):** `ask_user_question` is on for every ordinary chat (capability in
  `config/librechat.saas.yaml`, equipped in `packages/api/src/agents/load.ts`; private and local
  specs only with their own flag). Questions may carry `recommended`; the form marks it
  «پیشنهادی» and «پیشنهادها خوب است» accepts them. Four questions per form at most (SDK limit).
  Browser steps are not repeated on resume (`createBrowserStepMemo` in `browser/tools.ts`).
- **Hermes Agent per user (0.40.76, experimental):** owner guide `docs/saas/hermes-fa.md`.
  - Access class `hermes` (user switch `hermesAccess`, pack grant `grants.hermes`, admins always, off otherwise),
    checked on every route and every model call. Setting a user to «خاموش» erases their Hermes (memory, skills,
    files); «پیش‌فرض» does not. Self-deletion also erases it.
  - Runtime: `deploy/hermes` supervisor (`hermes` service, `network_mode: none`, no Docker socket) runs one
    `hermes gateway` per user under its own uid and home on `hermes-data`; `hermes_egress` is its only way out
    (public-only web proxy, and model calls forwarded to `/api/hermes/llm/v1` with `HERMES_EGRESS_TOKEN`).
    The api adds the OpenRouter key, forces `hermes.llm.model`, holds and charges credits (context `hermes`).
  - Code: `packages/api/src/hermes` (client, `llm.ts` proxy, user/admin routes, debug section), page `/hermes`
    (`client/src/components/Hermes`, sidebar link), admin tab «Hermes». Worker tests: `node --test test/*.test.mjs`
    in `deploy/hermes`. The browser's `blocklist`, `address`, `egress` and `load` modules are copied there and
    `npm run verify:prod` checks the copies stay identical.
  - Not run on the server yet: the real Hermes process, its config keys, `read_only`, Coolify with
    `network_mode: none`, real RAM/CPU per instance. Per-instance CPU is a soft SIGSTOP/SIGCONT cap; disk is
    checked every 30 s.
- **Content tools (0.30.0, experimental):** the article wizard (`skill/article-writer`,
  `create_word_document`) and the slide builder (`skill/slide-builder`, `create_presentation`),
  in `packages/api/src/office`.
  - Plans: `docs/plans/article-wizard-fa.md` and `docs/plans/slides-builder-fa.md`.
  - Vazirmatn's TTFs for Word embedding live in `api/server/services/Office/fonts`.
  - The comparison marks «سرویس‌های مشابه» as «بعضی» for these rows: no competitor page was
    found to confirm or rule them out.
  - Not built yet: an in-chat preview of the pages and slides.
  - Each has one entry point, its «ساختن» row in the `+` menu. `isFeatureSkill` (data-provider
    `office.ts`) keeps their skills out of the skill lists; add a feature skill to
    `FEATURE_SKILL_NAMES` and `client/src/hooks/Input/featureSkills.ts` the same way.
- **Clip builder (0.40.0):** «کلیپ‌ساز» is a storyboard motion studio (`skill/clip-builder`,
  `packages/api/src/clip`, worker `deploy/remotion`, doc `docs/saas/clip-builder-fa.md`).
  - Since 0.40.25 clips are not made in ordinary chats: no «ساختن» row, `ephemeralAgent.clip` is ignored
    by `loadEphemeralAgent`, and `getSkillClipTools` is gone. Only the `/clip` wizard starts jobs.
  - Clips render as background `MediaJob`s of kind `clip` (own runner in `clip/jobs.ts`);
    the card is `client/.../Content/MediaJob.tsx`. One clip per turn and per user.
  - The worker's storyboard contract (`deploy/remotion/src/storyboard.mjs`) and the api's
    (`clip/scene.ts`) must stay in sync; `themeDrift.spec.ts` checks the shared lists.
  - The two engines are separate (0.40.72): «استوریبورد» (`deploy/remotion`) and «افکتدار» (`deploy/hyperframes`,
    `clip/effects/*`). The wizard picks one only through `clip/engines.ts` (`resolveBuildEngine`); a switched-off
    effects engine is refused (`unavailable`), never drafted as a storyboard. «سریع» was removed; a saved `quick`
    reads as `storyboard`. See `docs/saas/clip-engines-map-fa.md`.
  - Worker tests: `node --test test/*.test.mjs` in `deploy/remotion`; real Chromium gates with
    `REMOTION_E2E=1` (and `REMOTION_E2E_TTS=1` for Edge TTS, which needs network).
  - The `/clip` wizard page (phases 2a and 2b, `clipTools.wizard`, `packages/api/src/clip/wizard`): AI
    drafting, chat edits, estimate, image sources (off by default). Preview step is still a placeholder.
    Design, endpoints, credit rules and what was not tested: `docs/saas/clip-wizard-fa.md`.
  - Studio voices (0.40.53, `clipTools.studioVoices`, off by default): the owner uploads recordings in the back
    office «صداها» panel (`/api/admin/voices`, `packages/api/src/clip/studio`), builds route A (hosted clone) and
    route B (`deploy/voices` + `deploy/piper`, CPU; not network-isolated since 0.40.63, the tokens protect them), compares, publishes; published voices merge
    into the wizard catalogue as `provider: 'studio'` with gender/tone/age filters. Provider names never reach
    users. Owner guide: `docs/saas/studio-voices-fa.md`; plan and what was not run: `docs/saas/clip-engines-map-fa.md`.
  - Since 0.40.54 studio voices are on for the site, and route A is offered only with `ELEVENLABS_API_KEY`. The owner has no
    ElevenLabs account (only OpenRouter, which cannot clone), so production offers route B only (`availableRoutes: ['b']`).
  - Since 0.40.59 a failed route build logs `failure=<code> status=<http> detail=<service code>` and the voices service
    access log ends with its error code; read those two lines to see why route B was rejected.
  - Since 0.40.60 the voices service no longer rejects recordings whose container has no duration (`ffprobe` prints `N/A`, e.g.
    browser webm/opus): `probe_seconds` falls back to stream duration, then a full decode. Failed voices need a rebuild press.
