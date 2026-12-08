# Introduction

OpenDORE is the Knowledge Portal Network's registry for scientific data and claims.
Publish existing DAPPER objects or create claims from analysis results, then retrieve
and cite them by identifier.

The service uses [DAPPER](https://broadinstitute.github.io/dapper/model/), a LinkML
schema for claims, datasets and provenance. Claims can reference the source files,
values and analysis steps that support them, so researchers and software can inspect
the evidence behind a result.

Each object has an identifier computed from the fields that define its identity:

```
dapper:Class_Name:digest
```

Here, `dapper` is the namespace, `Class_Name` is the object's class,
and `digest` is a 32-character digest encoded using the
sha512t24 algorithm ([Hart and Prlić 2020](#hart-prlic-2020)).

For example:
```
dapper:Claim.smaZYm2tK_iJhc9rU6rnUxvQDqP2ZYZ6
```

The [DAPPER model reference](https://broadinstitute.github.io/dapper/model/) defines the available classes and their fields.

## References

<a id="hart-prlic-2020"></a>
Hart, R. K., & Prlić, A. (2020). SeqRepo: A system for managing local collections of
biological sequences. *PLOS ONE*, 15(12), e0239883.
<https://doi.org/10.1371/journal.pone.0239883>


