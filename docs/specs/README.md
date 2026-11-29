# Convenció D'Especificacions

## Propòsit

Les fases, les funcionalitats noves i les entregues amb canvis de comportament o
de model tenen una especificació a `docs/specs/`. L'especificació és la font de
veritat del seu objectiu, límits, entregues i acceptació; la checklist executiva
i l'evidència de validació viuen a la pull request.

L'especificació d'una fase viu a `docs/specs/phase-N/` amb els documents de
treball d'aquella fase; les especificacions autònomes de funcionalitat o
programa viuen directament a `docs/specs/`.

La skill portable [spec-authoring](../../.agents/skills/spec-authoring/SKILL.md)
aplica aquesta convenció en crear o revisar una especificació.

Les especificacions són documents públics i s'escriuen en català. No han de
contenir secrets, dades personals no publicables, textos heretats sense revisar
ni instruccions de desplegament no aprovades.

## Quan Cal Especificació

Requereixen especificació a `docs/specs/`:

- les fases del roadmap;
- les funcionalitats noves o els canvis observables de comportament públic,
  d'esquemes de contingut o d'operació;
- els programes de correcció o refactorització repartits en diverses entregues.

No requereixen especificació i s'entreguen directament en una pull request
acotada amb evidència de validació:

- les entrades i actualitzacions editorials dins del model vigent, governades
  per [`docs/editorial/guide.md`](../editorial/guide.md);
- les correccions d'errors que restauren un comportament ja especificat o
  documentat;
- les reconciliacions documentals, correccions d'enllaços o neteges que no
  canvien cap frontera ni comportament;
- les actualitzacions rutinàries de dependències o de skills fixades que
  mantenen el comportament existent.

## Estructura Obligatòria

Tota especificació utilitza els mateixos apartats, en aquest ordre:

1. `Estat`
2. `Objectiu`
3. `Límits i decisions confirmades`
4. `Resultats esperats`
5. `Dependències i ordre d'inici`
6. `Tasques, entregues i seguiment`
7. Un o més apartats de requisits específics
8. `Estratègia de tests i qualitat`
9. `Seguretat i privacitat`
10. `Fora d'abast`
11. `Criteris d'acceptació`

Els apartats de requisits específics recullen rutes, models, disseny, contingut,
operació o altres regles pròpies de l'entrega. Poden tenir noms de domini, com
`Rutes i navegació` o `Models de contingut`, i es divideixen en subseccions només
quan calgui. No s'afegeix una secció obligatòria buida: si no aporta requisits
nous, ha d'incloure una frase curta que n'indiqui la no aplicabilitat.

## Especificacions Curtes

Una funcionalitat d'una sola tasca o PR conserva tota l'estructura, però pot ser
concisa: una única fila a `Entregues i seguiment`, un llistat curt de requisits
i només les comprovacions pertinents. També ha de declarar els límits, el fora
d'abast i l'acceptació; la mida no justifica ometre'ls.

## Definició De Tasques

Abans de començar la implementació, l'especificació desglossa tot el treball en
una o més tasques. Cada tasca inclou identificador, abast i exclusió immediata,
dependències, resultat observable, comprovacions mínimes i una PR dedicada o una
raó explícita per agrupar-la amb una altra.

Els resultats i criteris d'acceptació defineixen el conjunt mínim de
comportaments observables i les exclusions, no la implementació. No justifiquen
generalitat especulativa ni funcionalitats no demanades.

La taula de seguiment mostra les tasques; una subsecció per tasca n'explica els
límits. La checklist detallada continua a la draft PR per evitar dues fonts de
veritat. Una necessitat nova es desglossa com a tasca nova o torna al backlog;
no amplia silenciosament una tasca activa.

## Seguiment I Actualització

- Els estats permesos són `Pendent`, `En curs`, `Bloquejada` i `Completada`.
- Una unitat només passa a `Completada` quan la seva PR està validada, revisada i
  fusionada.
- Cada draft PR enllaça l'especificació, identifica criteris coberts, registra
  comprovacions i evidencia els impactes aplicables.
- El títol de cada pull request identifica una única unitat de treball:
  - Tasca d'una fase (`TN.M`): `type(phase-N-tN.M): resum breu`.
  - Tasca d'una especificació autònoma (`TM`): `type(<spec>-tM): resum breu`, on
    `<spec>` és el nom del fitxer sense `.md` o el prefix curt declarat a la
    mateixa especificació. Quan l'especificació agrupa tasques en una sola PR,
    l'abast n'indica el rang, com `t1-t5`.
    Per exemple, per a la tasca existent `MS-01` de
    [`member-services.md`](member-services.md), el número de tasca és `t1` al
    títol: `feat(member-services-t1): afegeix els entrenaments funcionals`.
    L'identificador `MS-01` es manté a l'especificació.
  - Creació o edició només d'una especificació: `docs(specs-phase-N): resum breu`
    o `docs(specs-<spec>): resum breu`.
  - Canvis que [no requereixen especificació](#quan-cal-especificació):
    `type(scope): resum breu`, on `scope` nomena l'àrea afectada.
- Una decisió que canviï una frontera acceptada requereix primer un ADR. Una
  necessitat no prevista s'afegeix al backlog o crea una especificació pròpia;
  no amplia silenciosament una PR activa.

Les especificacions existents es mantenen com a registre de les decisions ja
preses. S'adapten a aquesta convenció quan es revisin substancialment; les noves
especificacions l'han de seguir des de la seva primera versió.

Quan una fase ja s'ha implementat, l'especificació conserva els requisits
històrics i afegeix el resultat real sense reescriure el pla com si sempre hagués
estat diferent. El registre de tancament ha d'indicar:

- l'estat final i les PR o commits efectivament fusionats;
- les tasques consolidades en una mateixa entrega;
- els requisits substituïts posteriorment i la fase que els va canviar;
- les desviacions d'abast acceptades i els criteris que encara impedeixen
  declarar la fase completada.

El codi i les proves descriuen el comportament implementat; l'especificació
continua governant si aquest comportament satisfà o no l'acceptació acordada.
