import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight } from "@phosphor-icons/react";
import { AuthLayout } from "@/features/auth/AuthLayout";
import { describeError, type FieldErrors } from "@/features/auth/form-errors";
import { signIn } from "@/features/auth/session";
import { Button } from "@/components/ui/Button";
import { CatalogueLabel } from "@/components/ui/Catalogue";
import { Field } from "@/components/ui/Field";
import { caretTracking } from "@/three/scenes/login-store";

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    const local: FieldErrors = {};
    if (!email) local.email = "Your email, please.";
    if (!password) local.password = "And your password.";
    setErrors(local);
    setFormError(null);
    if (Object.keys(local).length) return;

    setBusy(true);
    try {
      await signIn(email, password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : "/library", { replace: true });
    } catch (err) {
      const { fields, form } = describeError(err);
      setErrors(fields);
      setFormError(form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      footer={
        <>
          New here?{" "}
          <Link to="/register" className="text-paper-100 underline decoration-lamp-400/60 underline-offset-4 hover:decoration-lamp-400">
            Ask for a desk
          </Link>
        </>
      }
    >
      <CatalogueLabel>Accession desk · Sign in</CatalogueLabel>
      <h1 className="mt-4 text-3xl text-paper-100">Back to the reading room.</h1>
      <p className="mt-3 text-paper-300">The lamp's where you left it.</p>

      <form onSubmit={onSubmit} noValidate className="mt-10 space-y-7">
        <Field label="Email" name="email" type="email" autoComplete="email" error={errors.email} autoFocus {...caretTracking()} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" error={errors.password} />
        {formError && (
          <p role="alert" className="border-l-2 border-signal-500 pl-3 text-sm text-signal-400">
            {formError}
          </p>
        )}
        <Button type="submit" size="lg" loading={busy} className="w-full" icon={<ArrowRight weight="bold" />}>
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
