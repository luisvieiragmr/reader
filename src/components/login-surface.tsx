"use client";

import { SignIn } from "@clerk/nextjs";
import { RheiumOrb } from "@/components/rheium-orb";

/**
 * Signed-out gate for protected routes: brand + Clerk sign-in.
 * Queue content is never shown here.
 */
export function LoginSurface() {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-body px-5 py-12 text-primary">
      <div className="relative z-10 flex w-full max-w-md flex-col items-center gap-8">
        <div className="flex flex-col items-center text-center">
          <RheiumOrb size={56} interactive label="Rheium" />
          <p className="mt-3 text-[15px] leading-6 text-secondary md:text-base">
            Sign in to open your saved articles.
          </p>
        </div>

        <SignIn
          routing="hash"
          forceRedirectUrl="/"
          signUpUrl="/sign-up"
          appearance={{
            elements: {
              rootBox: "w-full",
              cardBox: "w-full shadow-none",
              card: "border border-border bg-popover shadow-sm",
            },
          }}
        />
      </div>
    </main>
  );
}
