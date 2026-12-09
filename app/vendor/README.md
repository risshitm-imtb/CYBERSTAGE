# Vendored third-party files

These files are **not original project work**. They come from the taste skill and are redistributed under its MIT
licence (`LICENSE-taste-skill.txt`, "Copyright (c) 2026 Leonxlnx"). The licence audit is U4 in
`reports/stage4_8_frontend_design.md` §27.

| File | Upstream | Upstream git blob (original bytes) | SHA-256 of the file here | Modification |
|---|---|---|---|---|
| `app.css` | https://github.com/Leonxlnx/taste-skill, commit `6010f91a9935f1c167dfc500fb1a475681892e6b`, `skills/taste-skill/assets/app.css` | `865e4ed4804556aaff51897d22bf0c1bcbee9549` | `ce3bb8ffc81a1a4e953797b0530983f955d1a87b14f929d97f1e75f066c93a22` | A 3-line attribution header was prepended; nothing else changed |
| `charts.js` | same repository and commit, `skills/taste-skill/assets/charts.js` | `fa0f459448daef137ad85900809695ad2617f512` | `40445accc8ad9186b7fced239ac6c4ce37a7a7ae2cceb6893f1de7705b8619b8` | A 3-line attribution header was prepended; nothing else changed |
| `LICENSE-taste-skill.txt` | same repository and commit, `LICENSE` | `48a2f6640b81ff8eca9ce7f6a96337692713ef5b` | `4575a543ab88dad12ccea7d97e563d0bce5b448b06072e65d3264497dad326df` | None |

**Checking that only the header was added.** Strip the first 3 lines and re-hash:

```
tail -n +4 app/vendor/app.css | git hash-object --stdin     # 865e4ed4804556aaff51897d22bf0c1bcbee9549
tail -n +4 app/vendor/charts.js | git hash-object --stdin   # fa0f459448daef137ad85900809695ad2617f512
```

**Where they came from.** The files were copied on 2026-12-08 from the local Agylite bundle. That bundle's
`provenance.json` records them as unmodified ("PRESERVE"), MIT-licensed, pinned to the commit above. The GitHub API
confirmed the same blob hashes at that commit, and that the repository's only licence file is the MIT `LICENSE`.

**How the dashboard uses them.**
- `app.css` is the base stylesheet. The project's own `styles/tokens.css` and `styles/app.css` load after it and
  override its tokens and shell.
- `charts.js` is a classic script that defines the global `Charts`. Project code that adds to it (for example the
  Stage 4.8.2 replay strip) lives in `app/js`, never in this folder.

Any later change to a vendored file must be recorded in this table.
