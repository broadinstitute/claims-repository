# Prefixes

A CURIE such as `MGI:1201673` is a prefix (`MGI`) and a local id. In OpenDORE each collection declares the prefixes its identifiers use, and links are made only through those declarations.

## Why prefixes belong to collections

A DAPPER id is computed from the CURIEs in an object exactly as written. `MGI:1201673`, `mgi:1201673` and the expanded URL give three different ids for the same statement. Two rules follow:

- OpenDORE never rewrites a CURIE: not to another spelling, not to its expansion.
- A prefix map is never stored inside an object, because that would change the object's id.

So expansions are kept beside the objects, per collection, and links are computed when an object is served. There is no repository-wide prefix table. Two collections may give the same prefix different expansions; that is reported, not refused.

## Declaring prefixes

A results collection, or an objects collection, declares prefixes in `collection.yaml`:

```yaml
prefixes:
  HGNC.SYMBOL: "https://identifiers.org/hgnc.symbol:"
  biolink: "https://w3id.org/biolink/vocab/"
  KPN.TRAIT: "https://broadinstitute.github.io/kpn-data-models/kpn.trait/"
```

They are recorded when a results release is published or an objects collection is registered. A deposited DAPPER document may also carry a top-level `prefixes` map; `odore objects deposit` sends it with every part, and the collection records any new ones.

In a results collection, `prefixes` is part of the manifest's minting section. Changing an expansion there re-addresses every claim the collection mints ([Writing claim templates](/docs/claim-templates)). To correct a published expansion, ask an operator instead.

## The rules

Within one collection:

1. A prefix keeps its first expansion. Declaring it again with another expansion is refused (400).
2. One expansion has one spelling. `GEO:` and `geo:` mapping to the same URI is refused.
3. DAPPER's own prefixes are reserved and hold everywhere: `dapper`, `dapper_class`, `dapper_slot`, `dapper_enum` and `dapper_type`. A collection may not give them another expansion.
4. Every CURIE in a deposited object's identifier slots must use a prefix the collection declares, or a reserved one. Otherwise the deposit is refused, naming the object, the slot and the value.
5. An open collection may add prefixes over time, with any deposit into an open release.

Only identifier slots are checked, as the DAPPER schema defines them. Prose is never read. Absolute IRIs (`http://...`, `s3://...`), URNs (`urn:...`) and `mailto:` are not CURIEs and are never checked or linked.

## How links are made

The API adds presentation members to `GET {{api}}/v1/objects/ID`. They are computed per request and never stored:

- `collections`: the collection releases holding the object.
- `links`: `{CURIE: URL}` for every identifier whose prefix is reserved, or declared alike by every collection holding the object. A `dapper:` id links to this API's resolver, `{{api}}/v1/objects/ID`.
- `links_by_collection`: present only when the holding collections declare one of the object's prefixes differently.

A CURIE whose prefix no holding collection declares gets no link. The site follows the same rule: it links a CURIE only through the prefixes of the collection it is shown in, or the reserved ones.

See a collection's prefixes:

```bash
curl -s '{{api}}/v1/collections/pigean' | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin)["prefixes"], indent=1))'
```

See the reserved prefixes:

```bash
curl -s '{{api}}/v1/vocabulary'
```

The collection page on the site lists the same prefixes on its Overview tab.

## Choosing prefixes

- Use the prefix spelling your files and your community already use, and keep it. A different spelling is a different id.
- Prefer an expansion that resolves in a browser: `https://identifiers.org/...` or the authority's own URL.
- Declare every prefix before the first deposit or release that uses it.

The full design, with storage and operator scripts: [Prefixes, identifier links and collection membership](https://github.com/broadinstitute/claims-repository/blob/main/docs/prefixes.md).
