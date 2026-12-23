import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/lib/auth-store";
import { useStory } from "@/three/chapters/useChapter";
import { mockApi, renderRoute } from "@/test/utils";
import { CircleButton } from "./CircleButton";
import { LandingLayout } from "./LandingLayout";

function renderLayout(goTo = vi.fn(), pages: number | null = null) {
  render(
    <MemoryRouter>
      <LandingLayout goTo={goTo} pages={pages} />
    </MemoryRouter>,
  );
  return goTo;
}

describe("Landing layout", () => {
  beforeEach(() => useStory.setState({ progress: 0, growth: 0.12, lampOn: false }));

  it("opens on the intro headline with real, document-backed stats", () => {
    renderLayout();
    expect(screen.getAllByText(/Read less\./).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Documents on this desk").length).toBeGreaterThan(0);
  });

  it("shows the module index from chapter one and jumps to a chapter when clicked", async () => {
    act(() => useStory.setState({ progress: 1 }));
    const goTo = renderLayout();
    const index = within(screen.getByRole("list", { name: "What DocuMind does" }));
    expect(index.getByRole("button", { name: /^Ask/ })).toHaveAttribute("aria-current", "step");
    await userEvent.click(index.getByRole("button", { name: /^Verify/ }));
    expect(goTo).toHaveBeenCalledWith(3);
  });

  it("moves between chapters with the arrow keys", () => {
    act(() => useStory.setState({ progress: 2 }));
    const goTo = renderLayout();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(goTo.mock.calls).toEqual([[3], [1]]);
  });

  it("lets the Simulate slider drive the projected figure", () => {
    act(() => useStory.setState({ progress: 5 }));
    renderLayout();
    expect(screen.getAllByText("₹560 cr").length).toBeGreaterThan(0);
    fireEvent.change(screen.getAllByRole("slider")[0]!, { target: { value: "30" } });
    expect(useStory.getState().growth).toBeCloseTo(0.3);
    expect(screen.getAllByText("₹650 cr").length).toBeGreaterThan(0);
  });

  it("offers the way in on the last chapter", () => {
    act(() => useStory.setState({ progress: 7 }));
    renderLayout();
    expect(screen.getAllByRole("button", { name: "Enter the archive" }).length).toBeGreaterThan(0);
  });

  it("shows a dash, not an invented number, when nobody is signed in", () => {
    renderLayout(vi.fn(), null);
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});

describe("Landing page without WebGL", () => {
  it("finishes the preloader, uses the pre-rendered stills, and makes no API calls when signed out", async () => {
    useAuthStore.getState().clear();
    const { fetchMock } = mockApi({});
    renderRoute("/");
    await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument(), { timeout: 6000 });
    expect(document.querySelector("canvas")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("CircleButton", () => {
  it("is a real button with its label", async () => {
    const onClick = vi.fn();
    render(<CircleButton onClick={onClick}>Next</CircleButton>);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});
