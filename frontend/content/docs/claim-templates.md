# Writing claim templates

In a results collection, claim templates say how one row of a result file becomes DAPPER claims: a proposition, scores, evidence that points at the exact bytes of each number, and the claim itself. No code of yours runs in the service; templates are text with placeholders, plus a fixed set of rules the manifest declares.

## Where templates live

Each template is a YAML file in `templates/`, listed in `collection.yaml`. A template binds to one row kind (`for: gene_phenotype`) or one edge kind (`for: member_of`).

```yaml
templates:
  - templates/gene.yaml
  - templates/gene_set.yaml
  - templates/roster.yaml
```

`odore templates generate DIR` writes a default template per row kind (a measurement claim) and per edge kind that defines a minted set (a roster claim), and adds them to this list. It does not overwrite a file you have edited unless you pass `--force`. Edit the wording freely, and add tier claims by hand.

## What a template uses from collection.yaml

Templates name things the manifest declares. From the PIGEAN collection:

```yaml
row_kinds:
  gene_phenotype:
    subject: {entity: Gene, column: gene}
    object: {entity: Trait}
    metrics: [combined, log_bf, prior]
    keep: [trait_group]

entities:
  Gene:
    id: "HGNC.SYMBOL:{value}"
  GeneSet:
    mint: GeneSet
    members_from: member_of
    library_dimension: library
  Trait:
    dimension: trait

relations:
  associated_with: biolink:associated_with
  relevant_to: urn:kpn:relation:relevant_to

metrics:
  combined:
    score_kind: SCORE
    scale: log posterior odds
    better: higher
    interpretation: >-
      PIGEAN combined log posterior odds of gene-trait association: direct
      GWAS evidence plus gene-set prior evidence; log scale, larger is stronger.
```

- **Entities** say how a value becomes an identifier: a CURIE pattern (`id`), a minted DAPPER object (`mint`, here a GeneSet with its full roster), or a dataset dimension (`dimension`). The prefix in an `id` pattern must be declared under `prefixes` ([Prefixes](/docs/prefixes)).
- **Relations** map the short names templates use to CURIEs. A template may also give a CURIE directly.
- **Metrics** give each score its kind, scale, direction and `interpretation`. The interpretation is copied into every score minted, so write it as you would in a methods section.

## A measurement claim

A measurement claim reports a row's scores as they are, with one piece of evidence per value. This is the first claim of the PIGEAN `gene` template:

```yaml
template: gene
version: 1.0.0
for: gene_phenotype

claims:
  - key: measurement
    proposition:
      statement: "The gene {subject.label} is associated with {object.label}."
      subject: "{subject.id}"
      relation: associated_with
      object: "{object.id}"
      scope: "PIGEAN gene-level assessment; trait_group={row.trait_group}; gene-set library {dataset.library}."
      kind: RESULT
    name: "PIGEAN measurement: {subject.label} - {object.label}"
    statement: >-
      PIGEAN assessed the association of {subject.label} with {object.label}
      (combined {metric.combined.text}; log BF {metric.log_bf.text}; prior
      {metric.prior.text}) over the {dataset.library} gene-set library.
    scores: [combined, log_bf, prior]
    evidence:
      per_metric: [combined, log_bf, prior]
      name: "PIGEAN {metric.name} evidence: {subject.label} - {object.label}"
      explanation: >-
        PIGEAN reported {metric.name} = {metric.text} for this association in
        {file.name}; the value locator pins the serialized number's byte span,
        so the measurement is re-verifiable against the file's sha256.
      evidence_source: "PIGEAN result file {file.name}"
    source_locator: "{file.name}#gene={subject.label}"
```

| Key | Meaning |
| --- | --- |
| `key` | The claim key. Queries serve claims by key (`claims: ["measurement"]`). |
| `proposition` | What is asserted: `statement`, `subject`, `relation`, `object`, optional `scope`, and `kind` (`RESULT`, `BIOLOGICAL_INTERPRETATION` or `UNSPECIFIED`). |
| `name`, `statement` | The claim's own name and statement. `statement` is required. |
| `scores` | Metrics that become ClaimScores on the claim. |
| `evidence.per_metric` | One EvidenceItem per metric, each with a ValueLocator: the file, the byte range and the exact text of the value. `name` and `explanation` are required. |
| `source_locator` | A pointer into the result file. |

## A tier claim

A tier claim classifies one score under a rule declared in the manifest. Thresholds are never implicit: the rule is named and versioned, and both appear in the evidence.

```yaml
tier_rules:
  gene-evidence-tiers:
    version: 0.1.0
    description: Evidence tiers for PIGEAN gene-level scores (combined, log_bf, prior).
    tiers:
      - {label: very strong, min: 3}
      - {label: strongly suggestive, min: 2}
      - {label: nominally significant, min: 1}
      - {label: not significant}
    direction: {supports_min: 1, otherwise: NEUTRAL}
```

Tiers are tried top-down and the first match wins; `min` is inclusive, and the last tier, with no `min`, catches the rest. `direction` gives the claim SUPPORTS at or above `supports_min`, otherwise the value of `otherwise`.

```yaml
  - key: tier-combined
    focus: combined
    classify: gene-evidence-tiers
    proposition:
      statement: "The gene {subject.label} is relevant to {object.label}."
      subject: "{subject.id}"
      relation: relevant_to
      object: "{object.id}"
      kind: BIOLOGICAL_INTERPRETATION
    name: "PIGEAN combined tier: {subject.label} - {object.label}"
    statement: >-
      {subject.label} is relevant to {object.label} with {tier.label} evidence
      based on the PIGEAN {dataset.library} model because its combined score
      is {metric.text}.
    scores: [combined]
    evidence:
      per_metric: [focus]
      source_claims: [measurement]
      name: "{claim.key} evidence: {subject.label} - {object.label}"
      explanation: >-
        The {metric.name} score {metric.text} falls in the '{tier.label}' tier
        of rule {rule.name} v{rule.version}.
      context: "PIGEAN {dataset.library} run for {object.label} (trait_group {row.trait_group})."
      assumptions: true
      evidence_source: "PIGEAN result file {file.name}"
    source_locator: "{file.name}#gene={subject.label}"
```

- `focus` names the metric being classified; `classify` names the rule.
- `per_metric: [focus]` grounds the evidence in that metric's bytes.
- `source_claims` names earlier claims in the same template that this one rests on. It needs a `classify` and a `context`.
- `assumptions: true` copies the manifest's `assumptions` into the evidence.

Two claims may share one proposition. In the `gene_set` template, `tier-joint` and `tier-marginal` assess the same "relevant to" proposition from two scores.

## A roster claim

An edge-kind template groups edges and makes one claim per group. PIGEAN's roster template makes one claim per gene set, from the `member_of` edges:

```yaml
template: roster
version: 1.0.0
for: member_of
group_by: to

claims:
  - key: roster
    proposition:
      statement: >-
        In the {dataset.library} gene-set library, the gene set {group.label}
        comprises {group.count} member genes; the exact roster is recorded in
        its content-addressed GeneSet entity.
      subject: "{group.id}"
      relation: has_members
      object: "{group.parent}"
      scope: "PIGEAN gene-set library {dataset.library} membership (observed roster)."
      kind: RESULT
    name: "PIGEAN roster: {group.label}"
    statement: >-
      The {dataset.library} gene-set library used by PIGEAN defines the
      membership of {group.label}: {group.count} genes observed in {file.name}.
    source_locator: "{file.name}#gene_set={group.label}"
```

An edge-kind template needs `group_by` and carries no scores or evidence, since edges have no metrics.

## Placeholders

| Placeholder | Value |
| --- | --- |
| `{subject.id}`, `{subject.label}` | The row's subject identifier and label. |
| `{object.id}`, `{object.label}` | The row's object. |
| `{row.COLUMN}` | A column of the row, from `keep`. |
| `{dataset.DIMENSION}` | The dataset's value of a dimension, such as `{dataset.library}`. |
| `{file.name}`, `{file.id}` | The result file. |
| `{collection.key}` | The collection's key. |
| `{metric.NAME.value}`, `{metric.NAME.text}` | A metric's number, and its exact text in the file. |
| `{metric.name}`, `{metric.text}` | The focus metric, or the current metric inside `per_metric` evidence. |
| `{tier.label}`, `{rule.name}`, `{rule.version}` | In a tier claim. |
| `{claim.key}` | The claim's key. |
| `{group.id}`, `{group.label}`, `{group.count}`, `{group.parent}` | In an edge-kind template. |

The collection's title is not available to templates, because it is not part of any claim's identity.

## What decides a claim's id

A claim's id is computed from its content. That content includes the rendered proposition, statement, scores and evidence, and the minting Activity that generated it. The Activity names three things: the template file (by its bytes), the result file (by its bytes), and a digest of the manifest's minting section.

The minting section of `collection.yaml` is: `collection`, `methods`, `attribution`, `prefixes`, `relations`, `dataset_dimensions`, `entities`, `row_kinds`, `edge_kinds`, `file_roles`, `metrics`, `tier_rules` and `assumptions`.

So:

- the same row, result file, template file and minting section always give the same claim id, in any release;
- any change to a template file's bytes, including a comment, re-addresses that template's claims;
- any change to the minting section, such as a metric's interpretation, a tier rule or a prefix, re-addresses every claim the collection mints, because its digest is part of every claim's minting Activity;
- `title`, `description`, `owners`, the `templates` and `queries` lists, and `docs` are outside the minting section. Editing them changes no claim id;
- a vocabulary mapping (`mappings/trait.tsv`) changes a dataset's trait value, and so the ids of that dataset's claims.

## When claims are minted

Publishing a release does not render any claims. The service mints a claim the first time a query serves the row behind it, checks it against its recorded id on every later serve, and counts each serve. A claim that no query has served yet is not stored, and is not returned by object reads ([Querying](/docs/querying)).

## Check your templates

```bash
odore collection validate "$HOME/src/my-collections/my-method"
```

It checks, without reading data, that each template's row or edge kind, metrics, focus, tier rule, relation and source claims exist and fit together. A placeholder that names nothing (a typo such as `{subjet.label}`) is caught when the template is first rendered, so before you publish to the service, plan a small test release (`odore release plan DIR --version V --only IBD`), publish it locally (`odore release publish DIR V`, without `--api`), and run a query against it with `odore query run`. For the full walk-through, see [Creating a collection](https://github.com/broadinstitute/claims-repository/blob/main/docs/creating-a-collection.md).
