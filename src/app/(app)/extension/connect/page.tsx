import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Section } from "@astryxdesign/core/Section";
import { Text } from "@astryxdesign/core/Text";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { api } from "../../../../../convex/_generated/api";
import { PageFrame } from "@/components/chrome/primitives";
import { ExtensionConnectSkeleton } from "@/components/page-skeletons";
import { convexForViewer } from "@/lib/convex-request";
import {
  bridgeKey,
  listSafariConnections,
  parseConnectionRequest,
} from "@/lib/safari-connection";

export const metadata: Metadata = {
  title: "Connect Safari to Reader",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

async function approve(form: FormData) {
  "use server";

  const convex = await convexForViewer();
  const value = form.get("connection");
  const connection =
    typeof value === "string" ? parseConnectionRequest(value) : null;
  const approved =
    connection &&
    (await convex.mutation(api.safari.approve, {
      ...connection,
      bridgeKey: bridgeKey(),
    }));
  redirect(
    approved
      ? "/extension/connect?connected=1"
      : "/extension/connect?expired=1",
  );
}

async function disconnect(form: FormData) {
  "use server";

  const convex = await convexForViewer();
  const id = form.get("id");
  if (typeof id === "string") {
    await convex.mutation(api.safari.disconnect, {
      id,
      bridgeKey: bridgeKey(),
    });
  }
  redirect("/extension/connect");
}

async function SafariConnections({
  searchParams,
}: {
  searchParams: Promise<{
    connection?: string;
    connected?: string;
    expired?: string;
  }>;
}) {
  const { connection, connected, expired } = await searchParams;
  const convex = await convexForViewer();
  const valid =
    typeof connection === "string" && parseConnectionRequest(connection);
  const active = await listSafariConnections(convex);

  return (
    <PageFrame label="Connect Safari">
      <Section padding={0} paddingBlock={4} variant="section">
        <VStack gap={6}>
          <VStack gap={2} hAlign="center" className="text-center">
            <Text as="h1" type="display-1" weight="bold">
              Connect Safari to Reader
            </Text>
            <Text type="body" color="secondary">
              {valid
                ? "Approve only if you just clicked Save to Reader in Safari."
                : connected
                  ? "Approved. Return to your article and click Save to Reader."
                  : expired || connection
                    ? "This connection expired. Click Save to Reader in Safari to start again."
                    : "Click Save to Reader in Safari to connect this browser."}
            </Text>
          </VStack>

          {valid && (
            <form action={approve}>
              <input type="hidden" name="connection" value={connection} />
              <Button
                label="Connect this browser"
                variant="primary"
                type="submit"
                width="100%"
              />
            </form>
          )}

          {active.length > 0 && (
            <VStack gap={5}>
              <Text as="h2" type="body" weight="bold">
                Connected browsers
              </Text>
              {active.map(({ id, connectedAt }) => (
                <HStack key={id} gap={3} hAlign="between" vAlign="center">
                  <Text type="body">
                    Safari · {new Date(connectedAt).toISOString().slice(0, 10)}
                  </Text>
                  <form action={disconnect}>
                    <input type="hidden" name="id" value={id} />
                    <Button label="Disconnect" type="submit" />
                  </form>
                </HStack>
              ))}
            </VStack>
          )}
        </VStack>
      </Section>
    </PageFrame>
  );
}

export default function ConnectSafariPage(
  props: Parameters<typeof SafariConnections>[0],
) {
  return (
    <Suspense fallback={<ExtensionConnectSkeleton />}>
      <SafariConnections {...props} />
    </Suspense>
  );
}
