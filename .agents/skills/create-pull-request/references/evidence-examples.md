# Catalan evidence examples

Illustrative only. Replace the sample values with observed results. Never
present these examples as test output.

## Public page change: event detail state

### Com es mostra l'estat d'un esdeveniment sense data?

🟩 Afegit · 🟥 Eliminat (només abans) · 🟨 Modificat

**Abans**

```mermaid
flowchart TD
    D["Detall de l'esdeveniment"] --> F["Data de la propera edició"]
    F --> H["HTML estàtic"]
```

**Després**

```mermaid
flowchart TD
    D["Detall de l'esdeveniment"] --> E{"Té data anunciada?"}
    E -->|Sí| F["Propera edició"]
    E -->|No| G["Esdeveniment actiu sense data"]
    F --> H["HTML estàtic"]
    G --> H
    classDef added fill:#1f883d,stroke:#0f5323,color:#ffffff
    classDef changed fill:#9a6700,stroke:#633c01,color:#ffffff
    class E,G added
    class D,F,H changed
    linkStyle 0,1,2,3,4 stroke:#1f883d
```

| Ruta | Viewport | Abans | Després |
| --- | --- | --- | --- |
| `/ca/esdeveniments/ultra-pirineu/` | 1280x720 | Sense estat per a una edició sense data | Missatge «Data per anunciar» |
| `/ca/esdeveniments/ultra-pirineu/` | 320x720 | Sense estat per a una edició sense data | Missatge «Data per anunciar» sense overflow |

In a real pull request, replace the table with the observed screenshots at both
viewports, add the routes and locales affected by the representative matrix in
the quality gate, and record the rest of the applicable evidence. Do not present
the diagram as proof that the page renders or passes its checks.

## Simple bug fix: same input, different output

**Entrada:** `GET https://mountainrunners.cat/ca/esdeveniments/ultra-pirineu/`

**Abans**

```html
<link rel="canonical" href="https://mountainrunners.cat/ca/esdeveniments/ultra-pirineu">
```

**Després**

```html
<link rel="canonical" href="https://mountainrunners.cat/ca/esdeveniments/ultra-pirineu/">
```

The real evidence must quote the observed HTML or command output with sanitized
fixtures, and the Verificació section must list the command that produced it.
