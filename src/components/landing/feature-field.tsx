import { Card } from "@astryxdesign/core/Card";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

const sources = [
  "news.ycombinator.com",
  "paulgraham.com",
  "increment.com",
];

export function FeatureField() {
  return (
    <VStack
      as="section"
      id="features"
      aria-labelledby="features-heading"
      gap={10}
      className="landing-measure scroll-mt-24 pb-8 pt-8 md:pt-16"
    >
      <VStack gap={3} className="max-w-2xl">
        <Heading id="features-heading" level={2} className="text-balance text-3xl font-semibold tracking-tight md:text-5xl">
          The queue, without the noise.
        </Heading>
        <Text as="p" className="landing-lede text-base leading-relaxed md:text-lg">
          A personal library for articles you meant to read, the sites you
          already trust, and the subject that keeps returning.
        </Text>
      </VStack>

      <VStack gap={6} className="rounded-xl border border-border px-6 py-10 md:px-12 md:py-14">
        <HStack gap={8} vAlign="start" wrap="wrap">
          <StackItem size="fill" className="min-w-64">
            <VStack gap={3}>
              <Heading level={3} className="landing-specimen-title">
                The margin is the interface
              </Heading>
              <Text type="supporting">Notes · Nov 12 · 4 min read</Text>
            </VStack>
          </StackItem>
          <StackItem size="fill" className="min-w-72">
            <VStack gap={4}>
              <Text as="p" className="article-body">
                A page can hold only so much before the piece itself leaves.
                The advertisements go first. Then the recommended next article.
                Then the measurement of whether you finished.
              </Text>
              <Text as="p" className="article-body">
                What remains is a column, a typeface with some patience, and
                the time you actually spend.
              </Text>
            </VStack>
          </StackItem>
        </HStack>
      </VStack>

      <Grid columns={{ minWidth: 280, max: 2 }} gap={4} align="start">
        <Card padding={5} variant="muted">
          <VStack gap={4}>
            <Heading level={3} className="text-xl font-semibold tracking-tight">
              Sources
            </Heading>
            <VStack as="ul" gap={3}>
              {sources.map((host) => (
                <VStack as="li" key={host} className="border-b border-border pb-3 last:border-b-0">
                  <Text>{host}</Text>
                </VStack>
              ))}
            </VStack>
            <Text type="supporting">
              Checked when you open Home, at most every 4 hours.
            </Text>
          </VStack>
        </Card>

        <Card padding={5} variant="muted">
          <VStack gap={3}>
            <Heading level={3} className="text-xl font-semibold tracking-tight">
              A brief, from the reading
            </Heading>
            <Text as="p" className="landing-brief">
              The last few pieces keep circling the same thing: a page quiet
              enough to finish. Queue writes that up and leaves it on Home.
            </Text>
            <Text type="supporting">
              Only when several reads actually support a subject.
            </Text>
          </VStack>
        </Card>

        <Card padding={5} variant="muted">
          <VStack gap={4}>
            <Heading level={3} className="text-xl font-semibold tracking-tight">
              Search
            </Heading>
            <Text as="p" className="text-right text-foreground">
              What did I save about a room?
            </Text>
            <VStack as="ul" gap={3}>
              <VStack as="li" gap={0}>
                <Text weight="medium">A room with one typeface</Text>
                <Text type="supporting">Notes</Text>
              </VStack>
              <VStack as="li" gap={0}>
                <Text weight="medium">Attention is a room</Text>
                <Text type="supporting">Notes</Text>
              </VStack>
            </VStack>
          </VStack>
        </Card>

        <Card padding={5} variant="muted">
          <VStack gap={3}>
            <Heading level={3} className="text-xl font-semibold tracking-tight">
              What you actually read
            </Heading>
            <Text as="p" className="landing-lede text-base leading-relaxed">
              Queue remembers that you opened a piece, how long you stayed,
              and how far you got. That is the material a brief is built from.
              Nothing here asks you to tag it.
            </Text>
          </VStack>
        </Card>
      </Grid>
    </VStack>
  );
}
