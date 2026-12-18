import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { PageFrame } from "@/components/chrome/primitives";

export function ConvexAuthMismatch() {
  return (
    <PageFrame label="Convex auth status" className="justify-center">
      <VStack gap={3} hAlign="center" paddingBlock={10} className="text-center">
        <Text
          as="p"
          className="font-serif text-[1.7rem] font-semibold tracking-[-0.04em]"
        >
          Q
        </Text>
        <Text
          as="p"
          color="secondary"
          className="max-w-md text-[15px] leading-6"
        >
          Signed in with Clerk, but Convex has not accepted the session token
          yet. Create the Clerk JWT template named{" "}
          <span className="text-primary">convex</span> (or enable the Convex
          integration), then reload.
        </Text>
      </VStack>
    </PageFrame>
  );
}
