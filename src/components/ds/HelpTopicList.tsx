/**
 * Links to the published FAQ groups, as a phone grid and desktop rail.
 * @param props - Component props.
 * @param props.topics - Ordered group identifiers and labels.
 * @returns The topic navigation.
 */
export function HelpTopicList({
  topics,
}: {
  topics: readonly (readonly [slug: string, label: string])[];
}) {
  return (
    <nav
      aria-label="FAQ topics"
      className="grid grid-cols-2 content-start gap-x-2 self-start lg:grid-cols-1 lg:border-r lg:border-border lg:pr-4"
    >
      <p className="mb-1 hidden text-xs text-muted-foreground lg:block">
        Topics
      </p>
      {topics.map(([slug, label]) => (
        <a
          key={slug}
          href={`#topic-${slug}`}
          className="flex min-h-11 items-center text-sm font-semibold text-primary hover:underline"
        >
          {label}
        </a>
      ))}
    </nav>
  );
}
