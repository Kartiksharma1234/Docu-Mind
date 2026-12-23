import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight } from "@phosphor-icons/react";
import { AuthLayout } from "@/features/auth/AuthLayout";
import { describeError, type FieldErrors } from "@/features/auth/form-errors";
import { signUp } from "@/features/auth/session";
import { Button } from "@/components/ui/Button";
import { CatalogueLabel } from "@/components/ui/Catalogue";
import { Field } from "@/components/ui/Field";
import { caretTracking } from "@/three/scenes/login-store";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RegisterPage() {
  const navigate = useNavigate();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");

    const local: FieldErrors = {};
    if (!name) local.name = "What should we call you?";
    if (!EMAIL_SHAPE.test(email)) local.email = "That email doesn't look complete.";
    if (password.length < 8) local.password = "At least 8 characters.";
    else if (new TextEncoder().encode(password).length > 72) local.password = "Keep it under 72 bytes.";
    setErrors(local);
    setFormError(null);
    if (Object.keys(local).length) return;

    setBusy(true);
    try {
      await signUp(name, email, password);
      navigate("/library", { replace: true });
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
          Already have a desk?{" "}
          <Link to="/login" className="text-paper-100 underline decoration-lamp-400/60 underline-offset-4 hover:decoration-lamp-400">
            Sign in
          </Link>
        </>
      }
    >
      <CatalogueLabel>Accession desk · New reader</CatalogueLabel>
      <h1 className="mt-4 text-3xl text-paper-100">Take a seat in the archive.</h1>
      <p className="mt-3 text-paper-300">One account, your own shelves. Nobody else reads them.</p>

      <form onSubmit={onSubmit} noValidate className="mt-10 space-y-7">
        <Field label="Name" name="name" autoComplete="name" error={errors.name} autoFocus />
        <Field label="Email" name="email" type="email" autoComplete="email" error={errors.email} {...caretTracking()} />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          error={errors.password}
          hint="8 characters or more."
        />
        {formError && (
          <p role="alert" className="border-l-2 border-signal-500 pl-3 text-sm text-signal-400">
            {formError}
          </p>
        )}
        <Button type="submit" size="lg" loading={busy} className="w-full" icon={<ArrowRight weight="bold" />}>
          Open my archive
        </Button>
      </form>
    </AuthLayout>
  );
}
