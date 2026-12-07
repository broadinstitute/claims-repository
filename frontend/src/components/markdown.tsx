import Link from "next/link";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "@/components/admin/shared";
import { fillPlaceholders, isExternal, safeHref, slugify, type Placeholders } from "@/lib/markdown";

// The site's one markdown renderer: general docs (content/docs/*.md) and collection docs pages. GitHub-flavoured
// markdown; raw HTML is dropped, never rendered; links only http(s), site-relative or #anchors (anything else is
// shown as text); every code block has a copy button; {{api}}, {{site}} and {{collection}} are filled in first.

type HastNode = { type?: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] };
const hastText = (node: HastNode | undefined): string =>
  !node ? "" : node.type === "text" ? node.value ?? "" : (node.children ?? []).map(hastText).join("");

export const PROSE_LINK = "font-medium text-brand underline decoration-brand/30 underline-offset-4 hover:decoration-current";

function Heading({ level, node, children }: { level: 2 | 3 | 4; node?: HastNode; children: ReactNode }) {
  const id = slugify(hastText(node));
  const Tag = `h${level}` as const;
  const size = level === 2 ? "mt-10 border-t border-border/60 pt-8 text-xl first:mt-0 first:border-0 first:pt-0" : level === 3 ? "mt-7 text-base" : "mt-5 text-sm";
  return (
    <Tag id={id || undefined} className={`group scroll-mt-20 font-semibold tracking-tight ${size}`}>
      {children}
      {id && <a href={`#${id}`} aria-label="Link to this section" className="ml-2 text-muted-foreground/0 no-underline transition-colors group-hover:text-muted-foreground/60 focus-visible:text-muted-foreground">#</a>}
    </Tag>
  );
}

export function CodeBlock({ code, language }: { code: string; language?: string | null }) {
  const text = code.replace(/\n$/, "");
  // Prose blocks (prompts, plain text) wrap; code and commands keep their lines and scroll.
  const wrap = !language || ["text", "txt", "plaintext", "markdown", "md"].includes(language);
  return (
    <figure className="my-4 min-w-0 overflow-hidden rounded-lg border border-border/70">
      <figcaption className="flex items-center justify-between gap-3 border-b border-border/70 bg-muted/40 px-3 py-1.5">
        <span className="font-mono text-[11px] text-muted-foreground">{language || "text"}</span>
        <CopyButton text={text} />
      </figcaption>
      <pre tabIndex={0} className={`${wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "overflow-x-auto"} bg-card p-3.5 font-mono text-[12.5px] leading-6 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring`}><code>{text}</code></pre>
    </figure>
  );
}

const components: Components = {
  h1: ({ node, children }) => <Heading level={2} node={node as HastNode}>{children}</Heading>,
  h2: ({ node, children }) => <Heading level={2} node={node as HastNode}>{children}</Heading>,
  h3: ({ node, children }) => <Heading level={3} node={node as HastNode}>{children}</Heading>,
  h4: ({ node, children }) => <Heading level={4} node={node as HastNode}>{children}</Heading>,
  h5: ({ node, children }) => <Heading level={4} node={node as HastNode}>{children}</Heading>,
  h6: ({ node, children }) => <Heading level={4} node={node as HastNode}>{children}</Heading>,
  p: ({ children }) => <p className="my-3 max-w-[72ch] leading-7">{children}</p>,
  ul: ({ children }) => <ul className="my-3 max-w-[72ch] list-disc space-y-1.5 pl-5 leading-7 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 max-w-[72ch] list-decimal space-y-1.5 pl-5 leading-7 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="pl-1 [&>p]:my-1">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  hr: () => <hr className="my-8 border-border/60" />,
  blockquote: ({ children }) => <blockquote className="my-4 max-w-[72ch] rounded-lg border border-blue-500/25 bg-blue-500/5 px-4 py-1 text-sm text-blue-900 dark:text-blue-200 [&>p]:my-2">{children}</blockquote>,
  a: ({ href, children }) => {
    const target = safeHref(href);
    if (!target) return <span>{children}</span>;
    if (isExternal(target)) return <a href={target} target="_blank" rel="noopener noreferrer" className={PROSE_LINK}>{children}</a>;
    if (target.startsWith("#")) return <a href={target} className={PROSE_LINK}>{children}</a>;
    return <Link href={target} className={PROSE_LINK}>{children}</Link>;
  },
  img: ({ src, alt }) => {
    const target = typeof src === "string" ? safeHref(src) : "";
    // eslint-disable-next-line @next/next/no-img-element
    return target ? <img src={target} alt={alt ?? ""} className="my-4 max-w-full rounded-md border border-border/50" loading="lazy" /> : null;
  },
  code: ({ children }) => <code className="break-words rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>,
  pre: ({ node }) => {
    const code = (node as HastNode | undefined)?.children?.find(child => child.tagName === "code");
    const classes = code?.properties?.className;
    const language = (Array.isArray(classes) ? classes : []).map(String).find(c => c.startsWith("language-"))?.slice("language-".length);
    return <CodeBlock code={hastText(code)} language={language} />;
  },
  table: ({ children }) => <div className="my-4 overflow-x-auto"><table className="w-full border-collapse text-left text-sm leading-6">{children}</table></div>,
  thead: ({ children }) => <thead className="text-muted-foreground">{children}</thead>,
  th: ({ children }) => <th scope="col" className="border-b border-border px-3 py-2 text-xs font-medium first:pl-0">{children}</th>,
  td: ({ children }) => <td className="border-b border-border/50 px-3 py-2.5 align-top first:pl-0 [&>code:only-child]:whitespace-nowrap">{children}</td>,
};

/** Renders one markdown page. `values` fills the placeholders; pass the collection key on collection pages. */
export function Markdown({ children, values }: { children: string; values: Placeholders }) {
  return (
    <div className="min-w-0 text-[15px] text-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}
        urlTransform={url => safeHref(url) || ""}>
        {fillPlaceholders(children, values)}
      </ReactMarkdown>
    </div>
  );
}
