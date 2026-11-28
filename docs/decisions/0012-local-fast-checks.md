# ADR 0012: Comprovacions Locals Ràpides I CI Com A Autoritat

## Estat

Acceptada per la persona mantenidora el 12 d'octubre de 2026. Esmenada el 28 de
novembre de 2026: el build no fiable de previews executa `pnpm check:local`
(vegeu l'apartat Esmena).

## Context

El hook `pre-push` executava `pnpm validate`, la mateixa ordre que el workflow
`Quality`. Aquesta ordre inclou el build i tota la suite de Playwright als sis
projectes de navegador i viewport. Repetir-la a cada push local fa lenta la feina
diària i duplica comprovacions que la CI ja executa de manera autoritativa.

El requisit de la fase 1 «`pnpm validate` ha de ser la mateixa entrada utilitzada
pel hook de pre-push i per la CI» queda substituït, només pel que fa al hook
local, per aquesta decisió.

## Decisió

El hook `pre-push` executa `pnpm check:local`: formatació, lint, typecheck i
Vitest. No executa el build, les proves operatives de servidor ni la suite E2E.

El hook ràpid no autoritza lliurar sense provar. Si el canvi afegeix o modifica
un recorregut E2E, la persona que desenvolupa ha d'executar les proves E2E
afectades localment abans de declarar la feina feta; la CI continua executant la
suite completa.

La CI continua executant el gate complet: `pnpm check` (formatació, lint,
typecheck, Vitest i proves operatives) i `pnpm test:e2e` (build i Playwright),
equivalents a `pnpm validate`. El build no fiable de previews també manté
`pnpm validate`.

L'ordre `pnpm validate` no canvia i continua sent l'entrada completa per
reproduir la CI quan calgui.

## Conseqüències

- El feedback local és ràpid i la CI continua sent l'autoritat de les
  comprovacions obligatòries.
- Els errors que només detecten les proves de servidor o l'E2E no es veuen al
  hook; els de servidor es veuen a CI i els E2E afectats pel canvi s'han
  d'executar localment. Cal `pnpm check` o `pnpm validate` quan el canvi ho
  requereixi.
- `pnpm check:local` no substitueix cap comprovació obligatòria de CI ni les
  proves E2E que el canvi afecti.

## Esmena (28 de novembre de 2026): comprovacions del build de previews

### Context

Cada push a una PR amb l'etiqueta `preview` trigava uns 11 minuts. El job no
fiable `build` de `.github/workflows/preview.yml` descarregava els tres
navegadors de Playwright, executava `pnpm validate` complet (8 min 17 s) i les
proves E2E de preview (1 min 2 s). El job `Validate` de
`.github/workflows/quality.yml` ja executa aquestes mateixes comprovacions per a
la mateixa PR. El build de l'artefacte, `node tools/preview/build-artifact.mjs`,
trigava 9 segons.

### Decisió

Aquesta esmena substitueix la frase «El build no fiable de previews també manté
`pnpm validate`» de l'apartat Decisió.

- El job `Validate` de `quality.yml` continua sent l'autoritat obligatòria de
  `pnpm validate` i de les proves E2E de preview abans del merge a `main`.
- El job no fiable `build` de `preview.yml` executa `pnpm check:local`
  (formatació, lint, typecheck, Vitest, analítica i documentació).
- Després, el mateix job construeix i verifica l'artefacte amb
  `PUBLIC_PREVIEW="true" node tools/preview/build-artifact.mjs`. Aquest script
  fa el build d'Astro, comprova els enllaços interns i escriu el manifest amb
  el SHA-256 de cada fitxer.
- El job `build` no descarrega navegadors de Playwright ni executa
  `pnpm validate` ni proves E2E.
- Les fronteres de seguretat de `preview.yml` no canvien: `pull_request_target`,
  la condició d'`authorize`, cap secret, cap entorn, cap permís ni cap cache al
  job `build`, i la concurrència de `build` i `publish`.

### Conseqüències

- Una preview es publica en un o dos minuts en lloc d'uns 11.
- Una preview es pot publicar abans que `Validate` acabi, o encara que falli.
  La preview és un entorn de revisió, no de producció: el merge continua
  exigint `Validate` en verd.
- Un error que només detecten les proves de servidor o l'E2E apareix a
  `Validate`, no al job `build` de la preview.
