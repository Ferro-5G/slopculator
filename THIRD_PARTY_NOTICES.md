# Third-party notices

Slopculator's own code is under the MIT License (see [LICENSE](LICENSE)). The builds include the following third-party software and fonts under their own licenses.

## Bundled in the web app (`dist/index.html`)

| Component | License | Notes |
| --- | --- | --- |
| React and React DOM | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| [Liquid Glass](https://github.com/unzoid/liquid-glass) (`@moerat/liquid-glass`) | [MIT](https://github.com/unzoid/liquid-glass/blob/main/LICENSE) | Draws every glass panel and the header switches. Copyright (c) 2026 Glass HQ; copyright (c) 2026 unzoid. |
| [three.js](https://github.com/mrdoob/three.js) | [MIT](https://github.com/mrdoob/three.js/blob/r187/LICENSE) | 3D surface renderer. Copyright © 2010-2026 three.js authors. |
| Base UI (`@base-ui/react`) | MIT | Dialogs, menus, sliders and switches. Copyright (c) 2019 Material-UI SAS. |
| Tailwind CSS | MIT | Its base styles and the utility classes the app uses are compiled into the stylesheet. Copyright (c) Tailwind Labs, Inc. |
| Lucide (`lucide-react`) | ISC | Icons. Copyright (c) Lucide Icons and Contributors; some icons derive from Feather (MIT, copyright (c) 2013-2023 Cole Bemis). |
| class-variance-authority | Apache-2.0 | Copyright 2022 Joe Bell. It brings in clsx (MIT, copyright (c) Luke Edwards). |
| tailwind-merge | MIT | Copyright (c) 2021 Dany Castillo. |
| Inter (via @fontsource-variable) | SIL Open Font License 1.1 | The interface font, embedded in the single-file build. Copyright 2016 The Inter Project Authors (`github.com/rsms/inter`). |
| Schibsted Grotesk (via @fontsource) | SIL Open Font License 1.1 | Used by the landing page and `/privacy`, not by the app. Latin subsets are embedded in those pages. Copyright 2023 The Schibsted-Grotesk Project Authors (`github.com/schibsted/schibsted-grotesk`). |
| Geist Mono (via @fontsource) | SIL Open Font License 1.1 | Latin subsets are embedded in the single-file build. Copyright 2024 The Geist Project Authors (`github.com/vercel/geist-font`). Exponent glyphs drawn from Geist Mono are added to the fonts bundled in the apps and to `src/assets/Superscripts.woff2`. |
| STIX Two Text (via @fontsource) | SIL Open Font License 1.1 | Latin and Greek subsets are embedded in the single-file build. Copyright 2001-2021 The STIX Fonts Project Authors (`github.com/stipub/stixfonts`). |

The app's surface and frosted-glass styles follow the pattern of T3 Code's web stylesheet (`github.com/pingdotgg/t3code`, MIT, copyright (c) 2026 T3 Tools Inc.).

## HVAC data and equations

`src/engine/hvac.ts` follows PsychroLib (MIT, copyright The PsychroLib Contributors) for moist-air properties, using equations and coefficients from the 2017 ASHRAE Handbook of Fundamentals, chapter 1. `src/engine/refrigerants-data.ts` holds values computed with CoolProp (MIT, copyright Ian Bell and others). Saturation pressures for R-448A, R-449A, and R-454B are scaled to published tables from Honeywell and Chemours. Neither library is bundled; `scripts/build-hvac-data.py` uses them to generate the data and test values.


## Build tools (not shipped)

Vite and its React, Tailwind and single-file plugins, vitest, fast-check, tsc-rs, TypeScript, playwright-core and Bombadil are used only to build and test.

Full license texts come with each package in `node_modules`. Check this list against the lockfiles before each release.
