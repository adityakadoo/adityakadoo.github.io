---
title: "Content blocks"
date: 2026-08-18T12:00:00+05:30
draft: true
math: true
tags: [markdown, diagrams]
description: "Demo of the multi-format content IR: diagrams, plots, scenes, and interactive fallbacks"
toc: true
footer: true
clip: false
---

## Why this note exists

This page is ordinary markdown, with ++underline++ available as an extension, plus typed **content blocks** that stay structured until HTML, PDF, audio, or video asks for a renderer.

Inline math still works: the regret identity $R_T = Tp^\star - \sum_t \mathbb{E}[r^t]$ is a real node in the IR, not leftover dollar signs for the browser to scrape.

## Static blocks

:::note
Callouts keep nested markdown. They print as boxes and speak their caption, then their body.
:::

A football diagram from a fenced block (Latex line drawing by default; `style=pitch` keeps a green field):

```svg-football-field
home=4-3-3
away=5-3-2
caption=Home 4-3-3 versus away 5-3-2
```

A one-off raw SVG, wrapped in the same figure frame:

```svg
caption=Two labelled points
<svg viewBox="0 0 320 120" width="320" height="120">
  <line x1="40" y1="70" x2="280" y2="70" stroke="var(--diagram-ink)" stroke-width="1.5"/>
  <circle cx="80" cy="70" r="6" fill="var(--diagram-1)"/>
  <circle cx="240" cy="70" r="6" fill="var(--diagram-2)"/>
  <text x="80" y="50" text-anchor="middle" font-family="var(--font-body)" font-size="14" fill="var(--diagram-ink)">A</text>
  <text x="240" y="50" text-anchor="middle" font-family="var(--font-body)" font-size="14" fill="var(--diagram-ink)">B</text>
</svg>
```

A function graph from LaTeX-like math, with tunable domain and ticks:

```graph
y = x^2
xmin=-3
xmax=3
xstep=1
ylabel=y
caption=A parabola
```

```graph
y = x + 10
xmin=0
xmax=8
xstep=2
xlabel=x
ylabel=y
caption=A line
```

A bar chart from a JSON spec (the same SVG is reused for PDF and video stills):

```plot
{
  "type": "bar",
  "caption": "Toy regret for three epsilon-greedy variants",
  "x": ["G1", "G2", "G3"],
  "y": [12, 8, 3],
  "yLabel": "regret"
}
```

A continuous law, a discrete law, and an explicit mass function:

```stat
X \sim \mathcal{N}(0,1)
shade=-1,1
caption=Standard normal, one standard deviation
```

```stat
X \sim \mathrm{Bin}(10, 0.3)
caption=Binomial with n=10 and p=0.3
```

```stat
type=discrete
x=0,1,2,3,4
p=0.1,0.2,0.4,0.2,0.1
caption=An explicit discrete distribution
```

A schematic region, a zoomed country outline, and the full world:

```map
caption=Coastal belt
region=Coast,cream,18.2 72.6,19.3 72.6,19.3 73.4,18.2 73.4
icon=city,Mumbai,19.076,72.877
icon=city,Pune,18.520,73.856
```

```map
caption=Western India
base=world
fit=features
region=India,cream
icon=city,Mumbai,19.076,72.877
icon=city,Pune,18.520,73.856
```

```map
caption=The world
base=world
fit=world
```

A mermaid graph (HTML renders it; other targets use the caption):

```mermaid caption="Markdown compiles to an IR, then to HTML, PDF, audio, and video"
flowchart LR
  md[Markdown] --> ir[Content IR]
  ir --> html[HTML]
  ir --> pdf[PDF]
  ir --> audio[Audio]
  ir --> video[Video]
```

## Motion

:::clip
The short-form video renderer can isolate this section.

```scene
{
  "caption": "A marker travels left to right across the frame",
  "duration": 4,
  "width": 720,
  "height": 240,
  "objects": [
    {"id": "dot", "type": "circle", "r": 14, "fill": "accent"},
    {"id": "label", "type": "text", "text": "t", "fill": "ink", "fontSize": 20}
  ],
  "keyframes": [
    {"t": 0, "dot": {"cx": 40, "cy": 120}, "label": {"x": 40, "y": 80}},
    {"t": 1, "dot": {"cx": 680, "cy": 120}, "label": {"x": 680, "y": 80}}
  ]
}
```
:::

Print/PDF hides the live SVG animation and shows the keyframe strip instead.

## Interactive data

Markdown pipe tables, CSV, and JSON share the same viewer on the live page: sort (shift-click for a second key), search, stacked column filters, pagination, `describe()`, and copy as CSV. Print/PDF keeps a static snapshot of the original table or pretty-printed JSON.

Ordinary markdown tables are interactive too:

| species    | n  | mean sepal |
| ---------- | -- | ---------- |
| setosa     | 10 | 4.86       |
| versicolor | 10 | 6.10       |
| virginica  | 10 | 6.57       |

Load a CSV from `public/content-data/` (build-time; path must stay under that folder):

```csv src="/content-data/courses/demo/iris.csv" caption="Iris measurements from a CSV file"
```

Inline CSV works the same way:

```csv caption="A tiny inline CSV"
sepal,petal
5.1,1.4
4.9,1.4
4.7,1.3
7.0,4.7
```

JSON arrays of objects default to the table viewer, with a Tree toggle:

```json src="/content-data/courses/demo/trials.json" caption="Epsilon-greedy trials as a table or a tree"
```

Nested JSON opens as a toggle tree (search, expand/collapse, copy path or JSON):

```json src="/content-data/courses/demo/config.json" caption="Trainer config as a JSON tree"
```

Inline dataset and json-tree specs still work:

```interactive
{
  "kind": "dataset",
  "caption": "A tiny dataset of sepal measurements.",
  "columns": ["sepal", "petal"],
  "rows": [
    [5.1, 1.4],
    [4.9, 1.4],
    [4.7, 1.3],
    [7.0, 4.7]
  ]
}
```

```json-tree
{
  "caption": "A nested JSON tree you can toggle open.",
  "data": {
    "algorithm": "epsilon-greedy",
    "params": { "epsilon": 0.1, "horizon": 1000 },
    "arms": ["a", "b", "c"]
  }
}
```

A missing file surfaces an error instead of an empty figure:

```csv src="/content-data/courses/demo/missing.csv" caption="This file does not exist"
```

## Display math

$$
\lim_{T \to \infty} \frac{R_T}{T} = 0
$$

## Animated derivation

Kept lines (`=>`) stay on the page and in print. Transient lines (`~`) morph on the incoming row as you scroll — and reverse if you scroll back up.

You do not have to rewrite the whole equation each time: `replace X with Y` patches the previous step. To force a morph pair without clashing with TeX subscripts, mark groups as `\morph{id}{tex}` (or `{{tex}}#id`) and later write only `\morph{id}{new}`.

Narration reads the starting equations once, then only what changed. Scroll the proof to play each kept step; scroll back up to reverse it.

```derivation caption="Solve for a and b"
a+b = 5; a^{2} - b^{2} = 5
=> (a+b)(a-b) = 5
~ replace (a+b) with 5
=> a-b = 1
~ (a+b)+(a-b) = 6
~ replace (a+b)+(a-b) with 2a
=> a = 3
~ b = 5-a
=> b = 5-3 = 2
```
