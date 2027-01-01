# Mermaid patterns

Show architecture, routing and data-flow changes as **Abans** then **Després**,
stacked vertically. Keep the same IDs and labels for unchanged participants.
Label branches and changed values in words, not just colour. Use one legend
above the pair:

🟩 Afegit · 🟥 Eliminat (només abans) · 🟨 Modificat

Use `flowchart TD` for decisions and `flowchart LR` for dependencies. Use these
classes and zero-based edge indices with `linkStyle` (adjust to the actual edge
order):

```text
classDef added fill:#1f883d,stroke:#0f5323,color:#ffffff
classDef removed fill:#cf222e,stroke:#82071e,color:#ffffff,stroke-dasharray:5 5
classDef changed fill:#9a6700,stroke:#633c01,color:#ffffff
linkStyle 0 stroke:#1f883d
```

GitHub renders a diagram with the dark theme when the viewer uses dark mode, so
the default text colour becomes light. Every fill carries an explicit text
`color` with at least 4.5:1 contrast. Never fill a node with a GitHub light-mode
background such as `#dafbe1` or `#fff8c5`: without a `color`, the light text of
the dark theme is unreadable on them (below 1.5:1). Use the palette above as
written, with its ratios:

| Class | Fill | Stroke | Text | Contrast |
| --- | --- | --- | --- | --- |
| added | `#1f883d` | `#0f5323` | `#ffffff` | 4.52:1 |
| removed | `#cf222e` | `#82071e` | `#ffffff` | 5.36:1 |
| changed | `#9a6700` | `#633c01` | `#ffffff` | 4.87:1 |

Unlike a `classDef`, the translucent `rect` overlays of a `sequenceDiagram` only
tint the theme background and keep its default text colour; `erDiagram` sets no
classes.

For message order use `sequenceDiagram`. Wrap affected messages in a rect: added
`rgba(31,136,61,0.35)`, removed `rgba(207,34,46,0.35)` only before, changed
`rgba(154,103,0,0.35)`. Example snippet for the after diagram:

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Servei
    C->>S: Envia la petició
    rect rgba(31,136,61,0.35)
        S-->>C: Retorna els nivells admesos
    end
```

For schema changes use `erDiagram`. Keep entity names stable and list changed
fields below the pair. Example:

```mermaid
erDiagram
    MODEL ||--o{ NIVELL : admet
    NIVELL {
        string nom
    }
```

These are illustrative snippets, not evidence from a running service. See the
[complete flow example](evidence-examples.md).
