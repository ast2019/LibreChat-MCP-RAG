# Shared clip assets (both clip engines)

One copy of the files the storyboard worker (`deploy/remotion`) and the effects worker
(`deploy/hyperframes`) both ship, so neither engine's image reads the other engine's folder.
Each Dockerfile copies them from here at build time (build context: the repository root):

- `deploy/remotion/Dockerfile`: `fonts/` into `/app/public/fonts` (next to Inter) and `music/` into
  `/app/public/music`, the paths the worker reads at run time (`staticFile('fonts/…')`, `staticFile('music/…')`).
- `deploy/hyperframes/Dockerfile`: `fonts/` into `/app/fonts` (`HF_FONT_DIR`) and `music/` into `/app/music` (`HF_MUSIC_DIR`).

In a checkout without Docker both workers find this folder by themselves
(`deploy/remotion/src/sharedAssets.mjs`, `fontDir()` and `musicDir()` in `deploy/hyperframes/src/render.mjs`).
`CLIP_SHARED_ASSETS_DIR` overrides the place for the storyboard worker. It is not `CLIP_ASSETS_DIR`,
which is the users' uploaded files volume (`/data/clip-assets`).

| Asset | Where | Source | License |
| --- | --- | --- | --- |
| Vazirmatn 33.003 (Regular, Bold, Black) | `fonts/Vazirmatn-*.ttf` | https://github.com/rastikerdar/vazirmatn (release v33.003) | SIL Open Font License 1.1, `fonts/Vazirmatn-OFL.txt` |
| Background music: `ambient`, `pulse`, `cinematic`, `lofi`, `uplift`, `suspense`, `playful`, `warm` | `music/*.mp3` | synthesised by `deploy/remotion/scripts/music.mjs` in this repository (original, no third-party recordings or samples) | CC0 1.0, `music/LICENSE.md` |

Only fonts under the SIL OFL 1.1 and music under CC0 1.0 or public domain go here. The music
manifest with the hashes is `deploy/remotion/music/manifest.json` (its `file` paths are relative to
this folder); both engines' tests fail when a file here has no row above.
