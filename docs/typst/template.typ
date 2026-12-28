// Shared Typst 0.15 template for PulsarScript documentation PDFs.

#let accent = rgb("#4f46e5")
#let accent-soft = rgb("#eef2ff")
#let ink = rgb("#0f172a")
#let muted = rgb("#475569")
#let subtle = rgb("#64748b")
#let surface = rgb("#f8fafc")
#let surface-alt = rgb("#f1f5f9")
#let border = rgb("#cbd5e1")
#let border-light = rgb("#e2e8f0")

#let callout(body) = {
  block(
    width: 100%,
    breakable: true,
    fill: accent-soft,
    stroke: (left: 2.5pt + accent, rest: 0.4pt + rgb("#c7d2fe")),
    inset: (x: 10pt, y: 8pt),
    radius: (right: 3pt),
    above: 8pt,
    below: 8pt,
    text(size: 8.8pt, fill: ink, body),
  )
}

#let doc-table(columns: auto, headers: (), ..cells) = {
  let col-count = headers.len()
  block(
    width: 100%,
    breakable: true,
    above: 6pt,
    below: 10pt,
    table(
      columns: columns,
      inset: (x: 6pt, y: 5pt),
      align: left + top,
      stroke: (x: none, y: 0.4pt + border-light),
      fill: (_, y) => if y == 0 {
        surface-alt
      } else if calc.even(y) {
        surface
      } else {
        none
      },
      table.header(
        ..headers.map(h => text(size: 7.6pt, weight: "bold", fill: ink, h)),
      ),
      ..cells.pos().map(c => text(size: 7.7pt, fill: ink, c)),
    ),
  )
}

#let part-divider(label: "", title: "", subtitle: "") = {
  pagebreak(weak: true)
  v(26%)
  block(
    width: 100%,
    stroke: (left: 4pt + accent),
    inset: (left: 16pt, y: 6pt),
    [
      #if label != "" {
        text(size: 9pt, weight: "bold", tracking: 0.12em, fill: accent, upper(label))
        v(6pt)
      }
      #text(size: 24pt, weight: "bold", fill: ink, title)
      #if subtitle != "" {
        v(6pt)
        text(size: 11pt, fill: muted, subtitle)
      }
    ],
  )
  pagebreak(weak: true)
}

#let pulsar-doc(
  title: "PulsarScript Documentation",
  subtitle: "",
  category: "DOCUMENTATION",
  version: "PulsarScript v1.4 · Bytecode v4 · SPEC v1.0",
  date: "December 2026",
  show-outline: true,
  outline-depth: 3,
  body,
) = {
  set document(
    title: title,
    author: "PulsarDynamics",
  )

  set page(
    paper: "a4",
    margin: (top: 24mm, bottom: 22mm, left: 17mm, right: 17mm),
    header: context {
      if counter(page).get().first() > 1 {
        block(
          width: 100%,
          inset: (bottom: 4pt),
          stroke: (bottom: 0.4pt + border-light),
          grid(
            columns: (1fr, auto),
            align: (left, right),
            text(size: 7.8pt, fill: subtle, title),
            text(size: 7.8pt, weight: "medium", fill: accent, "PulsarScript v1.4"),
          ),
        )
      }
    },
    footer: context {
      if counter(page).get().first() > 1 {
        block(
          width: 100%,
          inset: (top: 4pt),
          stroke: (top: 0.4pt + border-light),
          grid(
            columns: (1fr, auto),
            align: (left, right),
            text(size: 7.8pt, fill: subtle, "PulsarDynamics · PulsarScript Documentation"),
            text(size: 7.8pt, fill: subtle, "Page " + counter(page).display("1 / 1", both: true)),
          ),
        )
      }
    },
  )

  set text(
    font: "Avenir Next",
    size: 9.2pt,
    fill: ink,
    lang: "en",
  )

  set par(
    leading: 0.62em,
    spacing: 0.78em,
    justify: false,
  )

  set list(indent: 1em, body-indent: 0.5em, spacing: 0.45em)
  set enum(indent: 1em, body-indent: 0.5em, spacing: 0.45em)

  // Inline code pill.
  show raw.where(block: false): it => box(
    fill: surface-alt,
    inset: (x: 2.5pt, y: 0pt),
    outset: (y: 1.5pt),
    radius: 2pt,
    text(font: "Menlo", size: 7.6pt, fill: rgb("#1e293b"), it),
  )

  // Block code card.
  show raw.where(block: true): it => block(
    width: 100%,
    breakable: true,
    fill: surface,
    stroke: (left: 2.5pt + accent, rest: 0.4pt + border-light),
    inset: (x: 10pt, y: 8pt),
    radius: (right: 3pt),
    above: 6pt,
    below: 9pt,
    text(font: "Menlo", size: 7.4pt, fill: ink, it),
  )

  show link: it => text(fill: accent, it)

  // Heading hierarchy with orphan prevention.
  show heading: set text(fill: ink, weight: "bold")
  show heading: set block(sticky: true)

  show heading.where(level: 1): it => {
    v(12pt, weak: true)
    block(
      width: 100%,
      inset: (bottom: 4pt),
      stroke: (bottom: 0.8pt + border),
      text(size: 14pt, weight: "bold", fill: ink, it.body),
    )
    v(5pt, weak: true)
  }

  show heading.where(level: 2): it => {
    block(
      width: 100%,
      above: 10pt,
      below: 4pt,
      sticky: true,
      text(size: 11pt, weight: "bold", fill: ink, it.body),
    )
  }

  show heading.where(level: 3): it => {
    block(
      width: 100%,
      above: 8pt,
      below: 3pt,
      sticky: true,
      text(size: 9.6pt, weight: "bold", fill: muted, it.body),
    )
  }

  show heading.where(level: 4): it => {
    v(5pt, weak: true)
    text(size: 9pt, weight: "bold", fill: accent, it.body)
  }

  // Cover page.
  block(
    width: 100%,
    [
      #v(1mm)
      #grid(
        columns: (auto, 1fr),
        gutter: 10pt,
        align: horizon,
        image("pulsar-logo.png", width: 28pt),
        [
          #text(size: 10.5pt, weight: "bold", fill: ink, "PulsarScript")
          #linebreak()
          #text(size: 7.8pt, fill: subtle, "PulsarDynamics · Sandboxed Scripting Language for PulsarOS")
        ],
      )
      #v(9mm)
      #box(
        fill: accent-soft,
        inset: (x: 8pt, y: 3pt),
        radius: 3pt,
        text(size: 7.2pt, weight: "bold", tracking: 0.1em, fill: accent, upper(category)),
      )
      #v(4mm)
      #text(size: 23pt, weight: "bold", fill: ink, hyphenate: false, title)
      #if subtitle != "" {
        v(3.5mm)
        text(size: 10.2pt, fill: muted, subtitle)
      }
      #v(5mm)
      #line(length: 100%, stroke: 1.5pt + accent)
      #v(3mm)
      #grid(
        columns: (auto, auto, 1fr),
        gutter: 18pt,
        [
          #text(size: 7pt, weight: "bold", fill: subtle, "VERSION")
          #linebreak()
          #text(size: 8.4pt, weight: "medium", fill: ink, version)
        ],
        [
          #text(size: 7pt, weight: "bold", fill: subtle, "UPDATED")
          #linebreak()
          #text(size: 8.4pt, weight: "medium", fill: ink, date)
        ],
        [
          #text(size: 7pt, weight: "bold", fill: subtle, "PUBLISHER")
          #linebreak()
          #text(size: 8.4pt, weight: "medium", fill: ink, "PulsarDynamics")
        ],
      )
    ],
  )

  if show-outline {
    v(6mm)
    block(
      width: 100%,
      fill: surface,
      stroke: 0.5pt + border-light,
      radius: 4pt,
      inset: (x: 12pt, y: 9pt),
      [
        #set text(size: 8.1pt)
        #set par(leading: 0.36em, spacing: 0.36em)
        #show outline.entry: set block(above: 0.28em, below: 0.22em)
        #show outline.entry.where(level: 1): it => {
          v(2.5pt, weak: true)
          strong(it)
        }
        #outline(
          title: text(size: 10pt, weight: "bold", fill: ink, "Contents"),
          indent: 1.2em,
          depth: outline-depth,
        )
      ],
    )
    pagebreak(weak: true)
  }

  body
}
