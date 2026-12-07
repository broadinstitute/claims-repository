import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Boxes, Compass, FileSearch, Fingerprint, FlaskConical, Layers, Library, Network, Quote, Ruler, Tags, Users, Zap, type LucideIcon } from "lucide-react";
import { Logo } from "@/components/public/logo";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "About",
  description: "What OpenDORE and DAPPER are, and the design principles behind them: traceable evidence, content-derived identifiers, claims generated on request, a discoverable interface and explicit score definitions.",
};

const LINK = "font-medium text-brand underline decoration-brand/30 underline-offset-4 hover:decoration-current";
const DAPPER_DOCS = "https://broadinstitute.github.io/dapper/";

function Topic({ id, icon: Icon, title, children }: { id?: string; icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-heading` : undefined} className="grid scroll-mt-24 gap-3 border-t border-border/60 pt-7 sm:grid-cols-[2.5rem_minmax(0,1fr)]">
      <span className="grid size-9 place-items-center rounded-lg bg-brand/10 text-brand"><Icon className="size-[18px]" aria-hidden /></span>
      <div className="min-w-0 space-y-3">
        <h2 id={id ? `${id}-heading` : undefined} className="text-lg font-semibold tracking-tight">{title}</h2>
        <div className="max-w-[68ch] space-y-3 text-[15px] leading-7">{children}</div>
      </div>
    </section>
  );
}

const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>;

// The design principles of the former PIGEAN beta guide, stated for every collection.
const PRINCIPLES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: FileSearch, title: "Traceable evidence", text: "Measurements link to source files and value locators, so a reported value can be checked against its source." },
  { icon: Fingerprint, title: "Content-derived identifiers", text: "Claim IDs depend on the fields defining their identity. The same identified content keeps its ID; revisions to those fields produce a different one." },
  { icon: Zap, title: "Claims generated on request", text: "In a results collection, a claim is generated from its result row when a query first returns it, then stored; its ID resolves from then on. Nothing is generated in advance, so a revised template takes effect without reprocessing every result." },
  { icon: Compass, title: "A discoverable interface", text: "Collections describe their results, claim templates and queries through a common interface, and the query catalog declares the supported questions, parameters, defaults and examples." },
  { icon: Ruler, title: "Explicit score definitions", text: "Metrics retain their method-specific scales and interpretations. Evidence tiers describe a named rule, not the probability that a claim is true." },
  { icon: Tags, title: "Identifiers and aliases", text: "Entities such as genes and traits retain their identifiers, with aliases and ontology mappings where available. Unmapped source names are not silently equated with other concepts." },
];

const RECORDS: [string, string][] = [
  ["Statement", "The proposition being assessed, with identifiers for its subject and object (a gene and a trait, say)."],
  ["Scores", "Each metric with its name, scale and interpretation."],
  ["Analysis context", "The method, dataset and other inputs. The query response also identifies the collection release."],
  ["Evidence", "References to source files and locators for the reported values within them."],
  ["Claim identifier", "A content-derived ID and a URL for retrieving the claim."],
];

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <Logo className="size-14" title="OpenDORE" />
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">About OpenDORE</h1>
          <p className="mt-1 text-muted-foreground">The Open Digital Object Registry & Exchange</p>
        </div>
      </header>

      <p className="text-[17px] leading-8">
        OpenDORE is a registry for scientific results. Each result is stored as a DAPPER object (a claim, the proposition it
        assesses, its evidence, the files and activities behind it) with an identifier computed from its content, so anyone can
        cite it, fetch it and check it. Objects are published in collections, and each collection says how to query it.
      </p>
      <p className="text-[15px] leading-7 text-muted-foreground">
        Results are represented as <strong className="font-medium text-foreground">claims</strong>: statements linked to scores, analysis context and
        evidence. The purpose is to let researchers and software, including AI agents, retrieve and cite results without losing
        those definitions or their provenance.
      </p>

      <Topic id="dapper" icon={Network} title="Where DAPPER fits">
        <p>
          <a href={DAPPER_DOCS} target="_blank" rel="noopener noreferrer" className={LINK}>DAPPER</a> is the data model OpenDORE stores.
          It describes a scientific statement as a proposition (subject, relation, object), a claim that assesses it with scores and a direction,
          the evidence the claim cites, and the provenance of that evidence: publications, files, the exact values within them, and the
          activities and software that produced them. A scientific account ties claims together to answer one question.
        </p>
        <p>
          An analysis method, such as PIGEAN, produces the results; DAPPER describes them; OpenDORE makes those records queryable.
        </p>
      </Topic>

      <Topic id="identifiers" icon={Fingerprint} title="Identifiers from content">
        <p>
          Every object&apos;s id has the form <Code>dapper:Class.digest</Code>, where the digest is computed from the fields that define the
          object. The same content gets the same id wherever it is stored; a change to those fields makes a new id. An id you cite keeps
          pointing at what you read, and two groups who publish the same claim publish one object. Retaining the claim ID, collection release
          and query parameters distinguishes a retrieved result from later revisions.
        </p>
        <p>Paste any <Code>dapper:</Code> id into the search box to open it, with its references and lineage.</p>
      </Topic>

      <Topic id="claims" icon={Quote} title="Claims and annotations">
        <p>The REST and GraphQL APIs return both the numerical results and structured annotations. For a result row, these include:</p>
        <dl className="divide-y divide-border/50 rounded-lg border border-border/60 bg-card text-sm leading-6">
          {RECORDS.map(([term, text]) => (
            <div key={term} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-4">
              <dt className="font-medium">{term}</dt><dd className="text-muted-foreground">{text}</dd>
            </div>
          ))}
        </dl>
        <p>
          &ldquo;Self-annotating&rdquo; means that a collection&apos;s declared templates attach these definitions and evidence references to source
          results. The annotations describe the analysis; they do not add new biological inferences. In a results collection, a claim is generated when a query first
          returns its result and is stored from then on, so its ID and resolver URL work for anyone you share them with. Take claim IDs from
          query responses; an ID is not resolvable before its result has been returned. A machine-readable query catalog describes the
          available queries, parameters and metrics, so software can inspect them before requesting results.
        </p>
      </Topic>

      <Topic id="collections" icon={Library} title="Collections and releases">
        <p>A collection groups objects under a short handle, such as <Code>pigean</Code>, and publishes them in numbered releases. There are two kinds:</p>
        <ul className="space-y-2">
          <li className="flex gap-2.5"><FlaskConical className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden /><span><strong className="font-semibold">Results</strong> collections read a method&apos;s output files. Their claim templates turn each result row into claims, which are minted the first time a query serves them.</span></li>
          <li className="flex gap-2.5"><Boxes className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden /><span><strong className="font-semibold">Object</strong> collections hold DAPPER documents deposited directly, such as scientific accounts.</span></li>
        </ul>
        <p>
          Each collection declares the questions it answers as query templates, which anyone can run through REST or GraphQL, and can carry
          its own documentation pages. Queries read the current release unless you name another, so results stay reproducible.
        </p>
      </Topic>

      <Topic id="organizations" icon={Users} title="Organizations">
        <p>
          Every collection belongs to an organization. Signing in with Google gives you a personal organization; you can create team
          organizations and add colleagues by email. Members of an organization publish its collections with the <Code>odore</Code> CLI.
          Uploads happen only through the CLI; the website is for browsing, querying and managing organizations.
        </p>
      </Topic>

      <section id="principles" aria-labelledby="principles-heading" className="scroll-mt-24 space-y-5 border-t border-border/60 pt-7">
        <div>
          <h2 id="principles-heading" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <span className="grid size-9 place-items-center rounded-lg bg-brand/10 text-brand"><Compass className="size-[18px]" aria-hidden /></span>Design principles
          </h2>
          <p className="mt-2 max-w-[68ch] text-[15px] leading-7 text-muted-foreground">What every collection in OpenDORE is built to guarantee.</p>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {PRINCIPLES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3 rounded-lg border border-border/50 bg-card p-4">
              <Icon className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
              <div><h3 className="text-sm font-semibold">{title}</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">{text}</p></div>
            </li>
          ))}
        </ul>
      </section>

      <Topic id="reuse" icon={Layers} title="Reusing results">
        <p>When you import results into another platform or analysis:</p>
        <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">
          <li>Map the entity identifiers to your system&apos;s entities, using the collection&apos;s aliases and ontology mappings where it has them.</li>
          <li>Retain the metric definitions, the claim ID and resolver URL, the dataset dimensions, the collection release, the query parameters and any warnings.</li>
          <li>Keep the original response. Name the returned release when you repeat a query against the same release.</li>
          <li>Use a claim&apos;s evidence references to inspect its source: file records carry checksums, and value locators give the reported numbers&apos; positions within those files.</li>
        </ul>
        <p className="text-muted-foreground">The same records can accompany an AI agent&apos;s answer: claim IDs identify the cited assessments, and the release and parameters record what was queried.</p>
      </Topic>

      <div className="flex flex-wrap gap-2 border-t border-border/60 pt-7">
        <Link href="/collections" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Browse collections</Link>
        <Link href="/docs/getting-started" className="inline-flex h-9 items-center rounded-md border border-border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">Getting started</Link>
      </div>
    </div>
  );
}
