# Especificació: Espai Dels Worktrees De L'Agent

## Estat

Completada. T1 i T2 es van fusionar a la
[PR #359](https://github.com/rboixaderg/mountain-runners/pull/359) (`b1349ba`)
i es van instal·lar al VPS el 4 de desembre de 2026.
Incident d'origen: el 3 de desembre de 2026 el volum de treball de l'agent
privat (11 GiB) es va omplir i una consulta va fallar amb `ERR_PNPM_ENOSPC`
durant la preparació del sandbox.

## Objectiu

Una consulta que no canvia cap fitxer no ha de deixar espai ocupat al volum de
treball, i un torn que no necessita les dependències del projecte no les ha
d'instal·lar.

## Límits I Decisions Confirmades

- El servei no classifica les peticions abans del torn: continua obrint un torn
  de Pi amb escriptura al worktree del tema, tal com descriu
  l'[ADR 0013](../decisions/0013-private-development-agent-boundary.md). La
  persona mantenidora va descartar un torn de només lectura sobre `main`, perquè
  canvia el sandbox i la frontera acceptada.
- Decisió confirmada: el servei elimina el worktree en acabar el torn si no hi
  ha cap feina, i instal·la les dependències només quan calen.
- Un worktree amb canvis, commits pendents, branca o PR no s'elimina mai en
  acabar el torn. La seva retenció continua sent la de la
  [retenció de worktrees](../../tools/server/agent/README.md#retenció-de-worktrees).
- L'aïllament del sandbox no canvia: les mateixes opcions de Podman, la mateixa
  imatge i la mateixa instal·lació `--offline --frozen-lockfile` amb el
  marcador de digest.

## Resultats Esperats

- Un torn que acaba sense canvis ni commits pendents, en un worktree en HEAD
  separat (detached), sense branca i sense PR vinculada, no deixa cap worktree
  al volum. El torn següent del mateix tema en crea un de nou al mateix camí,
  sobre l'`origin/main` actual, i la sessió de Pi continua.
- El servei ja no instal·la les dependències abans de cada torn del model. La
  primera ordre `pnpm`, `npx` o `node` del model en un worktree sense el
  marcador vigent les instal·la abans d'executar-se. Les ordres que no en
  depenen no les instal·len.
- Els gates i la reducció d'imatges preparen les dependències com fins ara.

## Dependències I Ordre D'Inici

No té cap dependència pendent. Les dues tasques són independents i es poden
fusionar en qualsevol ordre.

## Tasques, Entregues I Seguiment

| Tasca | Estat      | Dependències | Resultat verificable                                   | PR                                                              |
| ----- | ---------- | ------------ | ------------------------------------------------------ | --------------------------------------------------------------- |
| T1    | Completada | Cap          | Un torn sense feina elimina el seu worktree            | [#359](https://github.com/rboixaderg/mountain-runners/pull/359) |
| T2    | Completada | Cap          | El model instal·la les dependències només quan les usa | [#359](https://github.com/rboixaderg/mountain-runners/pull/359) |

Les dues tasques s'entreguen en una sola PR: totes dues corregeixen el mateix
incident i són petites.

### T1: Eliminar El Worktree D'Un Torn Sense Feina

**Abast:** `tools/server/agent/workflow/run-instruction.mjs`,
`tools/server/agent/repository/worktrees.mjs`, les seves proves i el README de
l'agent.

**Exclusió immediata:** no canvia la retenció periòdica ni els torns que
acaben amb error, temps esgotat, interrupció o una cerca pendent de
confirmació. Aquests torns conserven el worktree.

**Resultat observable:** després d'un torn respost sense canvis en un tema
sense PR, el worktree no és registrat a Git ni existeix al disc. Si l'eliminació
falla, el torn manté la resposta i el servei registra l'error.

**Comprovacions mínimes:** `pnpm test:server`.

### T2: Instal·lar Les Dependències Quan El Model Les Usa

**Abast:** `tools/server/agent/sandbox/arguments.mjs`,
`tools/server/agent/policy/development.mjs`,
`tools/server/agent/workflow/project-runner.mjs`, les seves proves i el README
de l'agent.

**Exclusió immediata:** no canvia la imatge, el `Containerfile`, l'ordre dels
gates ni la reducció d'imatges.

**Resultat observable:** un torn del model no executa cap preparació al
sandbox abans de començar. Una ordre `cat` del model no instal·la res. Una
ordre `pnpm`, `npx` o `node` instal·la les dependències una sola vegada per
digest, i després s'executa.

**Comprovacions mínimes:** `pnpm test:server`.

## Requisits Del Cicle Del Worktree

- L'eliminació només es fa quan el model ha acabat el torn amb normalitat i no
  hi ha cap feina per publicar.
- Les condicions s'avaluen just després del torn: no hi ha cap camí canviat, cap
  commit sense publicar, cap branca actual i cap PR vinculada al tema.
- L'eliminació usa `git worktree remove`. Les dependències generades i els
  fitxers ignorats desapareixen amb el worktree.

## Requisits De La Preparació Diferida

- Les ordres del model creen `.agent-runtime-tmp`, perquè és el seu `TMPDIR`.
- `pnpm`, `npx` i `node` executen abans la preparació vigent: la comprovació
  de la versió de pnpm, el digest i la instal·lació si el marcador no
  coincideix. Si la preparació falla, l'ordre falla amb el seu codi i el model
  en veu la sortida.
- El prompt del model indica que les dependències s'instal·len amb la primera
  ordre `pnpm`, `npx` o `node`.

## Estratègia De Tests I Qualitat

- Proves del flux del torn amb Git real: eliminació del worktree sense feina,
  conservació amb canvis o amb branca, recreació al torn següent i error
  d'eliminació.
- Proves de l'ordre del model executada amb `bash`, amb un `pnpm` fals al
  `PATH`, seguint el patró de `policy/offline-check.test.mjs`.
- `pnpm test:server`, `pnpm lint` i `pnpm format:check`.

## Seguretat I Privacitat

El canvi no amplia permisos, muntatges ni xarxa del sandbox. El model ja podia
executar la instal·lació i escriure `node_modules` al seu worktree. L'eliminació
només afecta worktrees sense feina, i abans es comprova que no hi hagi cap canvi
ni commit pendent.

## Fora D'abast

- Un torn de només lectura sobre `main` sense worktree.
- Compartir `node_modules` entre worktrees o canviar el magatzem de pnpm.
- Netejar les imatges antigues de Podman després de reconstruir la imatge del
  sandbox.

## Criteris D'acceptació

- Un torn respost sense canvis en un tema sense PR no deixa cap worktree.
- Un torn amb canvis, commits pendents, branca o PR conserva el worktree.
- Un torn del model que només llegeix fitxers no instal·la les dependències.
- La primera ordre `pnpm`, `npx` o `node` instal·la les dependències, i les
  següents amb el mateix digest no les tornen a instal·lar.
- `pnpm test:server` passa.
