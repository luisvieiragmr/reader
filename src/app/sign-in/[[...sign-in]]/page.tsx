import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-body px-5 py-12 text-primary">
      <p className="mb-6 font-serif text-[1.75rem] font-semibold tracking-[-0.04em]">
        Q
      </p>
      <SignIn fallbackRedirectUrl="/" signUpUrl="/sign-up" />
    </main>
  );
}
