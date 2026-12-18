import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { ScrollToTop } from "./ScrollToTop";

let scrollTo: ReturnType<typeof vi.spyOn>;
beforeEach(() => { scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {}); });
afterEach(() => { scrollTo.mockRestore(); });

function Back() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>back</button>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={["/list", path]} initialIndex={1}>
      <ScrollToTop />
      <Routes>
        <Route path="/list" element={<Link to="/list/1">open</Link>} />
        <Route path="/list/1" element={<><Link to="/list/1?tab=docs">same page</Link><Back /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

test("a new page opens at the top", async () => {
  renderAt("/list");
  expect(scrollTo).not.toHaveBeenCalled(); // the first page keeps what the browser restored
  await userEvent.click(screen.getByRole("link", { name: "open" }));
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
});

test("going back does not jump to the top, and a query change on the same page does not either", async () => {
  renderAt("/list/1");
  await userEvent.click(screen.getByRole("link", { name: "same page" }));
  expect(scrollTo).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "back" }));
  expect(scrollTo).not.toHaveBeenCalled();
});
