#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml", "rdflib", "linkml-runtime"]
# ///
"""Cross-record scientific-content checks and an authored-text paragraph renderer.

    uv run tools/scientific_claims.py examples/example_scientific_account.yaml

This assembles supplied text; it does not infer scientific conclusions. Use the
provenance linter for complete schema, identifier, and provenance validation.
"""
from __future__ import annotations

import argparse
import re
import sys
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "identity"))
from dapper_identity import DOC_GROUPS, compact_identifier, digest_of, load_schema


class Index(dict):
    """{id: (class, node)} for the records of a document, plus the ids it declares
    under `_external`: DAPPER records held in another document or a repository."""

    external: frozenset = frozenset()


def index_document(document: dict) -> Index:
    index = Index({node["id"]: (cls, node)
                   for group, cls in DOC_GROUPS.items()
                   for node in (document.get(group) or [])
                   if isinstance(node, dict) and isinstance(node.get("id"), str)})
    declared = document.get("_external")
    index.external = frozenset(compact_identifier(i) for i in declared if isinstance(i, str)) \
        if isinstance(declared, list) else frozenset()
    return index


def class_of(ref: str, nodes: dict) -> str | None:
    """The class of a referenced record: a local one's own, or, for an id the
    document declares external, the class its identifier names."""
    if ref in nodes:
        return nodes[ref][0]
    if ref in getattr(nodes, "external", ()) and digest_of(ref):
        return compact_identifier(ref).partition(":")[2].partition(".")[0]
    return None


def _refs(node: dict, field: str) -> list[str]:
    value = node.get(field)
    return [v for v in (value if isinstance(value, list) else [value]) if isinstance(v, str)]


@lru_cache(maxsize=None)
def _schema():
    return load_schema()


@lru_cache(maxsize=None)
def _accepts(expected: str | tuple, actual: str | None) -> bool:
    """A reference to `expected` accepts it or any subclass (a CausalLink is a
    Proposition; a MechanisticModel is an ExplanatoryModel). A tuple accepts any of its classes."""
    if actual is None:
        return False
    if isinstance(expected, tuple):
        return any(_accepts(e, actual) for e in expected)
    if actual == expected:
        return True
    return expected in _schema().class_ancestors(actual)


def _find_cycle(edges: dict[str, set[str]]) -> list[str] | None:
    """One directed cycle as a node list (first node repeated), or None."""
    state: dict[str, int] = {}
    stack: list[str] = []

    def visit(u: str) -> list[str] | None:
        state[u] = 1
        stack.append(u)
        for v in sorted(edges.get(u, ())):
            if state.get(v) == 1:
                return stack[stack.index(v):] + [v]
            if not state.get(v):
                found = visit(v)
                if found:
                    return found
        state[u] = 2
        stack.pop()
        return None

    for u in sorted(edges):
        if not state.get(u):
            found = visit(u)
            if found:
                return found
    return None


def _graph_parents(graph: dict, nodes: dict[str, tuple[str, dict]]) -> dict[str, set[str]]:
    """Each variable's causes in a graph, from its links."""
    parents: dict[str, set[str]] = {}
    for entry in graph.get("links") or []:
        link = nodes.get(entry.get("link") if isinstance(entry, dict) else None, (None, {}))[1]
        if isinstance(link.get("cause"), str) and isinstance(link.get("effect"), str):
            parents.setdefault(link["effect"], set()).add(link["cause"])
    return parents


def check_structural_causal_model(nid: str, scm: dict,
                                  nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Specifications and equations agree with the SCM's own graph."""
    problems = []
    if scm.get("has_feedback") is True:
        problems.append((nid, "a StructuralCausalModel must be acyclic; has_feedback must not be true"))
    variables = set(_refs(scm, "variables"))
    parents = _graph_parents(scm, nodes)
    specified = set()
    for i, spec in enumerate(scm.get("variable_specifications") or []):
        if not isinstance(spec, dict):
            continue
        where, var = f"{nid}.variable_specifications[{i}]", spec.get("variable")
        if var not in variables:
            problems.append((where, f"{var} is not in this model's variables"))
        if var in specified:
            problems.append((where, f"{var} is specified more than once"))
        specified.add(var)
        if spec.get("distribution") and parents.get(var):
            problems.append((where, f"{var} has causes in the model; give it an equation, not a distribution"))
    explained = set()
    for i, equation in enumerate(scm.get("equations") or []):
        if not isinstance(equation, dict):
            continue
        where, outcome = f"{nid}.equations[{i}]", equation.get("outcome")
        if outcome not in variables:
            problems.append((where, f"{outcome} is not in this model's variables"))
        if outcome in explained:
            problems.append((where, f"{outcome} has more than one equation"))
        explained.add(outcome)
        inputs, causes = set(_refs(equation, "inputs")), parents.get(outcome, set())
        if inputs != causes:
            problems.append((where, f"inputs must be exactly {outcome}'s causes in the graph: "
                             f"missing {sorted(causes - inputs)}, extra {sorted(inputs - causes)}"))
    return problems


DIRECTED = {"SUPPORTS", "DISPUTES", "MIXED"}
MEDIATED = {"CONTROLLED_DIRECT_EFFECT", "NATURAL_DIRECT_EFFECT", "NATURAL_INDIRECT_EFFECT"}


def check_causal_estimand(nid: str, estimand: dict,
                          nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """An estimand's variables are distinct and belong to its model."""
    problems = []
    treatment, outcome, mediator = (estimand.get(k) for k in ("treatment", "outcome", "mediator"))
    if treatment is not None and treatment == outcome:
        problems.append((nid, "treatment and outcome must differ"))
    if estimand.get("estimand_kind") in MEDIATED and not mediator:
        problems.append((nid, f"{estimand['estimand_kind']} needs a mediator"))
    directed = sorted(ref for ref, (cls, node) in nodes.items() if cls == "Claim"
                      and node.get("proposition") == nid and node.get("direction") in DIRECTED)
    if directed and not estimand.get("predicted_change"):
        problems.append((nid, f"claim {directed[0]} gives a direction on this estimand; state the change "
                         "its model predicts in predicted_change, so the direction reads against it"))
    model_cls, model = nodes.get(estimand.get("explanatory_model"), (None, {}))
    if _accepts("CausalGraph", model_cls):
        variables = set(_refs(model, "variables"))
        named = [("treatment", treatment), ("outcome", outcome), ("mediator", mediator)]
        named += [(f"interventions[{i}]", e.get("variable"))
                  for i, e in enumerate(estimand.get("interventions") or []) if isinstance(e, dict)]
        for field, var in named:
            if isinstance(var, str) and var not in variables:
                problems.append((f"{nid}.{field}", f"{var} is not in the model's variables"))
    return problems


def check_discriminating_experiment(nid: str, experiment: dict,
                                    nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Predictions stay within the experiment's estimands and tested
    propositions, and at least two of them on one estimand differ."""
    problems = []
    estimands, tests = set(_refs(experiment, "estimands")), set(_refs(experiment, "tests"))
    by_estimand: dict[str, set[tuple]] = {}
    for i, prediction in enumerate(experiment.get("predictions") or []):
        if not isinstance(prediction, dict):
            continue
        where = f"{nid}.predictions[{i}]"
        estimand, proposition = prediction.get("estimand"), prediction.get("proposition")
        if estimand not in estimands:
            problems.append((where, f"{estimand} is not one of the experiment's estimands"))
        if proposition not in tests:
            problems.append((where, f"{proposition} is not one of the propositions the experiment tests"))
        if not _accepts("CausalEstimand", nodes.get(estimand, (None, {}))[0]):
            problems.append((where, f"{estimand} must resolve to CausalEstimand"))
        holds = prediction.get("proposition_holds", True) is not False
        by_estimand.setdefault(estimand, set()).add((proposition, holds, prediction.get("predicted_change")))
    if not any(len({(p, h) for p, h, _ in group}) > 1 and len({c for _, _, c in group}) > 1
               for group in by_estimand.values()):
        problems.append((nid, "no estimand has differing predictions from two propositions (or one "
                         "proposition holding and failing), so the experiment does not discriminate"))
    treated = set()
    for ref in estimands:
        estimand = nodes.get(ref, (None, {}))[1]
        treated |= {estimand.get("treatment"), estimand.get("outcome")}
    for var in _refs(experiment, "instruments"):
        if var in treated:
            problems.append((f"{nid}.instruments", f"{var} is a treatment or outcome of an estimand, "
                             "not an instrument for one"))
    return problems


def target_variables(cls: str | None, proposition: dict) -> set[str] | None:
    """The variables a causal proposition is about: a link's cause and effect, an
    estimand's treatment and outcome. None for a proposition with no variables."""
    if _accepts("CausalLink", cls):
        return {proposition.get("cause"), proposition.get("effect")} - {None}
    if _accepts("CausalEstimand", cls):
        return {proposition.get("treatment"), proposition.get("outcome")} - {None}
    return None


DIRECT_BASES = {"IN_CONTEXT", "BY_ANALOGY"}


def check_evidence_basis_variables(nid: str, claim: dict,
                                   nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """IN_CONTEXT and BY_ANALOGY say the evidence is on the proposition's own
    variables. When the evidence carrying the claim's direction names the
    variables it measured, at least one item must name all of them."""
    if claim.get("evidence_basis") not in DIRECT_BASES:
        return []
    cls, proposition = nodes.get(claim.get("proposition"), (None, {}))
    wanted = target_variables(cls, proposition)
    if not wanted:
        return []
    carrying = [nodes.get(ref, (None, {}))[1] for ref in _refs(claim, "has_evidence")]
    carrying = [e for e in carrying if e.get("direction") == claim.get("direction")]
    named = [set(_refs(e, "measured_variables")) for e in carrying if e.get("measured_variables")]
    if named and not any(wanted <= v for v in named):
        return [(nid, f"evidence_basis {claim['evidence_basis']} says the evidence is on the proposition's own "
                      f"variables, but no evidence carrying its direction measured all of {sorted(wanted)}; "
                      "evidence on other variables makes the basis INDIRECT")]
    return []


GENOTYPE_PROPOSITIONS = {"GeneticAssociation": "genotype", "CausalLink": "cause"}


def check_genetic_estimates(nid: str, claim: dict,
                            nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """A GeneticEffectEstimate's sign follows an effect allele, so the claim's
    proposition must be about a GenotypeVariable."""
    estimates = [ref for ref in _refs(claim, "has_score")
                 if nodes.get(ref, (None, {}))[0] == "GeneticEffectEstimate"]
    if not estimates:
        return []
    cls, proposition = nodes.get(claim.get("proposition"), (None, {}))
    field = next((f for c, f in GENOTYPE_PROPOSITIONS.items() if _accepts(c, cls)), None)
    variable = nodes.get(proposition.get(field) if field else None, (None, {}))[0]
    if variable != "GenotypeVariable":
        return [(nid, f"GeneticEffectEstimate {ref} needs a proposition about a GenotypeVariable "
                 "(a GeneticAssociation, or a CausalLink caused by one), whose effect allele "
                 "gives the estimate its sign") for ref in estimates]
    return []


def check_genetic_effect_estimate(nid: str, score: dict) -> list[tuple[str, str]]:
    """Study counts agree with each other."""
    problems = []
    studies = score.get("number_of_studies")
    if isinstance(studies, int) and studies > 1 and score.get("meta_analysis") is not True:
        problems.append((nid, f"{studies} studies combined is a meta-analysis; set meta_analysis: true"))
    if score.get("meta_analysis") is False and isinstance(studies, int) and studies != 1:
        problems.append((nid, "meta_analysis is false but number_of_studies is not 1"))
    counts = [score.get(k) for k in ("number_of_cases", "number_of_controls")]
    total = score.get("sample_size")
    if all(isinstance(c, int) for c in counts) and isinstance(total, int) and sum(counts) > total:
        problems.append((nid, f"cases and controls ({sum(counts)}) exceed sample_size ({total})"))
    return problems


def check_causal_graph(nid: str, graph: dict,
                       nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """A graph's links stay inside its variable set, appear once, and form a
    DAG unless the graph declares feedback."""
    problems = []
    variables = set(_refs(graph, "variables"))
    edges: dict[str, set[str]] = {}
    seen = set()
    for i, entry in enumerate(graph.get("links") or []):
        if not isinstance(entry, dict) or not isinstance(entry.get("link"), str):
            continue
        where, ref = f"{nid}.links[{i}]", entry["link"]
        if ref in seen:
            problems.append((where, f"{ref} appears more than once in this graph"))
        seen.add(ref)
        cls, link = nodes.get(ref, (None, {}))
        if not _accepts("CausalLink", cls):
            problems.append((where, f"{ref} must resolve to CausalLink; found {cls or 'no local record'}"))
            continue
        for mechanism in _refs(entry, "via_mechanism"):
            if not _accepts("Mechanism", nodes.get(mechanism, (None, {}))[0]):
                problems.append((where, f"via_mechanism {mechanism} must resolve to Mechanism"))
        cause, effect = link.get("cause"), link.get("effect")
        for end in (cause, effect):
            if isinstance(end, str) and end not in variables:
                problems.append((where, f"{end} is not in this graph's variables"))
        if isinstance(cause, str) and isinstance(effect, str):
            edges.setdefault(cause, set()).add(effect)
    cycle = _find_cycle(edges)
    if cycle and graph.get("has_feedback") is not True:
        problems.append((nid, "directed cycle without has_feedback: " + " -> ".join(cycle)))
    if not cycle and graph.get("has_feedback") is True:
        problems.append((nid, "has_feedback is true but the graph has no directed cycle"))
    return problems


def check_scientific_content(nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Return (location, problem) pairs; schema validation checks record shapes."""
    problems = []
    targets = {
        "Proposition": {"explanatory_model": "ExplanatoryModel"},
        "CausalLink": {"explanatory_model": "ExplanatoryModel",
                       "cause": "CausalVariable", "effect": "CausalVariable"},
        "CausalGraph": {"variables": "CausalVariable"},
        "StructuralCausalModel": {"variables": "CausalVariable"},
        "CausalEstimand": {"explanatory_model": "ExplanatoryModel", "treatment": "CausalVariable",
                           "outcome": "CausalVariable", "mediator": "CausalVariable"},
        "MechanisticModel": {"variables": "CausalVariable"},
        "GeneticAssociation": {"explanatory_model": "ExplanatoryModel", "genotype": "GenotypeVariable",
                               "associated_variable": "CausalVariable"},
        "DiscriminatingExperiment": {"tests": "Proposition", "addresses_gaps": "KnowledgeGap",
                                     "estimands": "CausalEstimand", "instruments": "CausalVariable"},
        "Claim": {"proposition": "Proposition", "has_score": "ClaimScore", "has_evidence": "EvidenceItem"},
        "ScientificAccount": {"framing": "Framing", "component_claims": "Claim",
                              "conclusion_claims": "Claim", "explanatory_model": "ExplanatoryModel",
                              "identified_gaps": "KnowledgeGap",
                              "proposed_experiments": "ProposedExperiment"},
        "KnowledgeGap": {"concerns": "Proposition"},
        "Hypothesis": {"proposition": "Proposition", "alternative_to": "Hypothesis"},
        "EvidenceItem": {"source_claims": "Claim", "target_proposition": "Proposition",
                         "explanatory_model": "ExplanatoryModel", "measured_variables": "CausalVariable"},
        "Paragraph": {"scientific_account": "ScientificAccount", "value_locators": "ValueLocator"},
        "ValueLocator": {"file": "File"},
        "Panel": {"part_of": "File", "source_data": "File"},
        "File": {"source_data": "File"},
        "ClaimScore": {"value_locators": "ValueLocator", "value_derivations": "ValueDerivation"},
        "ValueDerivation": {"operands": ("ValueLocator", "ValueDerivation")},
        "Pipeline": {"definition": "File"},
        "Activity": {"pipeline": "Pipeline"},
        "AccountCollection": {"members": "ScientificAccount", "was_revision_of": "AccountCollection"},
    }
    for nid, (cls, node) in nodes.items():
        for field, expected in targets.get(cls, {}).items():
            refs = _refs(node, field)
            if len(refs) != len(set(refs)):
                problems.append((f"{nid}.{field}", "references must be distinct"))
            for ref in refs:
                actual = class_of(ref, nodes)
                if not _accepts(expected, actual):
                    problems.append((f"{nid}.{field}", f"{ref} must resolve to "
                                     f"{' or '.join(expected) if isinstance(expected, tuple) else expected}; "
                                     f"found {actual or 'no local record'}"))
        if cls == "ScientificAccount":
            problems.extend(check_account_shape(nid, node, nodes))
        if cls == "Activity":
            problems.extend(check_activity_steps(nid, node, nodes))
        if cls == "Claim":
            for ref in _refs(node, "has_evidence"):
                evidence = nodes.get(ref, (None, {}))[1]
                target = evidence.get("target_proposition")
                if target and target != node.get("proposition"):
                    problems.append((nid, f"evidence {ref} targets a different proposition"))
            if node.get("evidence_basis") == "UNTESTED" and node.get("direction") not in (None, "UNKNOWN"):
                problems.append((nid, "an UNTESTED claim has no evidence to give it a direction; "
                                 f"omit direction or use UNKNOWN, not {node['direction']}"))
            problems.extend(check_genetic_estimates(nid, node, nodes))
            problems.extend(check_evidence_basis_variables(nid, node, nodes))
        if cls == "Hypothesis" and nid in _refs(node, "alternative_to"):
            problems.append((f"{nid}.alternative_to", "a hypothesis is not an alternative to itself"))
        if cls == "DiscriminatingExperiment":
            problems.extend(check_discriminating_experiment(nid, node, nodes))
        if cls == "GeneticEffectEstimate":
            problems.extend(check_genetic_effect_estimate(nid, node))
        if cls == "Paragraph":
            problems.extend(check_citation_occurrences(nid, node, nodes))
            problems.extend(check_text_pointers(nid, node, nodes))
            for ref in _refs(node, "describes"):
                actual = class_of(ref, nodes)
                if actual and not any(_accepts(c, actual) for c in DESCRIBABLE):
                    problems.append((f"{nid}.describes", f"{ref} is a {actual}; a paragraph describes an "
                                     "Activity, a File, a Dataset, a Set or an ExplanatoryModel"))
        if cls == "Paragraph":
            files = []
            for ref in _refs(node, "value_locators"):
                if ref not in nodes:
                    continue
                locator = nodes[ref][1]
                files.append(locator.get("file"))
                if locator.get("value_text") != node.get("text"):
                    problems.append((f"{nid}.value_locators", f"the value_text of {ref} must equal the paragraph's text"))
                placed = {(sp.get("start"), sp.get("end")) for sp in locator.get("spans") or [] if isinstance(sp, dict)}
                for kind in ("citations", "pointers"):
                    for i, span in enumerate(node.get(kind) or []):
                        if isinstance(span, dict) and (span.get("start"), span.get("end")) not in placed:
                            problems.append((f"{nid}.{kind}[{i}]", f"this span is not in the `spans` of {ref}; a span that "
                                             "could not be found is listed there with not_located"))
            if len(files) != len(set(files)):
                problems.append((f"{nid}.value_locators", "one locator per File: two locators of this paragraph name the same File"))
        if cls == "ValueLocator":
            problems.extend(check_value_locator(nid, node))
        if cls == "AccountCollection":
            problems.extend(check_account_collection(nid, node, nodes))
        if _accepts("ClaimScore", cls):
            problems.extend(check_claim_score(nid, node))
        if _accepts("CausalGraph", cls):
            problems.extend(check_causal_graph(nid, node, nodes))
        if _accepts("StructuralCausalModel", cls):
            problems.extend(check_structural_causal_model(nid, node, nodes))
        if cls in {"CausalLink", "CausalEstimand", "GeneticAssociation"}:
            for field in ("relation", "subject_entity", "object_entity"):
                if field in node:
                    problems.append((f"{nid}.{field}", f"a {cls} states its structure with its own "
                                     f"variables, not {field}"))
        if cls == "CausalEstimand":
            problems.extend(check_causal_estimand(nid, node, nodes))

    # Evidence uses must not make a Claim depend on itself, directly or indirectly.
    dependencies = {nid: {source for e in _refs(node, "has_evidence")
                         for source in _refs(nodes.get(e, (None, {}))[1], "source_claims")}
                    for nid, (cls, node) in nodes.items() if cls == "Claim"}
    state = {}

    def visit(nid):
        if state.get(nid) == 1:
            problems.append((nid, "circular evidential support between claims"))
            return
        if state.get(nid) == 2:
            return
        state[nid] = 1
        for source in sorted(dependencies.get(nid, set())):
            visit(source)
        state[nid] = 2

    for nid in dependencies:
        visit(nid)
    return problems


def check_citation_occurrences(nid: str, paragraph: dict,
                               nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Check local targets and Unicode code-point spans, independently of style.

    Schema validation checks field types. Registry availability, authorization,
    and whether the prose faithfully represents the cited object need separate
    application checks; a local graph cannot establish them.
    """
    problems = []
    text = paragraph.get("text")
    seen = set()
    for i, occurrence in enumerate(paragraph.get("citations") or []):
        where = f"{nid}.citations[{i}]"
        if not isinstance(occurrence, dict):
            continue
        target = occurrence.get("target_id")
        if not isinstance(target, str):
            continue
        cls = class_of(target, nodes)
        if not (_accepts("Claim", cls) or _accepts("Framing", cls)):
            problems.append((where, "citation target must resolve to Claim, Question, KnowledgeGap or "
                             f"Hypothesis; found {cls or 'no local record'}"))
        start, end = occurrence.get("start"), occurrence.get("end")
        if type(start) is not int or type(end) is not int or not isinstance(text, str):
            continue
        if not 0 <= start < end <= len(text):
            problems.append((where, "citation span must satisfy 0 <= start < end <= text length (Unicode code points)"))
        elif "exact_text" in occurrence and occurrence["exact_text"] != text[start:end]:
            problems.append((where, "exact_text does not match the cited span"))
        revision = occurrence.get("citation_metadata_revision")
        if type(revision) is int:
            key = (target, revision, start, end)
            if key in seen:
                problems.append((where, "duplicate citation occurrence"))
            seen.add(key)
    return problems


# What a Paragraph may describe, and what a TextPointer may point at, when the target is a DAPPER record.
DESCRIBABLE = ("Activity", "File", "Dataset", "Set", "ExplanatoryModel")
POINTABLE = ("Publication", "File", "Paragraph", "Dataset")
ARGUING_KINDS = ("PREMISE", "REPORT", "APPRAISAL")
DESCRIBED_BY_KIND = {"PROCEDURE": ("Activity",), "DISPLAY": ("File",), "MODEL": ("Activity", "File")}
UNIT = re.compile(r"(?:UO:|http://purl\.obolibrary\.org/obo/UO_)[0-9]{7}")


def _region_problems(where: str, regions) -> list[tuple[str, str]]:
    problems = []
    for i, r in enumerate(regions or []):
        if not isinstance(r, dict):
            continue
        if not all(isinstance(r.get(k), (int, float)) for k in ("x0", "y0", "x1", "y1")):
            continue  # the schema reports a missing or non-numeric edge
        if not (r["x0"] < r["x1"] and r["y0"] < r["y1"]):
            problems.append((f"{where}[{i}]", "a region needs x0 < x1 and y0 < y1 (origin at the page's lower-left, y upward)"))
    return problems


def check_value_locator(nid: str, locator: dict) -> list[tuple[str, str]]:
    """A locator says where its value is in exactly one way: a byte span, a cell, or page regions."""
    problems = []
    has_start, has_length = locator.get("byte_start") is not None, locator.get("byte_length") is not None
    paged = bool(locator.get("regions")) or bool(locator.get("spans")) or locator.get("not_located") is True
    has_cell, has_sheet = locator.get("cell") is not None, locator.get("sheet") is not None
    has_part = (locator.get("text_start") is not None, locator.get("text_end") is not None)
    if has_start != has_length:
        problems.append((nid, "byte_start and byte_length go together"))
    if has_cell != has_sheet:
        problems.append((nid, "sheet and cell go together"))
    if has_part[0] != has_part[1]:
        problems.append((nid, "text_start and text_end go together"))
    if any(has_part) and not has_cell:
        problems.append((nid, "text_start and text_end refine a cell; a byte span selects the part itself"))
    if all(has_part) and type(locator["text_start"]) is int and type(locator["text_end"]) is int:
        if locator["text_start"] >= locator["text_end"]:
            problems.append((nid, "text_start must be less than text_end"))
        elif isinstance(locator.get("value_text"), str) \
                and len(locator["value_text"]) != locator["text_end"] - locator["text_start"]:
            problems.append((nid, "value_text must be text_end - text_start code points long"))
    ways = sum([has_start or has_length, has_cell or has_sheet, paged])
    if ways > 1:
        problems.append((nid, "a locator gives one of a byte span, a cell or page regions"))
    if ways == 0:
        problems.append((nid, "a locator needs a byte span (byte_start, byte_length), a cell (sheet, cell), "
                              "or page regions, or not_located"))
    if locator.get("not_located") is True and locator.get("regions"):
        problems.append((nid, "a locator that is not_located has no regions"))
    problems.extend(_region_problems(f"{nid}.regions", locator.get("regions")))
    text = locator.get("value_text")
    seen = set()
    for i, span in enumerate(locator.get("spans") or []):
        where = f"{nid}.spans[{i}]"
        if not isinstance(span, dict):
            continue
        start, end = span.get("start"), span.get("end")
        if type(start) is int and type(end) is int and isinstance(text, str):
            if not 0 <= start < end <= len(text):
                problems.append((where, "span must satisfy 0 <= start < end <= length of value_text (Unicode code points)"))
            if (start, end) in seen:
                problems.append((where, "duplicate span"))
            seen.add((start, end))
        if bool(span.get("regions")) == (span.get("not_located") is True):
            problems.append((where, "a span has regions, or says not_located"))
        problems.extend(_region_problems(f"{where}.regions", span.get("regions")))
    return problems


def check_account_shape(nid: str, account: dict, nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """An account argues (component Claims) or describes (Activities, a File), never both, and its
    kind, when given, says which."""
    problems = []
    members = set(_refs(account, "component_claims"))
    conclusions = set(_refs(account, "conclusion_claims"))
    described = _refs(account, "describes")
    kind = account.get("account_kind")
    if len(described) != len(set(described)):
        problems.append((f"{nid}.describes", "references must be distinct"))
    if members and described:
        problems.append((nid, "an account has component claims or describes something, not both; "
                              "a paragraph that does both expresses two accounts"))
    if not members and not described:
        problems.append((nid, "an account needs component claims, or something it describes"))
    if not conclusions <= members:
        problems.append((nid, "conclusion_claims must be a subset of component_claims"))
    if members and not members - conclusions:
        problems.append((nid, "an account needs at least one claim outside its closing conclusions"))
    if kind in ARGUING_KINDS and not members:
        problems.append((nid, f"a {kind} account holds component claims"))
    if kind in DESCRIBED_BY_KIND and members:
        problems.append((nid, f"a {kind} account describes and holds no claims"))
    allowed = DESCRIBED_BY_KIND.get(kind, ("Activity", "File"))
    for ref in described:
        actual = class_of(ref, nodes)
        if not any(_accepts(c, actual) for c in allowed):
            what = " or ".join(("an " if c[0] in "AEIOU" else "a ") + c for c in allowed)
            problems.append((f"{nid}.describes", f"{ref} must resolve to {what}"
                             + (f" for a {kind} account" if kind in DESCRIBED_BY_KIND else "")
                             + f"; found {actual or 'no local record'}"))
    return problems


def _quantity_problems(where: str, quantity) -> list[tuple[str, str]]:
    if not isinstance(quantity, dict):
        return []
    unit = quantity.get("has_unit")
    if unit is not None and not (isinstance(unit, str) and UNIT.fullmatch(unit)):
        return [(where, f"has_unit {unit!r} is not a Units Ontology term (UO:0000064); when UO has no term for "
                        "the unit, leave has_unit out and give unit_label")]
    if unit is not None and quantity.get("unit_label"):
        return [(where, "give has_unit or unit_label, not both")]
    return []


def check_activity_steps(nid: str, activity: dict, nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Each step says what was done, each participant what took part, each setting its kind and value."""
    problems = []
    for i, step in enumerate(activity.get("steps") or []):
        where = f"{nid}.steps[{i}]"
        if not isinstance(step, dict):
            continue
        if not (step.get("technique") or step.get("technique_label") or step.get("has_part")):
            problems.append((where, "a step names its technique (a term, or a label when no term fits) "
                                    "or the Activity it runs (has_part)"))
        if step.get("technique") and step.get("technique_label"):
            problems.append((where, "give technique or technique_label, not both"))
        part = step.get("has_part")
        if isinstance(part, str):
            actual = class_of(part, nodes)
            if part == nid:
                problems.append((f"{where}.has_part", "a step cannot run its own Activity"))
            elif not _accepts("Activity", actual):
                problems.append((f"{where}.has_part", f"{part} must resolve to Activity; found {actual or 'no local record'}"))
        for j, participant in enumerate(step.get("participants") or []):
            at = f"{where}.participants[{j}]"
            if not isinstance(participant, dict):
                continue
            if not (participant.get("entity") or participant.get("entity_label")):
                problems.append((at, "a participant names its entity (an identifier, or entity_label when it has none)"))
            if participant.get("entity") and participant.get("entity_label"):
                problems.append((at, "give entity or entity_label, not both"))
            problems.extend(_quantity_problems(f"{at}.has_quantitative_value", participant.get("has_quantitative_value")))
        for j, attribute in enumerate(step.get("attributes") or []):
            at = f"{where}.attributes[{j}]"
            if not isinstance(attribute, dict):
                continue
            if bool(attribute.get("has_attribute_type")) == bool(attribute.get("setting")):
                problems.append((at, "a setting names its kind once: an ontology term in has_attribute_type, "
                                     "or a `setting` value when no term exists"))
            values = [k for k in ("has_quantitative_value", "has_qualitative_value", "value_label") if attribute.get(k) is not None]
            if len(values) != 1:
                problems.append((at, "a setting has exactly one value: has_quantitative_value, "
                                     "has_qualitative_value or value_label"))
            problems.extend(_quantity_problems(f"{at}.has_quantitative_value", attribute.get("has_quantitative_value")))
    return problems


def check_text_pointers(nid: str, paragraph: dict,
                        nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Spans as for citations; a DAPPER target is a publication, a file, a paragraph or a dataset."""
    problems = []
    text = paragraph.get("text")
    seen = set()
    for i, pointer in enumerate(paragraph.get("pointers") or []):
        where = f"{nid}.pointers[{i}]"
        if not isinstance(pointer, dict):
            continue
        target = pointer.get("target")
        if pointer.get("pointer_kind") == "STEP":
            cls = class_of(target, nodes) if isinstance(target, str) else None
            if not _accepts("Activity", cls):
                problems.append((where, f"a STEP pointer's target is the Activity whose step the span states; "
                                        f"found {cls or 'no local record'}"))
            elif target in nodes:
                steps = nodes[target][1].get("steps") or []
                locator = str(pointer.get("locator") or "")
                if not locator.isdigit() or not 1 <= int(locator) <= len(steps):
                    problems.append((where, f"a STEP pointer's locator is the step's position, 1 to {len(steps)}; "
                                            f"found {pointer.get('locator')!r}"))
        elif isinstance(target, str):
            cls = class_of(target, nodes)
            if cls and not any(_accepts(c, cls) for c in POINTABLE):
                problems.append((where, f"target {target} is a {cls}; a pointer names a Publication, a File, "
                                 "a Paragraph or a Dataset"))
        start, end = pointer.get("start"), pointer.get("end")
        if type(start) is not int or type(end) is not int or not isinstance(text, str):
            continue
        if not 0 <= start < end <= len(text):
            problems.append((where, "pointer span must satisfy 0 <= start < end <= text length (Unicode code points)"))
        elif "exact_text" in pointer and pointer["exact_text"] != text[start:end]:
            problems.append((where, "exact_text does not match the pointer's span"))
        key = (target, pointer.get("locator"), start, end)
        if key in seen:
            problems.append((where, "duplicate pointer"))
        seen.add(key)
    return problems


def check_account_collection(nid: str, collection: dict,
                             nodes: dict[str, tuple[str, dict]]) -> list[tuple[str, str]]:
    """Every member account has its text, and the count agrees."""
    problems = []
    members = _refs(collection, "members")
    count = collection.get("n_members")
    if type(count) is int and count != len(members):
        problems.append((f"{nid}.n_members", f"n_members is {count} but members lists {len(members)}"))
    expressed: dict[str, list[dict]] = {}
    for _, (cls, node) in nodes.items():
        if cls == "Paragraph" and isinstance(node.get("scientific_account"), str):
            expressed.setdefault(node["scientific_account"], []).append(node)
    publication = collection.get("publication")
    for member in members:
        if member not in nodes:
            continue  # an external account's text lives with it
        paragraphs = expressed.get(member) or []
        if not paragraphs:
            problems.append((f"{nid}.members", f"{member} has no Paragraph; an encoded document carries the "
                             "text each account expresses"))
        for paragraph in paragraphs:
            theirs = paragraph.get("publication")
            if publication and theirs and theirs != publication:
                problems.append((f"{nid}.members", f"the Paragraph of {member} names publication {theirs}, "
                                 f"not this collection's {publication}"))
    return problems


def check_claim_score(nid: str, score: dict) -> list[tuple[str, str]]:
    """A reported quantity is internally consistent."""
    problems = []
    low, high = score.get("interval_lower"), score.get("interval_upper")
    if isinstance(low, (int, float)) and isinstance(high, (int, float)) and low > high:
        problems.append((nid, f"interval_lower ({low}) is above interval_upper ({high})"))
    if (low is not None or high is not None) and not score.get("interval_type"):
        problems.append((nid, "an interval needs interval_type: say what it is (\"95% confidence interval\", \"range\")"))
    if score.get("interval_type") and low is None and high is None:
        problems.append((nid, "interval_type without interval_lower or interval_upper"))
    value = score.get("value")
    if score.get("score_kind") == "COUNT" and isinstance(value, (int, float)) \
            and (value < 0 or float(value) != int(value)):
        problems.append((nid, f"a COUNT is a non-negative whole number, not {value}"))
    if score.get("p_value_qualifier") and score.get("p_value") is None:
        problems.append((nid, "p_value_qualifier without p_value"))
    if score.get("sample_unit") and score.get("sample_size") is None:
        problems.append((nid, "sample_unit without sample_size"))
    return problems


def assemble_cited_text(segments: list[dict]) -> dict:
    """Join authored segments with spaces and calculate citation offsets.

    Each segment has text and an optional citations list containing target_id and
    citation_metadata_revision. References from render_account are not citations:
    callers must explicitly select citable targets and known registry revisions.
    No normalization is performed after offsets are calculated.
    """
    texts, citations, offset = [], [], 0
    for segment in segments:
        text = segment["text"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError("each segment needs nonblank text")
        if texts:
            offset += 1
        for citation in segment.get("citations") or []:
            citations.append({"target_id": citation["target_id"],
                              "citation_metadata_revision": citation["citation_metadata_revision"],
                              "start": offset, "end": offset + len(text), "exact_text": text})
        texts.append(text)
        offset += len(text)
    return {"text": " ".join(texts), "citations": citations}


QUALIFIER_WORDS = {"GREATER_THAN": "more than ", "AT_LEAST": "at least ", "LESS_THAN": "less than ",
                   "AT_MOST": "at most ", "APPROXIMATELY": "about "}


def render_step(step: dict) -> str:
    """A step as its identifiers and numbers, in a fixed order. No word is supplied for a term:
    the renderer has no labels and does not guess them."""
    def quantity(q) -> str:
        if not isinstance(q, dict):
            return ""
        unit = q.get("has_unit") or q.get("unit_label") or ""
        return " " + QUALIFIER_WORDS.get(q.get("value_qualifier"), "") + f"{q.get('has_numeric_value'):g}" + (f" {unit}" if unit else "")
    parts = []
    if step.get("has_part"):
        parts.append(f"runs {step['has_part']}")
    if step.get("technique") or step.get("technique_label"):
        parts.append(f"technique {step.get('technique') or step.get('technique_label')}")
    for p in step.get("participants") or []:
        parts.append(f"{str(p.get('participation', '')).lower().replace('_', ' ')} {p.get('entity') or p.get('entity_label')}"
                     + quantity(p.get("has_quantitative_value")) + (f" as {p['role']}" if p.get("role") else ""))
    for a in step.get("attributes") or []:
        kind = a.get("has_attribute_type") or str(a.get("setting", "")).lower().replace("_", " ")
        value = quantity(a.get("has_quantitative_value")) or f" {a.get('has_qualitative_value') or a.get('value_label')}"
        parts.append(f"{kind}{value}")
    return "; ".join(parts)


def render_value(score: dict) -> str:
    """A score's value as reported: with its bound, unit, interval, P value and n.

    Rendering "over fourfold" as 4 would state something the source did not.
    """
    def number(x):
        return f"{x:g}" if isinstance(x, float) else str(x)

    unit = score.get("unit") or ""
    spaced = "" if unit in ("%", "") else " "
    words = QUALIFIER_WORDS.get(score.get("value_qualifier"), "")
    if score.get("value_approximate") and score.get("value_qualifier") in ("GREATER_THAN", "AT_LEAST", "LESS_THAN", "AT_MOST"):
        words += "around "  # "less than around 30"
    text = "" if score.get("value") is None else words + number(score["value"]) + spaced + unit
    extras = []
    low, high = score.get("interval_lower"), score.get("interval_upper")
    if low is not None or high is not None:
        ends = " to ".join(number(x) for x in (low, high) if x is not None)
        extras.append(f"{score.get('interval_type') or 'interval'} {ends}")
    if score.get("p_value") is not None:
        sign = {"LESS_THAN": "<", "GREATER_THAN": ">", "AT_MOST": "≤", "AT_LEAST": "≥",
                "APPROXIMATELY": "≈"}.get(score.get("p_value_qualifier"), "=")
        test = f", {score['statistical_test']}" if score.get("statistical_test") else ""
        extras.append(f"P {sign} {number(score['p_value'])}{test}")
    if score.get("sample_size") is not None:
        extras.append(f"n = {score['sample_size']}" + (f" {score['sample_unit']}" if score.get("sample_unit") else ""))
    if not text:  # reported without a point estimate: the statistics are what there is
        return "; ".join(extras)
    return text + (f" [{'; '.join(extras)}]" if extras else "")


def render_account(document: dict, account_id: str | None = None) -> list[dict]:
    """Return ordered text segments with source references for review.

    Only authored text and explicitly labelled assessment metadata are rendered.
    No hypothesis is silently asserted and no component scores are aggregated.
    """
    nodes = index_document(document)
    problems = check_scientific_content(nodes)
    if problems:
        raise ValueError("; ".join(f"{where}: {problem}" for where, problem in problems))
    accounts = [nid for nid, (cls, _) in nodes.items() if cls == "ScientificAccount"]
    if account_id is None:
        if len(accounts) != 1:
            raise ValueError("select an account id when the document does not contain exactly one account")
        account_id = accounts[0]
    if account_id not in accounts:
        raise ValueError("account id must identify a ScientificAccount")
    account = nodes[account_id][1]
    segments = []
    included_scopes = set()

    def add(role, text, *refs):
        if isinstance(text, str) and text.strip():
            text = " ".join(text.split())
            if text[-1] not in ".?!":
                text += "."
            segments.append({"role": role, "text": text, "references": list(refs)})

    def elsewhere(ref: str) -> str:
        """An external record's text is not in this document; name it and do not guess at it."""
        return f"{class_of(ref, nodes) or 'record'} {ref}, held in another document"

    for ref in _refs(account, "framing"):
        if ref not in nodes:
            add("external_framing", "Addresses " + elsewhere(ref), ref)
            continue
        cls, framing = nodes[ref]
        if cls == "Hypothesis":
            proposition_ref = framing["proposition"]
            proposition = nodes[proposition_ref][1]
            add("hypothesis", "Hypothesis under investigation: "
                + (framing.get("text") or proposition["statement"]), ref, proposition_ref)
            if framing.get("scope"):
                add("framing_scope", "Hypothesis scope: " + framing["scope"], ref)
            scope = proposition.get("scope")
            if scope:
                add("scope", "Scope: " + scope, proposition_ref)
                included_scopes.add(scope)
        else:
            add("framing", framing["text"], ref)
            add("knowledge_gap", framing.get("gap_description"), ref)
            if framing.get("scope"):
                add("question_scope", "Question scope: " + framing["scope"], ref)
    add("context", account.get("context"), account_id)
    for assumption in account.get("assumptions") or []:
        add("assumption", "Assumption: " + assumption, account_id)

    def claim_segments(cid, role):
        if cid not in nodes:
            add(role, elsewhere(cid), cid)
            return
        claim = nodes[cid][1]
        if claim["proposition"] not in nodes:
            add(role, claim.get("statement") or "Assessment of " + elsewhere(claim["proposition"]),
                cid, claim["proposition"])
            return
        proposition = nodes[claim["proposition"]][1]
        # A directional assessment must never fall back to asserting its target.
        text = claim.get("statement") or ("Assessment of the proposition: " + proposition["statement"])
        add(role, text, cid, claim["proposition"])
        scope = proposition.get("scope")
        if scope and scope not in included_scopes:
            add("scope", "Scope: " + scope, claim["proposition"])
            included_scopes.add(scope)
        if claim.get("assertion_strength"):
            # The proposition's statement is unhedged; a rendering must not lose the hedge.
            add("strength", "Asserted strength: " + claim["assertion_strength"].lower(), cid)
        if claim.get("direction"):
            add("assessment", "Assessment direction: " + claim["direction"].lower(), cid)
        for ref in claim.get("has_score") or []:
            if ref not in nodes:
                continue
            score = nodes[ref][1]
            what = score.get("metric") or "statistics"
            kind = f" ({score['score_kind'].lower()})" if score.get("score_kind") else ""
            add("score", f"Reported {what}: {render_value(score)}{kind}. " + score["interpretation"], cid, ref)
        for ref in claim.get("has_evidence") or []:
            if ref not in nodes:
                continue
            evidence = nodes[ref][1]
            if evidence.get("direction"):
                add("evidence_direction", "Evidence contribution: " + evidence["direction"].lower(), ref)
            add("interpretation", evidence.get("explanation"), cid, ref, *_refs(evidence, "source_claims"))
            add("evidence_context", evidence.get("context"), ref)
            for assumption in evidence.get("assumptions") or []:
                add("assumption", "Interpretation assumes: " + assumption, ref)

    for ref in _refs(account, "describes"):
        if ref not in nodes:
            add("describes", "Describes " + elsewhere(ref), ref)
            continue
        cls, described = nodes[ref]
        add("describes", f"Describes the {cls} " + (described.get("name") or ref), ref)
        for n, step in enumerate(described.get("steps") or [], 1):
            add("step", f"Step {n}: " + render_step(step), ref)

    conclusions = account.get("conclusion_claims") or []
    for cid in account.get("component_claims") or []:
        if cid not in conclusions:
            claim_segments(cid, "claim")
    for cid in conclusions:
        claim_segments(cid, "conclusion")
    add("closing", account.get("closing_remarks"), account_id)
    return segments


def main():
    import json
    import yaml

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("document", type=Path)
    parser.add_argument("--account")
    parser.add_argument("--segments", action="store_true", help="show roles and source references as JSON")
    args = parser.parse_args()
    try:
        segments = render_account(yaml.safe_load(args.document.read_text()), args.account)
    except (ValueError, KeyError) as exc:
        parser.exit(1, f"Cannot render account: {exc}\n")
    print(json.dumps(segments, indent=2) if args.segments else " ".join(s["text"] for s in segments))


if __name__ == "__main__":
    main()
