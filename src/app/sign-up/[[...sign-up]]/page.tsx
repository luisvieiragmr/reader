import { SignUp } from "@clerk/nextjs";
import { RheiumOrb } from "@/components/rheium-orb";

export default function SignUpPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-body px-5 py-12 text-primary">
      <RheiumOrb size={46} interactive label="Rheium" className="mb-6" />
      <SignUp fallbackRedirectUrl="/" signInUrl="/sign-in" />
    </main>
  );
}
