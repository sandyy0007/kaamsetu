"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Handshake, KeyRound, Landmark, Loader2, Smartphone, Sprout, Users, UserRound, Wrench } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useToast } from "@/components/providers/toast";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, PasswordInput } from "@/components/ui/form";
import { Notice } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useGet } from "@/hooks/use-api";
import { api, ApiClientError } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/constants";
import { loginEmailSchema, loginPhoneSchema, otpVerifySchema, registerPasswordSchema, registerSchema } from "@/lib/schemas";
import { cn } from "@/lib/utils";
import type { Me, UserSummary } from "@/types/dto";
import type { Role } from "@/types/domain";
import { ProfessionPicker } from "./profession-picker";

const OTP_ENABLED = process.env.NEXT_PUBLIC_OTP_ENABLED === "true";

function safeNext(next: string | null, fallback: string) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : fallback;
}

function useAfterAuth(fallback = "/home") {
  const router = useRouter();
  const qc = useQueryClient();
  const sp = useSearchParams();
  return (me: Me, dest?: string) => {
    qc.setQueryData(["api", "/auth/me"], me);
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[1] !== "/auth/me" });
    router.replace(dest ?? safeNext(sp.get("next"), fallback));
  };
}

interface Challenge {
  challengeId: string;
  devCode?: string;
}

/** Step 2 of OTP flows. In dev mode the server returns the code so the flow is testable without an SMS provider. */
function OtpStep({ challenge, identifier, onVerified, onBack }: { challenge: Challenge; identifier: string; onVerified: (me: Me) => void; onBack: () => void }) {
  type Form = z.infer<typeof otpVerifySchema>;
  const { register, handleSubmit, formState, setError } = useForm<Form>({ resolver: zodResolver(otpVerifySchema), defaultValues: { challengeId: challenge.challengeId, code: "" } });
  const [busy, setBusy] = useState(false);
  const submit = handleSubmit(async (v) => {
    setBusy(true);
    try {
      onVerified(await api<Me>("POST", "/auth/otp/verify", v));
    } catch (e) {
      setError("code", { message: e instanceof ApiClientError ? e.message : "Could not verify the code" });
    } finally {
      setBusy(false);
    }
  });
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-muted-foreground">
        We sent a 6-digit code to <strong className="text-foreground">{identifier}</strong>.
      </p>
      {challenge.devCode && (
        <Notice tone="warning" title="Testing verification code">
          Testing mode active: enter code <strong className="font-mono text-base tracking-widest">{challenge.devCode}</strong> to continue. Phone will remain unverified until SMS gateway is active.
        </Notice>
      )}
      <input type="hidden" {...register("challengeId")} />
      <Field label="Enter code" error={formState.errors.code?.message} required>
        {(a) => <Input {...a} {...register("code")} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" className="text-center text-xl tracking-[0.5em]" data-autofocus />}
      </Field>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Verify & continue
      </Button>
      <button type="button" onClick={onBack} className="tap w-full text-sm font-semibold text-primary hover:underline">
        Use a different number / go back
      </button>
    </form>
  );
}

function DemoAccounts({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const accounts = useGet<UserSummary[]>("/auth/demo-accounts", { staleTime: 5 * 60_000 });
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!accounts.data?.length) return null;
  const go = async (id: string) => {
    setBusy(id);
    try {
      onSignedIn(await api<Me>("POST", "/auth/demo", { userId: id }));
    } catch (e) {
      toast({ kind: "error", title: "Demo sign-in failed", description: e instanceof Error ? e.message : undefined });
      setBusy(null);
    }
  };
  return (
    <Card className="mt-5 border-dashed p-4">
      <p className="text-sm font-bold">Explore with a demo account</p>
      <p className="mb-3 text-xs text-muted-foreground">Sample people and data — clearly marked DEMO. No real accounts are involved.</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {accounts.data.map((u) => (
          <li key={u.id}>
            <button onClick={() => go(u.id)} disabled={busy !== null} className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card p-2.5 text-left transition-colors hover:bg-muted disabled:opacity-60">
              {busy === u.id ? <Loader2 className="h-9 w-9 animate-spin p-2 text-primary" /> : <Avatar name={u.name} hue={u.hue} size="sm" />}
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{u.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{ROLE_LABEL[u.role]}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function PhoneLogin({ onVerified }: { onVerified: (me: Me) => void }) {
  type Form = z.infer<typeof loginPhoneSchema>;
  const { register, handleSubmit, formState, setError } = useForm<Form>({ resolver: zodResolver(loginPhoneSchema) });
  const [challenge, setChallenge] = useState<(Challenge & { phone: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  if (challenge) return <OtpStep challenge={challenge} identifier={challenge.phone} onVerified={onVerified} onBack={() => setChallenge(null)} />;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={handleSubmit(async (v) => {
        setBusy(true);
        try {
          const c = await api<Challenge>("POST", "/auth/otp/request", v);
          setChallenge({ ...c, phone: v.phone });
        } catch (e) {
          setError("phone", { message: e instanceof ApiClientError ? e.message : "Could not send the code" });
        } finally {
          setBusy(false);
        }
      })}
    >
      <Field label="Mobile number" hint="We'll send a 6-digit code. No password needed." error={formState.errors.phone?.message} required>
        {(a) => <Input {...a} {...register("phone")} type="tel" inputMode="tel" autoComplete="tel" placeholder="98xxxxxxxx" />}
      </Field>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        <Smartphone className="h-4 w-4" /> Send code
      </Button>
    </form>
  );
}

function ForgotPasswordFlow({ onCancelled, onReset }: { onCancelled: () => void; onReset: (me: Me) => void }) {
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [identifier, setIdentifier] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const reqForm = useForm<{ identifier: string }>({ defaultValues: { identifier: "" } });
  const confForm = useForm<{ code: string; newPassword: string }>({ defaultValues: { code: "", newPassword: "" } });

  const onRequest = reqForm.handleSubmit(async (v) => {
    if (!v.identifier.trim()) {
      reqForm.setError("identifier", { message: "Please enter your mobile number or email" });
      return;
    }
    setBusy(true);
    try {
      const c = await api<Challenge>("POST", "/auth/password/reset-request", { identifier: v.identifier.trim() });
      setChallenge(c);
      setIdentifier(v.identifier.trim());
      setStep("confirm");
    } catch (e) {
      reqForm.setError("identifier", { message: e instanceof ApiClientError ? e.message : "Account not found" });
    } finally {
      setBusy(false);
    }
  });

  const onConfirm = confForm.handleSubmit(async (v) => {
    if (!challenge) return;
    setBusy(true);
    try {
      const me = await api<Me>("POST", "/auth/password/reset-confirm", {
        challengeId: challenge.challengeId,
        code: v.code.trim(),
        newPassword: v.newPassword,
      });
      toast({ kind: "success", title: "Password reset successful" });
      onReset(me);
    } catch (e) {
      confForm.setError("code", { message: e instanceof ApiClientError ? e.message : "Could not reset password" });
    } finally {
      setBusy(false);
    }
  });

  if (step === "confirm" && challenge) {
    return (
      <form onSubmit={onConfirm} className="space-y-4" noValidate>
        <p className="text-sm text-muted-foreground">
          We sent a reset verification code to <strong className="text-foreground">{identifier}</strong>.
        </p>
        {challenge.devCode && (
          <Notice tone="warning" title="Testing verification code">
            Testing mode code: <strong className="font-mono text-base tracking-widest">{challenge.devCode}</strong>
          </Notice>
        )}
        <Field label="Enter 6-digit code" error={confForm.formState.errors.code?.message} required>
          {(a) => <Input {...a} {...confForm.register("code")} inputMode="numeric" maxLength={6} placeholder="••••••" className="text-center text-xl tracking-[0.5em]" data-autofocus />}
        </Field>
        <Field label="New password" error={confForm.formState.errors.newPassword?.message} hint="At least 6 characters" required>
          {(a) => <PasswordInput {...a} {...confForm.register("newPassword")} autoComplete="new-password" />}
        </Field>
        <Button type="submit" size="md" className="w-full min-h-11" loading={busy}>
          Set new password & sign in
        </Button>
        <button type="button" onClick={() => setStep("request")} className="tap w-full text-sm font-semibold text-primary hover:underline">
          Back / use different number
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={onRequest} className="space-y-4" noValidate>
      <p className="text-sm text-muted-foreground">
        Enter the phone number or email registered with your account. We will send a verification code to reset your password.
      </p>
      <Field label="Mobile number or email" error={reqForm.formState.errors.identifier?.message} required>
        {(a) => <Input {...a} {...reqForm.register("identifier")} autoComplete="username" placeholder="98xxxxxxxx or you@example.com" data-autofocus />}
      </Field>
      <Button type="submit" size="md" className="w-full min-h-11" loading={busy}>
        Send reset code
      </Button>
      <button type="button" onClick={onCancelled} className="tap w-full text-sm font-semibold text-primary hover:underline">
        Back to sign in
      </button>
    </form>
  );
}

function EmailLogin({ onSignedIn, onForgot }: { onSignedIn: (me: Me) => void; onForgot: () => void }) {
  type Form = z.infer<typeof loginEmailSchema>;
  const { register, handleSubmit, formState, setError } = useForm<Form>({ resolver: zodResolver(loginEmailSchema) });
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={handleSubmit(async (v) => {
        setBusy(true);
        try {
          onSignedIn(await api<Me>("POST", "/auth/login", v));
        } catch (e) {
          setError("password", { message: e instanceof ApiClientError ? e.message : "Could not sign in" });
        } finally {
          setBusy(false);
        }
      })}
    >
      <Field label="Email or mobile number" error={formState.errors.email?.message} required>
        {(a) => <Input {...a} {...register("email")} autoComplete="username" placeholder="you@example.com or 98xxxxxxxx" />}
      </Field>
      <Field label="Password" error={formState.errors.password?.message} required>
        {(a) => (
          <div className="space-y-1.5">
            <PasswordInput {...a} {...register("password")} autoComplete="current-password" />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onForgot}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Forgot password?
              </button>
            </div>
          </div>
        )}
      </Field>
      <Button type="submit" size="md" className="w-full min-h-11" loading={busy}>
        <KeyRound className="h-4 w-4" /> Sign in
      </Button>
    </form>
  );
}

function LoginInner() {
  const [tab, setTab] = useState<"phone" | "email">(OTP_ENABLED ? "phone" : "email");
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const after = useAfterAuth();
  return (
    <>
      <Card className="p-4 sm:p-6 shadow-card">
        <h1 className="text-xl sm:text-2xl font-bold">
          {mode === "forgot" ? (OTP_ENABLED ? "Reset your password" : "Password recovery unavailable") : "Welcome back"}
        </h1>
        <p className="mb-4 mt-1 text-xs sm:text-sm text-muted-foreground">
          {mode === "forgot"
            ? OTP_ENABLED
              ? "Recover access to your KaamSetu account"
              : "Self-service password recovery is temporarily disabled."
            : "Sign in with your mobile number or email and password."}
        </p>
        {mode === "forgot" ? (
          OTP_ENABLED ? (
            <ForgotPasswordFlow onCancelled={() => setMode("login")} onReset={(me) => after(me)} />
          ) : (
            <div className="space-y-4">
              <Notice tone="info" title="Password reset temporarily unavailable">
                OTP-based password recovery is currently disabled. Please contact a KaamSetu administrator for assistance with resetting your account password.
              </Notice>
              <button type="button" onClick={() => setMode("login")} className="tap w-full text-sm font-semibold text-primary hover:underline">
                Back to sign in
              </button>
            </div>
          )
        ) : (
          <>
            {OTP_ENABLED && (
              <Tabs
                label="Sign-in method"
                value={tab}
                onChange={setTab}
                items={[
                  { id: "phone", label: "Phone OTP" },
                  { id: "email", label: "Password" },
                ]}
                className="mb-5"
              />
            )}
            {OTP_ENABLED && tab === "phone" ? (
              <PhoneLogin onVerified={(me) => after(me)} />
            ) : (
              <EmailLogin onSignedIn={(me) => after(me)} onForgot={() => setMode("forgot")} />
            )}
            <p className="mt-5 text-center text-xs sm:text-sm text-muted-foreground">
              New to KaamSetu?{" "}
              <Link href="/register" className="font-semibold text-primary hover:underline">
                Create an account
              </Link>
            </p>
          </>
        )}
      </Card>
      {mode === "login" && <DemoAccounts onSignedIn={(me) => after(me)} />}
    </>
  );
}

export function LoginForm() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}

// ───────────── register ─────────────
const ROLES: { id: Exclude<Role, "ADMIN" | "FARMER">; icon: typeof Wrench; blurb: string }[] = [
  { id: "PROFESSIONAL", icon: Wrench, blurb: "Farmer, electrician, carpenter, driver, tailor, artisan and more — show your work and find opportunities" },
  { id: "BUYER", icon: Handshake, blurb: "Post requirements and discover farmers" },
  { id: "EXPERT", icon: Sprout, blurb: "Answer questions, share advice, teach" },
  { id: "GOVERNMENT", icon: Landmark, blurb: "Publish schemes, events and announcements" },
  { id: "FPO", icon: Users, blurb: "Aggregate produce and support members" },
];

type RegisterForm = z.input<typeof registerSchema>;

function RegisterInner() {
  const sp = useSearchParams();
  const after = useAfterAuth("/profile/edit?welcome=1");
  // Old links (?role=FARMER) keep working: a farmer is a Professional whose profession is Farmer.
  const rawRole = (sp.get("role") ?? "PROFESSIONAL").toUpperCase();
  const initialRole = (rawRole === "FARMER" ? "PROFESSIONAL" : ROLES.some((r) => r.id === rawRole) ? rawRole : "PROFESSIONAL") as RegisterForm["role"];
  const initialProfession = rawRole === "FARMER" ? "pr_farmer" : (sp.get("profession") ?? undefined);
  const { register, handleSubmit, formState, setError, setValue, watch } = useForm<RegisterForm>({
    resolver: zodResolver(OTP_ENABLED ? registerSchema : registerPasswordSchema),
    defaultValues: { role: initialRole, name: "", phone: "", email: "", password: "", district: "", professionId: initialProfession, customProfession: "" },
  });
  const [challenge, setChallenge] = useState<(Challenge & { ident: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const role = watch("role");
  const professionId = watch("professionId");
  const customProfession = watch("customProfession");

  if (OTP_ENABLED && challenge) {
    return (
      <Card className="p-4 sm:p-6 shadow-card">
        <h1 className="mb-4 text-xl sm:text-2xl font-bold">Verify your number</h1>
        <OtpStep
          challenge={challenge}
          identifier={challenge.ident}
          onVerified={(me) => after(me, me.role === "PROFESSIONAL" ? "/profile/create" : undefined)}
          onBack={() => setChallenge(null)}
        />
      </Card>
    );
  }

  return (
    <Card className="p-4 sm:p-6 shadow-card">
      <h1 className="text-xl sm:text-2xl font-bold">Create your KaamSetu account</h1>
      <p className="mb-5 mt-1 text-xs sm:text-sm text-muted-foreground">Free to join. Your work, your identity, your opportunities. Verified badges are granted only after admin review — never self-assigned.</p>
      <form
        noValidate
        className="space-y-4 sm:space-y-5"
        onSubmit={handleSubmit(async (v) => {
          setBusy(true);
          try {
            if (!OTP_ENABLED) {
              const me = await api<Me>("POST", "/auth/register", v);
              after(me, me.role === "PROFESSIONAL" ? "/profile/create" : undefined);
            } else {
              const c = await api<Challenge>("POST", "/auth/register", v);
              setChallenge({ ...c, ident: v.phone || v.email || "" });
            }
          } catch (e) {
            if (e instanceof ApiClientError && e.fields) for (const [k, m] of Object.entries(e.fields)) setError(k as keyof RegisterForm, { message: m });
            else setError("name", { message: e instanceof ApiClientError ? e.message : "Could not create the account" });
          } finally {
            setBusy(false);
          }
        })}
      >
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">I am a…</legend>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Account type">
            {ROLES.map((r) => (
              <button type="button" key={r.id} role="radio" aria-checked={role === r.id} onClick={() => setValue("role", r.id, { shouldValidate: true })} className={cn("flex items-start gap-3 rounded-xl border p-2.5 sm:p-3 text-left transition-colors min-h-12", role === r.id ? "border-primary bg-primary/8 ring-1 ring-primary" : "hover:bg-muted")}>
                <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", role === r.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                  <r.icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold truncate">{ROLE_LABEL[r.id]}</span>
                  <span className="block text-xs text-muted-foreground line-clamp-2">{r.blurb}</span>
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        {role === "PROFESSIONAL" && (
          <div>
            <p className="mb-2 text-sm font-semibold">
              What work do you do? <span className="text-danger">*</span>
            </p>
            <ProfessionPicker
              value={{ professionId, customProfession: customProfession || undefined }}
              onChange={(v) => {
                setValue("professionId", v.professionId ?? "", { shouldValidate: formState.isSubmitted });
                setValue("customProfession", v.customProfession ?? "", { shouldValidate: formState.isSubmitted });
              }}
            />
            {formState.errors.professionId?.message && (
              <p role="alert" className="mt-1.5 text-sm font-semibold text-danger">
                {formState.errors.professionId.message}
              </p>
            )}
          </div>
        )}

        <div className="grid gap-3.5 sm:gap-4 sm:grid-cols-2">
          <Field label="Full name" error={formState.errors.name?.message} required className="sm:col-span-2">
            {(a) => <Input {...a} {...register("name")} autoComplete="name" placeholder="e.g. Ramesh Choudhary" />}
          </Field>
          <Field label="Mobile number" error={formState.errors.phone?.message}>
            {(a) => <Input {...a} {...register("phone")} type="tel" inputMode="tel" autoComplete="tel" placeholder="98xxxxxxxx" />}
          </Field>
          <Field label="Email" error={formState.errors.email?.message} hint="Provide mobile number, email, or both">
            {(a) => <Input {...a} {...register("email")} type="email" autoComplete="email" placeholder="you@example.com" />}
          </Field>
          <Field label="District" error={formState.errors.district?.message} hint="Helps us show nearby buyers and events">
            {(a) => <Input {...a} {...register("district")} placeholder="e.g. Churu" />}
          </Field>
          <Field label="Password" error={formState.errors.password?.message} hint="Minimum 8 characters — used to sign in" required={!OTP_ENABLED}>
            {(a) => <PasswordInput {...a} {...register("password")} autoComplete="new-password" />}
          </Field>
        </div>

        <Button type="submit" size="md" className="w-full min-h-11" loading={busy}>
          <UserRound className="h-4 w-4" /> Continue
        </Button>
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden />
          Your income, expenses and phone number stay private by default. You decide what to share.
        </p>
      </form>
      <p className="mt-5 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}

export function RegisterFormView() {
  return (
    <Suspense>
      <RegisterInner />
    </Suspense>
  );
}

