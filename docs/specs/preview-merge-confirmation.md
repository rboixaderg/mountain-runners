# Especificació: Confirmació del merge en dos passos

## Estat

Defineix l'entrada del
[backlog](../backlog.md#fusionar-quan-la-persona-dona-la-feina-per-validada).
L'acceptació de l'esmena consta a
[l'ADR 0013](../decisions/0013-private-development-agent-boundary.md).
T1 i T2 s'han fusionat. Les proves de l'entrega són simulades; els controls
reals i l'aprovació explícita de la primera fusió continuen pendents a T8.6.

Són posteriors a aquest pla la [sincronització prèvia al merge](agent-sync-before-merge.md)
i les correccions de l'auditoria: la [T2](agent-audit-remediation.md#t2-què-pot-fusionar-merge)
exclou infraestructura, la [T11](agent-audit-remediation.md#t11-estats-que-bloquegen-sense-sortida)
afegeix la via acotada de reconciliació d'operador, la [T16](agent-audit-remediation.md#t16-detalls-de-la-confirmació-del-merge)
fa caducar les preguntes i respon a confirmacions fora de context, i la
[T26](agent-audit-remediation.md#t26-aplicar-lesmena) retira la reparació de CI.

L'opció A substitueix el flux textual de T2. Els requisits textuals de T2 es conserven com a registre i no són vigents.
Per al flux vigent, vegeu
[Confirmació amb botons (T3)](#confirmació-amb-botons-t3).

## Objectiu

La T3 permet que un membre verificat publiqui la versió revisada amb dos botons
al mateix tema, sense haver d'escriure `/merge`.

## Límits I Decisions Confirmades

La persona mantenidora ha aprovat l'opció A. Els botons substitueixen la via
textual de T2. Es mantenen les formes de `/merge`, la pertinença verificada,
els controls del SHA i la branca, les comprovacions obligatòries en verd i
el squash sense auto-merge ni excepcions d'administrador. La fusió a `main`
inicia la cadena de desplegament existent. El servei no en garanteix el
resultat ni tanca cap PR sense fusionar. L'aprovació editorial no autoritza
cap merge.

Derivat de T8.9, de l'ADR 0009 i del backlog, sense decisió nova:

- L'avís de preview confirmada fixa el SHA del merge. La T1 va substituir el
  SHA que abans fixava el seguiment de CI.
- Es conserven les fronteres de l'ADR 0009 i de l'etiqueta `preview`: només
  branques del repositori principal, revalidació abans d'actuar i
  `preview-revoked` amb precedència.
- El servei no pot provar que la persona ha obert l'enllaç: anuncia la versió
  revisada i registra la confirmació, sense afirmar cap lectura.

## Resultats Esperats

- Un membre verificat prem «Publicar al web» a l'avís vigent i rep la pregunta
  si la versió és apta. Si la CI està pendent, rep un avís per tornar-ho a provar.
- Només aquest membre pot confirmar la versió fixada o cancel·lar la pregunta.
- `/merge` conserva les formes i els controls.

## Dependències I Ordre D'Inici

- Previews de la fase 6 i etiqueta `preview`.
- Esmena de l'ADR 0013 acceptada abans de començar la implementació.
- La T2 depèn de la T1: sense el SHA de la preview confirmada, la pregunta no pot
  autoritzar-lo.
- Abans d'activar cal verificar els controls. L'alineació de les instruccions
  formava part de la T2. La primera fusió real necessita l'aprovació explícita
  de la persona mantenidora.

## Tasques, Entregues I Seguiment

| Tasca | Estat      | Dependències                  | Resultat verificable                                               | PR                                                              |
| ----- | ---------- | ----------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------- |
| T1    | Completada | Esmena ADR 0013               | El merge fixa el SHA de la preview confirmada i lliurada           | [#294](https://github.com/rboixaderg/mountain-runners/pull/294) |
| T2    | Completada | T1 i esmena ADR               | «Sí, a producció» a la pregunta autoritza aquell merge i cap altre | [#298](https://github.com/rboixaderg/mountain-runners/pull/298) |
| T3    | En curs    | T1, T2 i esmena de l'ADR 0013 | La mateixa persona valida i confirma amb botons                    | Pendent                                                         |

### T1: Fixació Del Merge A La Preview Confirmada

**Abast:** el seguiment de la preview, la resolució del merge, les proves,
`tools/server/agent/README.md` i, si el pin de CI hi queda incorrecte,
[`docs/operations/agent.md`](../operations/agent.md).

**Exclusió immediata:** no afegeix cap pregunta ni canvia el sandbox, el token,
l'etiqueta o el publicador. `/merge` conserva les formes i la resta de controls.

**Resultat observable:** el merge resol la PR i el SHA de l'última preview
confirmada i lliurada, i refusa si no n'hi ha cap de vigent.

**Comprovacions mínimes:** `pnpm test:server`.

**PR:** una sola,
`feat(phase-8-merge-confirmation-t1): pin the merge to the confirmed preview`.

### T2: Confirmació Del Merge Amb Pregunta I Resposta

**Abast:** la pregunta i la confirmació a `tools/server/agent/`, les proves,
`tools/server/agent/README.md` i l'alineació de les instruccions d'agents
(`AGENTS.md`, `CONTRIBUTING.md`, [`docs/ai-assistant.md`](../ai-assistant.md)) i de
la documentació operativa i d'arquitectura afectada
([`docs/architecture.md`](../architecture.md),
[`docs/operations/agent.md`](../operations/agent.md) i
guies).

**Exclusió immediata:** no canvia les formes de `/merge`, la reparació de CI, els
avisos, el build de la preview, el component de GitHub ni el transport de
Telegram. No afegeix cap credencial.

**Resultat observable:** una validació explícita a l'avís vigent ofereix la
pregunta, i la resposta «Sí, a producció» (normalitzada) d'aquella persona a
aquella pregunta fusiona la PR i el SHA fixats.

**Comprovacions mínimes:** `pnpm test:server`, sense cap merge real.

**PR:** una sola,
`feat(phase-8-merge-confirmation-t2): confirm the merge with a question and a reply`.

### T3: Confirmació amb botons

**Abast:** transport de Telegram, flux de preview i merge, guia de Pi,
documentació afectada i proves. **Exclusió:** canvis a `/merge`, credencials,
desplegament i proves amb fusions reals. **PR:** una sola, amb la revisió de
seguretat del diff complet. **Comprovacions mínimes:** `pnpm format:check`,
`pnpm lint`, `pnpm docs:check` i `pnpm test:server`.

## Confirmació amb botons (T3)

1. L'avís de preview confirmada inclou «Publicar al web». Només compta
   l'identificador de l'avís vigent que el servei ha desat al tema. Si la CI
   està pendent o hi ha comprovacions en curs, el servei explica que encara
   estan acabant i demana tornar a prémer el botó en uns minuts. Si hi ha una
   versió més nova, una branca endarrerida o un bloqueig d'infraestructura,
   conserva els avisos i el camí de sincronització aplicables.
2. En validar, el servei envia la pregunta fixa sobre l'impacte a producció amb
   «Sí, publicar a producció» i «Cancel·lar». Només la persona que ha iniciat
   la validació pot usar-los. Un altre membre rep un avís privat i la pregunta
   continua vigent. El vincle desat inclou la persona, el tema, l'avís, la
   pregunta, la PR i el SHA. La pregunta caduca al cap de 24 hores i és d'un
   sol ús. En confirmar, el servei torna a comprovar la pertinença, que no hi
   hagi feina més nova i tots els controls de l'ADR 0013 abans de fusionar.
3. El pont rep `message` i `callback_query` i deduplica per `update_id` a la
   cua SQLite. Rebutja clics fora del grup privat o tema, contra missatges que
   no són del bot o de persones sense pertinença verificada. Respon sempre a
   Telegram amb un termini acotat i sense dades internes. Les dades del botó
   trien només una acció admesa, mai la PR ni el SHA. El servei resol aquests
   valors de `publications` i `merge_questions` a partir del missatge real i
   la clau de sessió. Si retirar el teclat falla, no canvia el resultat.
4. El text lliure no autoritza el merge. Si algú pregunta com publicar al web,
   Pi indica que premi «Publicar al web» a l'avís de preview. Això no canvia
   l'aprovació editorial dels esborranys de notícies o blog.

Les proves de T3 simulen els dos clics, la cancel·lació, un no-membre, un segon
membre, dades de botó manipulades, un avís antic, clics concurrents o repetits,
CI pendent, pertinença revocada i feina posterior al tema. Comproven que només
la confirmació autoritzada pot demanar una única fusió amb el SHA fixat i que
`/merge` continua operatiu.

## Fixació Del Merge (T1)

- L'únic que fixa el SHA és l'avís de preview confirmada i lliurada, amb
  l'identificador del missatge desat després de l'enviament; un enviament fallit o
  incert no deixa cap vincle i un verd de CI no és cap prova de lliurament.
- Només compta l'avís de la preview confirmada de la publicació més nova. Una
  publicació posterior sense avís confirmat no permet tornar a l'anterior.
  L'exclusió original d'una petició manual de preview al tema és històrica:
  l'agent ja no admet aquella petició.
- El merge exigeix PR oberta, no esborrany, base `main`, repositori principal, cap
  igual al SHA, comprovacions obligatòries en verd, branca al dia, etiqueta
  `preview` i cap `preview-revoked`. No fusiona si en falta res, si el lliurament és
  pendent o incert o si hi ha feina més nova que l'avís.
- Aprovada la T1, totes les formes de `/merge` resolen el SHA nou; la sintaxi i la
  resta de controls no canvien. `/merge <PR> <SHA>` pot reconciliar un resultat
  desconegut sense cap preview nova. La reconciliació no executa cap merge.

## Pregunta fixa de T2 (històric)

Aquest text és el de T2. Els botons de T3 el substitueixen.

El servei fa la pregunta només quan es compleixen totes aquestes condicions:

- El missatge és una resposta al missatge de l'avís vigent, identificat per
  l'identificador que el servei ha desat, i l'autor és membre verificat del grup en
  aquell moment. El transport actual només sap que respon a un missatge del bot: la
  T2 conserva la identitat exacta de la resposta (mateix grup, tema, missatge i
  bot) des de l'actualització fiable fins al maneig, i denega `external_reply`,
  cites, reenviaments, edicions i fitxers o llegendes.
- El text sencer, normalitzat (espais, majúscules i minúscules i puntuació final),
  coincideix exactament amb una validació d'una llista tancada. «La feina està
  validada» n'és l'exemple; «Perfecte» no hi és. No hi ha coincidència parcial ni
  difusa, i les variants queden pendents.
- La preview compleix [Fixació del merge](#fixació-del-merge-t1), i el tema no té
  feina més nova ni cap merge en curs o desconegut per a aquella PR.

El servei reconeix la validació i comprova l'autorització sense el model.
La sincronització prèvia al merge pot obrir un torn de Pi si hi ha un conflicte.
El classificador del pla original es va retirar a la T19 de l'auditoria.
El servei respon a la validació amb aquesta pregunta fixa, i res més:

> Segur que vols donar aquesta feina per acabada? Si confirmes, els canvis
> d'aquesta versió es fusionaran i es publicaran a producció si el desplegament
> acaba bé. Respon «Sí, a producció» a aquest missatge per confirmar.

La pregunta queda fixada a l'avís, a la PR i el SHA vigents i a la persona. El
servei en desa l'identificador després d'un enviament confirmat; si l'enviament
falla o és incert, no hi ha cap pregunta vàlida. Un avís substituït per un de més
nou també és inert. Qualsevol altre text (inclosa una validació fora de l'avís
vigent) segueix el camí actual i no fusiona res.

## Confirmació textual de T2 (històric)

- Només compta la resposta directa «Sí, a producció» a aquella pregunta, de la
  mateixa persona verificada, comprovada de nou, al mateix grup i tema, en un
  missatge escrit pel servei i amb l'identificador exacte desat. Es conserva la
  mateixa identitat de resposta i els mateixos denegats que a la pregunta, i no
  s'autoritza a partir de text citat ni de noms visibles.
- No compta cap confirmació solta sense ser resposta a la pregunta, ni un «Sí»
  sol, ni el d'una tercera persona, ni un missatge copiat, reenviat, citat o
  editat, ni buit ni amb altre text. La normalització tancada retalla i col·lapsa
  espais, ignora majúscules i minúscules, accents, comes, la preposició opcional
  «a» i els signes finals `.` o `!` (accepta variants com «si, produccio» o
  «sí, Produccio», però rebutja «?» o text afegit); el servei no entén prosa i no
  llegeix cap PR ni SHA del text. El transport manté només missatges nous: una
  edició no autoritza res, i un cop enviada i admesa una confirmació vàlida no es
  pot editar ni anul·lar a la cua.
- Un canvi de SHA, la retirada de l'etiqueta `preview`, una preview revocada o una
  feina nova invaliden la pregunta. La confirmació no es recondueix mai a un
  altre SHA.
- Si tot es compleix, fa l'única operació de merge existent amb el SHA fixat i
  mètode squash. La fusió és a `main` i el desplegament segueix
  `.github/workflows/artifact.yml` i els controls de producció; el servei no en
  garanteix el resultat ni en consulta l'estat. Cap bypass, auto-merge ni
  desplegament per part del servei, i cap PR tancada sense fusionar.
- Una comprovació fallida o no concloent no fusiona i respon en llenguatge planer.

## Idempotència I Reconciliació

- Una confirmació repetida o una pregunta duplicada no fusionen dues vegades,
  encara que el servei es reiniciï.
- Un resultat desconegut no es repeteix: es llegeix la PR. Si GitHub la mostra
  fusionada, es tanca i s'informa. La via original amb `/merge <PR> <SHA>`
  es manté; ja no és l'única, segons la T11 de l'auditoria.
- Un reinici o un estat incert fallen en tancat: no es repeteix cap merge ni se
  n'inventa el resultat.
- La traça privada registra autor, moment, PR, SHA i mètode, sense el text de la
  conversa.

## Estratègia De Tests I Qualitat

Se segueix [l'estratègia de proves](../testing-strategy.md). Les proves són de
servidor (`pnpm test:server`) amb Telegram i GitHub simulats, i no fusionen cap PR.

- T1: preview confirmada i lliurada vigent; sense cap preview; confirmació d'un cap
  anterior; lliurament pendent o incert; sense etiqueta; amb `preview-revoked`; feina
  més nova; publicació posterior sense avís confirmat; verd de CI no enviat;
  identificador desat només després de l'enviament; SHA opcional igual i diferent;
  resultat desconegut reconciliat amb `/merge <PR> <SHA>` sense preview nova.
- T2, pregunta: l'exemple acceptat; «Perfecte»; validació incrustada en més text;
  resposta a un avís anterior; avís substituït; autor no verificat; feina més nova;
  preview pendent, sense etiqueta o revocada; enviament de la pregunta fallit o
  incert.
- T2, confirmació: «Sí, a producció» i variants normalitzades («si, produccio»,
  «sí, Produccio», «si a produccio»); «Sí» solt; «Sí, a producció?» interrogatiu;
  confirmació solta sense resposta; tercera persona o una altra persona
  verificada; pertinença revocada o no comprovable entre passos; missatge copiat,
  reenviat, citat o editat; buit o amb altre text; identificador desconegut;
  missatge no escrit pel servei; `external_reply`, cita, reenviament, edició,
  fitxer o llegenda; SHA mogut; etiqueta retirada; preview revocada; feina nova;
  duplicat; reinici; estat incert; cap PR tancada sense fusionar.
- Comprovació manual: cap merge real; després de l'activació aprovada.

## Seguretat I Privacitat

Aquests requisits es deriven de les decisions anteriors; no són decisions noves.

- La confirmació afegeix una via d'autorització, així que el servei només pot
  autoritzar el que ha desat ell mateix: una dada del text o del client no tria la
  PR ni el SHA.
- La mateixa persona, tema i identificador de pregunta eviten que una confirmació
  copiada, citada o d'un altre fil autoritzi res. Un enviament incert, una lectura
  fallida o una pertinença no verificada deneguen l'acció, i cap camí concedeix
  permís per defecte.
- La confirmació no arriba al model ni al sandbox, no amplia la xarxa ni les
  credencials, i la traça no desa el text de la conversa.
- La fusió inicia el desplegament; el risc és explícit i la primera fusió real
  requereix l'aprovació de la persona mantenidora.

## Fora D'Abast

- Interpretar prosa com a autorització o afegir altres vies de confirmació.
- Canviar les formes o els controls de `/merge` més enllà de la font del SHA que
  proposa l'esmena, o tractar «publica-la» com una autorització de merge.
- Consultar l'estat de producció o corregir permisos d'Actions, el flux de la
  preview o qualsevol defecte aliè.
- Afegir una operació de GitHub, una credencial o un permís nou.
- Auto-merge, desplegament manual, bypass d'administrador o canvis de protecció.
- Editar `AGENTS.md` o `CONTRIBUTING.md` en el lliurament de l'especificació;
  la T2 els alinea.
- Fer cap merge real durant les proves o la verificació.

## Criteris D'Acceptació

1. L'esmena original de T1 i T2 es va fusionar abans d'implementar aquelles
   tasques. L'opció A de T3 té l'aprovació de la persona mantenidora i la seva
   esmena s'inclou al mateix lliurament. Això no activa permisos. La primera
   fusió real requereix l'aprovació explícita de la persona mantenidora.
2. El merge fixa el SHA de la preview confirmada i lliurada, amb l'identificador
   del missatge desat després de l'enviament. No fusiona sense preview vigent, amb
   un cap anterior, amb lliurament pendent o incert, sense etiqueta, amb
   `preview-revoked`, amb feina més nova o amb una publicació posterior sense avís
   confirmat. Les formes de `/merge` no canvien; `/merge <PR> <SHA>` reconcilia un
   incert sense preview nova, sense repetir ni saltar controls.
3. «Publicar al web» a l'avís vigent, premut per un membre verificat, obre la
   pregunta sense iniciar cap torn de model. Si la CI està pendent, indica que
   cal tornar a prémer el botó en uns minuts.
4. Un clic fora de context, dades de botó manipulades o text lliure no autoritzen
   cap fusió. Un altre membre no pot confirmar ni cancel·lar la pregunta i rep
   un avís privat. El pont deduplica els clics a la cua i respon a Telegram.
5. Només «Sí, publicar a producció» premut per la mateixa persona a la pregunta
   vigent fusiona amb squash la PR i el SHA fixats, després de les comprovacions.
   «Cancel·lar» consumeix la pregunta sense fusionar. La pregunta caduca al cap
   de 24 hores.
6. Una comprovació fallida o no concloent, un canvi de SHA, la retirada de
   l'etiqueta o una preview revocada no fusionen i responen en llenguatge planer.
7. Una confirmació duplicada, també després d'un reinici, o un estat incert no
   fusionen dues vegades i fallen en tancat.
8. La confirmació no passa pel model, no afegeix credencials ni operacions de
   GitHub i no resol la PR ni el SHA a partir de dades del client.
9. Cap prova no fa cap merge real; la verificació manual queda per a després de
   l'activació aprovada.
