import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import { CatalogueLabel } from "./Catalogue";
import { CountUp } from "./CountUp";
import { Field } from "./Field";
import { Stamp } from "./Stamp";

describe("Button", () => {
  it("fires clicks", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Sign in</Button>);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is disabled and busy while loading", () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole("button");
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
  });
});

describe("Field", () => {
  it("links label, input and error for assistive tech", () => {
    render(<Field label="Email" error="That doesn't look right." />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("That doesn't look right.");
    expect(screen.getByRole("alert")).toHaveTextContent("That doesn't look right.");
  });

  it("shows a hint without marking invalid", () => {
    render(<Field label="Password" hint="8 characters or more." />);
    const input = screen.getByLabelText("Password");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).toHaveAccessibleDescription("8 characters or more.");
  });
});

describe("CatalogueLabel", () => {
  it("renders a zero-padded figure number", () => {
    render(<CatalogueLabel fig={3}>Contradictions</CatalogueLabel>);
    expect(screen.getByText("FIG. 03")).toBeInTheDocument();
    expect(screen.getByText(/Contradictions/)).toBeInTheDocument();
  });
});

describe("Stamp", () => {
  it("renders its label", () => {
    render(<Stamp tone="moss">Catalogued</Stamp>);
    expect(screen.getByText("Catalogued")).toBeInTheDocument();
  });
});

describe("Password field", () => {
  it("toggles between hidden and visible text", async () => {
    render(<Field label="Password" type="password" />);
    const input = screen.getByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("does not add a toggle to other fields", () => {
    render(<Field label="Email" type="email" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("CountUp", () => {
  it("shows a plain zero, not padded figures", () => {
    const { container } = render(<CountUp value={0} />);
    expect(container.textContent).toBe("00");
    expect(screen.getAllByText("0")).toHaveLength(2);
  });

  it("settles on the new value after a change", async () => {
    const { rerender } = render(<CountUp value={0} duration={0.05} />);
    rerender(<CountUp value={1240} duration={0.05} />);
    expect(screen.getByText("1,240", { selector: ".sr-only" })).toBeInTheDocument();
    await screen.findByText("1,240", { selector: "[aria-hidden]" });
  });
});
