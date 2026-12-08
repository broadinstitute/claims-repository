import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Boxes, Fingerprint, FlaskConical, Layers, Library, Network, Quote, Ruler, Users, type LucideIcon } from "lucide-react";
import { Acronym, Logo } from "@/components/public/logo";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "About",
  description: "Store scientific data and claims as persistent DAPPER objects, with identifiers, evidence and provenance.",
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

const RECORDS: [string, string][] = [
  ["Statement", "The proposition being assessed, with identifiers for its subject and object, such as a gene and a trait."],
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
          <p className="mt-1 text-muted-foreground"><Acronym /></p>
        </div>
      </header>

      <p className="text-[17px] leading-8">
        OpenDORE stores scientific data and claims as persistent digital objects. You can publish objects you have already
        created or use templates to turn analysis results into claims. Each object has an identifier for retrieval and citation,
        with references to related objects and source material.
      </p>

      <Topic id="dapper" icon={Network} title="DAPPER">
        <p>
          OpenDORE uses <a href={DAPPER_DOCS} target="_blank" rel="noopener noreferrer" className={LINK}>DAPPER</a>,
          an open schema for scientific claims and provenance. A proposition records a statement as a subject, relation and object.
          A claim assesses that proposition with scores and a direction, and cites its evidence. Other objects describe the publications,
          files, values and analysis steps behind the evidence. A scientific account groups claims that address one question.
        </p>
      </Topic>

      <Topic id="identifiers" icon={Fingerprint} title="Identifiers from content">
        <p>
          Every object&apos;s id has the form <Code>dapper:Class.digest</Code>, where the digest is computed from the fields that define the
          object&apos;s identity. Matching identity fields produce the same id; changing them produces a different one.
          Save the claim id with the collection release and query parameters to record which result you retrieved.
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
          Claim templates attach these definitions and evidence references to result rows. The annotations describe the analysis;
          they do not add new biological inferences. In a results collection, claims are created and stored when a query first returns
          their results. Use the ids in query responses: a claim cannot be retrieved by id before it has been created.
        </p>
        <p>
          The query catalog lists available queries, parameters, defaults and examples, along with metric definitions.
          Researchers and software, including AI agents, can read it before submitting a query.
        </p>
      </Topic>

      <Topic id="collections" icon={Library} title="Collections and releases">
        <p>A collection groups objects under a short handle, such as <Code>pigean</Code>, and publishes them in numbered releases. There are two kinds:</p>
        <ul className="space-y-2">
          <li className="flex gap-2.5"><FlaskConical className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden /><span><strong className="font-semibold">Results</strong> collections read a method&apos;s output files. Their claim templates turn each result row into claims, which are minted the first time a query serves them.</span></li>
          <li className="flex gap-2.5"><Boxes className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden /><span><strong className="font-semibold">Object</strong> collections hold DAPPER documents deposited directly, such as scientific accounts.</span></li>
        </ul>
        <p>
          Each collection has query templates that you can run through REST or GraphQL, and can include its own documentation.
          Queries use the current release unless you specify a version. Source result files remain in their owner&apos;s storage;
          OpenDORE indexes them and stores the claims generated from them. Updating a claim template does not require generating
          every claim in advance.
        </p>
      </Topic>

      <Topic id="organizations" icon={Users} title="Organizations">
        <p>
          Sign in with Google to get a personal organization, or create a team organization and add colleagues by email.
          Members publish collections with the <Code>odore</Code> command-line tool. Use the website to browse objects,
          run queries and manage your organizations. Browsing and querying do not require an account.
        </p>
      </Topic>

      <Topic id="principles" icon={Ruler} title="Scores and entity identifiers">
        <p>
          Scores keep the scales and interpretations defined by the analysis method. Evidence tiers follow a named rule;
          they are not probabilities that a claim is true.
        </p>
        <p>
          Genes, traits and other entities retain their identifiers, with aliases and ontology mappings where available.
          Unmapped source names remain separate from other concepts.
        </p>
      </Topic>

      <Topic id="reuse" icon={Layers} title="Reusing results">
        <p>When you import results into another platform or analysis:</p>
        <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">
          <li>Map the entity identifiers to your system&apos;s entities, using the collection&apos;s aliases and ontology mappings where it has them.</li>
          <li>Retain the metric definitions, the claim ID and resolver URL, the dataset dimensions, the collection release, the query parameters and any warnings.</li>
          <li>Keep the original response. Name the returned release when you repeat a query against the same release.</li>
          <li>Use a claim&apos;s evidence references to inspect its source: file records carry checksums, and value locators give the reported numbers&apos; positions within those files.</li>
        </ul>
      </Topic>

      <div className="flex flex-wrap gap-2 border-t border-border/60 pt-7">
        <Link href="/collections" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Browse collections</Link>
        <Link href="/docs/getting-started" className="inline-flex h-9 items-center rounded-md border border-border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">Getting started</Link>
      </div>
    </div>
  );
}
